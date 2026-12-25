//! Simulation-only worker. No paths, commands, credentials or network addresses from the UI.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    os::windows::{ffi::OsStrExt, process::CommandExt},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use windows::{
    core::{Interface, PCWSTR},
    Win32::{
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ,
        },
        UI::Shell::{
            FOLDERID_LocalAppData, FOLDERID_Startup, IShellLinkW, SHGetKnownFolderPath, ShellLink,
            KF_FLAG_DEFAULT,
        },
    },
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const SCHEMA: &str = include_str!("../../../../scripts/energy-lab/collector.sql");
#[path = "energy_alarm.rs"]
mod alarms;
const MOBILE: &[u8] = include_bytes!("../../../../scripts/energy-lab/wechat_mobile.html");
const WECHAT: &[u8] = include_bytes!("../../../../scripts/energy-lab/wechat_lab.py");
const RESIDENT: &[u8] = include_bytes!("../../../../scripts/energy-lab/wechat_resident.py");
const NOTIFY: &[u8] = include_bytes!("../../../../scripts/energy-lab/alarm_notify.py");
const ALARMS: &[u8] = include_bytes!("../../../../scripts/energy-lab/alarms.py");
const MAPPED: &[u8] = include_bytes!("../../../../scripts/energy-lab/mapped.py");
const PEER: &[u8] = include_bytes!("../../../../scripts/energy-lab/mqtt_lab.py");
const FEEDS: &str = include_str!("../../../../scripts/energy-lab/mapped.sql");
const WORKER: &[u8] = include_bytes!("../../../../scripts/energy-lab/collector.py");
const GATEWAY: &[u8] = include_bytes!("../../../../scripts/energy-lab/gateway.py");

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}
fn wide(p: &Path) -> Vec<u16> {
    p.as_os_str().encode_wide().chain([0]).collect()
}
fn known(start: bool) -> Result<PathBuf> {
    unsafe {
        let id = if start {
            FOLDERID_Startup
        } else {
            FOLDERID_LocalAppData
        };
        let s = SHGetKnownFolderPath(&id, KF_FLAG_DEFAULT, None)?;
        let out = s.to_string();
        CoTaskMemFree(Some(s.0.cast()));
        Ok(PathBuf::from(out?))
    }
}
fn check(path: &Path) -> Result<()> {
    use std::os::windows::fs::MetadataExt;
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_attributes() & 0x400 != 0 => Err("reparse point".into()),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

struct Lab {
    folder: PathBuf,
    runtime: PathBuf,
    python: PathBuf,
    scope: String,
    shortcut: PathBuf,
}
impl Lab {
    fn new(scope: String) -> Result<Self> {
        let base = known(false)?.join("YHCPowerOS");
        let root = base.join("EnergyLabV1");
        let folder = root.join(&scope);
        let runtime = root.join("runtime-1");
        let python = runtime.join("Scripts").join("pythonw.exe");
        for path in [
            &base,
            &root,
            &folder,
            &runtime,
            &runtime.join("Scripts"),
            &python,
            &folder.join("queue.sqlite3"),
            &folder.join("queue.sqlite3-wal"),
            &folder.join("queue.sqlite3-shm"),
            &runtime.join("collector.py"),
            &runtime.join("gateway.py"),
            &runtime.join("alarms.py"),
            &runtime.join("alarm_notify.py"),
            &runtime.join("wechat_resident.py"),
            &folder.join("alarm-device.dpapi"),
            &runtime.join("wechat_lab.py"),
            &runtime.join("wechat_mobile.html"),
            &runtime.join("mapped.py"),
            &runtime.join("mqtt_lab.py"),
        ] {
            check(path)?
        }
        let shortcut = known(true)?.join(format!("源和储 - 仿真采集 ({}).lnk", &scope[..8]));
        Ok(Self {
            folder,
            runtime,
            python,
            scope,
            shortcut,
        })
    }
    fn installed(&self) -> bool {
        self.python.is_file()
            && fs::read(self.runtime.join("collector.py")).ok().as_deref() == Some(WORKER)
            && fs::read(self.runtime.join("wechat_resident.py")).ok().as_deref() == Some(RESIDENT)
            && fs::read(self.runtime.join("gateway.py")).ok().as_deref() == Some(GATEWAY)
            && fs::read(self.runtime.join("alarms.py")).ok().as_deref() == Some(ALARMS)
            && fs::read(self.runtime.join("mapped.py")).ok().as_deref() == Some(MAPPED)
            && fs::read(self.runtime.join("mqtt_lab.py")).ok().as_deref() == Some(PEER)
    }
    fn open_phone(&self, db:&Connection, arg:&Value) -> Result<Value> {
        let (member,epoch)=alarms::wechat::recipient(db,arg)?;
        let path=self.runtime.join("wechat_lab.py");
        if !self.installed() || fs::read(&path)?.as_slice()!=WECHAT ||
           fs::read(self.runtime.join("wechat_mobile.html"))?.as_slice()!=MOBILE {
            return Err("simulation resources".into());
        }
        Command::new(&self.python).args(["-I","-B"]).arg(path).arg(&self.scope)
            .arg(member).arg(epoch.to_string()).current_dir(&self.runtime)
            .creation_flags(0x08000000).spawn()?;
        Ok(json!({"opened":true}))
    }
    fn ensure_notifier(&self, db: &Connection) -> Result<Value> {
        let mut status = alarms::delivery(db)?;
        if status["desired"] == true && status["enabled"] == true && status["live"] != true {
            let script = self.runtime.join("alarm_notify.py");
            if !self.installed() || fs::read(&script).ok().as_deref() != Some(NOTIFY)
                || fs::read(self.runtime.join("wechat_lab.py")).ok().as_deref() != Some(WECHAT) {
                status["fault"] = json!("runtime");
            } else if Command::new(&self.python)
                .args(["-I", "-B"]).arg(script).arg(&self.scope)
                .current_dir(&self.runtime).creation_flags(0x08000000).spawn().is_err() {
                status["fault"] = json!("launch");
            }
        }
        Ok(status)
    }
    fn login_args(&self) -> String {
        format!(
            "-I -B \"{}\" --login {}",
            self.runtime.join("collector.py").display(),
            self.scope
        )
    }
    fn registered(&self) -> Result<bool> {
        check(&self.shortcut)?;
        if !self.shortcut.try_exists()? {
            return Ok(false);
        }
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.cast::<IPersistFile>()?
                .Load(PCWSTR(wide(&self.shortcut).as_ptr()), STGM_READ)?;
            let mut target = vec![0u16; 32768];
            let mut args = vec![0u16; 32768];
            link.GetPath(&mut target, std::ptr::null_mut(), 0)?;
            link.GetArguments(&mut args)?;
            let read = |v: &[u16]| {
                String::from_utf16_lossy(&v[..v.iter().position(|x| *x == 0).unwrap_or(v.len())])
            };
            if !read(&target).eq_ignore_ascii_case(&self.python.to_string_lossy())
                || read(&args) != self.login_args()
            {
                return Err("startup entry belongs to another installation".into());
            }
        }
        Ok(true)
    }
    fn startup(&self, enabled: bool) -> Result<()> {
        if self.registered()? == enabled {
            return Ok(());
        }
        if !enabled {
            // Only remove our own per-profile shortcut after verifying its target AND arguments.
            fs::remove_file(&self.shortcut)?;
            return Ok(());
        }
        if !self.installed() {
            return Err("runtime missing".into());
        }
        let stage = tempfile::Builder::new()
            .prefix("energy-")
            .suffix(".lnk")
            .tempfile_in(&self.folder)?
            .into_temp_path();
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(PCWSTR(wide(&self.python).as_ptr()))?;
            link.SetArguments(PCWSTR(wide(Path::new(&self.login_args())).as_ptr()))?;
            link.SetWorkingDirectory(PCWSTR(wide(&self.runtime).as_ptr()))?;
            link.SetDescription(PCWSTR(
                wide(Path::new("源和储本机仿真采集 · 可在配置管理中关闭")).as_ptr(),
            ))?;
            link.cast::<IPersistFile>()?
                .Save(PCWSTR(wide(&stage).as_ptr()), true)?;
        }
        stage.persist_noclobber(&self.shortcut)?;
        if !self.registered()? {
            return Err("startup registration failed".into());
        }
        Ok(())
    }
    fn launch(&self) -> Result<()> {
        if !self.installed() {
            return Err("runtime missing".into());
        }
        Command::new(&self.python)
            .args(["-I", "-B"])
            .arg(self.runtime.join("collector.py"))
            .arg("--start")
            .arg(&self.scope)
            .current_dir(&self.runtime)
            .creation_flags(0x08000000)
            .spawn()?;
        Ok(())
    }
}

fn open(lab: &Lab) -> Result<Connection> {
    fs::create_dir_all(&lab.folder)?;
    let db = Connection::open(lab.folder.join("queue.sqlite3"))?;
    db.busy_timeout(Duration::from_secs(3))?;
    // The collector schedules passive checkpoints. No foreground query or
    // acknowledgement should trigger a size-based checkpoint on its thread.
    db.execute_batch("PRAGMA trusted_schema=OFF;PRAGMA foreign_keys=ON;PRAGMA synchronous=FULL;PRAGMA wal_autocheckpoint=0;")?;
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='pending_blocks')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        db.execute_batch(&format!("BEGIN IMMEDIATE;{}COMMIT;", SCHEMA))?;
    }
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='point_bins')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        db.execute_batch(&format!("BEGIN IMMEDIATE;{}COMMIT;", FEEDS))?;
    }
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='wx_outbox')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        db.execute_batch(&format!("BEGIN IMMEDIATE;{}COMMIT;", alarms::SCHEMA))?;
    }
    Ok(db)
}

fn batch(db: &Connection) -> Result<Value> {
    let Some((id,config))=db.query_row("SELECT r.version,v.config FROM readings r JOIN versions v ON v.id=r.version ORDER BY r.seq LIMIT 1",[],
        |r| Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?))).optional()? else{return Ok(Value::Null)};
    let mut q = db.prepare("SELECT r.seq,r.version,r.raw,r.gap,p.plan,p.body,b.frames,b.payload FROM readings r LEFT JOIN park_frames p ON p.seq=r.seq LEFT JOIN pending_blocks b ON b.seq=r.seq ORDER BY r.seq LIMIT 180")?;
    let mut rows = q.query([])?;
    let mut records = vec![];
    while let Some(row) = rows.next()? {
        if row.get::<_, i64>(1)? != id {
            break;
        }
        if let Some(frames) = row.get::<_, Option<i64>>(6)? {
            let n = usize::try_from(frames)?;
            use std::io::Read;
            if !(2..=180).contains(&n) { return Err("queue page size".into()); }
            if records.len()+n>180 { break; }
            let blob: Vec<u8> = row.get(7)?;
            let mut bytes = Vec::new();
            flate2::read::ZlibDecoder::new(&blob[..]).take(16*1024*1024+1).read_to_end(&mut bytes)?;
            if bytes.len()>16*1024*1024 { return Err("queue bytes".into()); }
            let mut block: Vec<Value> = serde_json::from_slice(&bytes)?;
            let last = row.get::<_, i64>(0)?;
            if block.len()!=n || block.iter().enumerate().any(|(i,x)| {
                x["seq"].as_i64()!=Some(last+1-(n-i) as i64) ||
                x["words"].as_array().map(Vec::len)!=Some(42)
            }) { return Err("queue records".into()); }
            if row.get::<_,bool>(3)? { block[0]["gap"]=json!(true); }
            records.append(&mut block);
            continue;
        }
        if records.len()>=180 {break}
        let raw: Vec<u8> = row.get(2)?;
        if raw.len() != 84 {
            return Err("bad frame".into());
        }
        let words = raw
            .chunks_exact(2)
            .map(|a| u16::from_be_bytes([a[0], a[1]]))
            .collect::<Vec<_>>();
        let mut record =
            json!({"seq":row.get::<_,i64>(0)?,"gap":row.get::<_,bool>(3)?,"words":words});
        if let Some(plan) = row.get::<_, Option<i64>>(4)? {
            let data: Value = serde_json::from_str(&row.get::<_, String>(5)?)?;
            record["park"] = if data.is_object() {
                let mut snapshot = json!({"plan":plan,"values":data["values"]});
                for key in ["counters", "step"] {
                    if let Some(value) = data.get(key) {
                        snapshot[key] = value.clone();
                    }
                }
                snapshot
            } else {
                json!({"plan":plan,"values":data})
            };
        }
        records.push(record);
    }
    Ok(json!({"records":records,"snapshot":config}))
}

mod periods;
mod factory;

// Multi-point queries share one read-only transaction, one immutable plan,
// and identical local calendar cuts. Only selected point values are projected.
fn compare_points(
    db: &Connection, version: i64, plan: &Value, arg: &Value, start: i64, end: i64,
) -> Result<Value> {
    let picks = arg["picks"].as_array().ok_or("selections")?;
    let boundaries = arg["cuts"].as_array().ok_or("periods")?;
    if picks.is_empty() || picks.len() > 64 || boundaries.len() < 2
        || boundaries.len() > 10001 || (boundaries.len()-1)*picks.len() > 100000 {
        return Err("comparison size".into());
    }
    let cuts: Vec<i64> = boundaries.iter().map(Value::as_i64)
        .collect::<Option<_>>().ok_or("calendar")?;
    if cuts[0] != start || cuts.last() != Some(&end) || cuts.windows(2).any(|w| w[0] >= w[1]) {
        return Err("calendar".into());
    }
    let devices = plan.as_array().ok_or("plan")?;
    let mut unique = std::collections::HashSet::new();
    let mut results = Vec::with_capacity(picks.len());
    let mut q = db.prepare(
        "SELECT slot,step,width,at,value,covered,area,gaps FROM point_bins
         WHERE plan=? AND point=? AND device=? AND slot BETWEEN ? AND ?
           AND at BETWEEN ? AND ? ORDER BY slot",
    )?;
    for pick in picks {
        let device = pick["device"].as_str().ok_or("device")?;
        let point = pick["point"].as_str().ok_or("point")?;
        if !unique.insert((device,point)) {
            return Err("duplicate point".into());
        }
        let d = devices.iter().find(|d| d["id"] == device).ok_or("device")?;
        let p = d["points"].as_array().ok_or("tags")?.iter()
            .find(|p| p["id"] == point).ok_or("point")?;
        let width = p["archiveSeconds"].as_i64().filter(|s| *s > 0).ok_or("width")?;
        let step = p["sampleSeconds"].as_i64().filter(|s| *s > 0).ok_or("step")?;
        let mut fold = periods::Fold::new(&cuts, (50000 / picks.len()).min(6000));
        let mut rows = q.query(params![version,point,device,start - start%width,end,start,end])?;
        while let Some(r) = rows.next()? {
            let slot = r.get::<_,i64>(0)?;
            let at = r.get::<_,i64>(3)?;
            if r.get::<_,i64>(1)? != step || r.get::<_,i64>(2)? != width
                || at < slot || at - slot > width || (at - slot == width && d["protocol"]!="工厂用能") {
                return Err("point clock".into());
            }
            fold.push(periods::Window {
                slot, step, at, value:r.get(4)?, covered:r.get(5)?,
                area:r.get(6)?, gaps:r.get(7)?,
            })?;
        }
        results.push(json!({
            "device":device, "point":point, "windows":fold.windows,
            "trend":fold.trend, "buckets":fold.buckets, "unassigned":fold.unassigned
        }));
    }
    Ok(Value::Array(results))
}

// Each revision owns the exact ordered list used to decode its packets.
// Field hosts, accounts and project data never enter this bridge.
// Read the selected point and the short diagnostic tail in one SQLite snapshot.
// Plan IDs are immutable. Never project connection settings or adjacent sensors.
fn point_history(db: &mut Connection, arg: Value) -> Result<Value> {
    let tx = db.transaction()?;
    if arg["catalog"] == true {
        let mut catalog = Vec::new();
        let mut q = tx.prepare("SELECT id,created,config FROM feed_plans ORDER BY id DESC")?;
        let mut rows = q.query([])?;
        while let Some(row) = rows.next()? {
            let plan: Value = serde_json::from_str(&row.get::<_, String>(2)?)?;
            let mut devices = Vec::new();
            for d in plan.as_array().ok_or("plan")? {
                let mut points = Vec::new();
                for p in d["points"].as_array().ok_or("tags")? {
                    // Older plans had no persistent windows or frozen clock.
                    if p["sampleSeconds"].is_i64() && p["archiveSeconds"].is_i64() {
                        points.push(json!({
                            "id":p["id"],"name":p["name"],"code":p["code"],
                            "unit":p["unit"],"mode":p["mode"],"scale":p["scale"],
                            "offset":p["offset"],"sampleSeconds":p["sampleSeconds"],
                            "archiveSeconds":p["archiveSeconds"]
                        }));
                    }
                }
                if !points.is_empty() {
                    devices.push(json!({"id":d["id"],"name":d["name"],
                        "protocol":d["protocol"],"points":points}));
                }
            }
            if !devices.is_empty() {
                catalog.push(json!({"id":row.get::<_,i64>(0)?,
                    "created":row.get::<_,i64>(1)?,"devices":devices}));
            }
        }
        return Ok(Value::Array(catalog));
    }
    let version = arg["plan"].as_i64().ok_or("plan")?;
    let start = arg["start"].as_i64().ok_or("start")?;
    let end = arg["end"].as_i64().ok_or("end")?;
    if start < 0 || start >= end || end > 253402300799 {
        return Err("history range".into());
    }
    let config: String = tx.query_row("SELECT config FROM feed_plans WHERE id=?", [version], |r| r.get(0))?;
    let plan: Value = serde_json::from_str(&config)?;
    if version<0 && arg["device"]=="@rollup" {
        return factory::rollup(&tx,version,&plan,arg["point"].as_str().ok_or("channel")?,start,end);
    }
    if arg.get("picks").is_some() {
        return compare_points(&tx, version, &plan, &arg, start, end);
    }
    let device = arg["device"].as_str().ok_or("device")?;
    let point = arg["point"].as_str().ok_or("point")?;
    let d = plan.as_array().ok_or("plan")?.iter().find(|d| d["id"] == device).ok_or("device")?;
    let points = d["points"].as_array().ok_or("tags")?;
    let idx = points.iter().position(|p| p["id"] == point).ok_or("point")?;
    let width = points[idx]["archiveSeconds"].as_i64().filter(|n| *n > 0).ok_or("width")?;
    let packed=version<0 && arg["compact"]==true;
    let mut bins = Vec::new();
    {
        let mut q = tx.prepare(
            "SELECT slot,step,width,at,value,lo,hi,n,covered,area,gaps,code FROM point_bins
             WHERE plan=? AND point=? AND device=? AND slot BETWEEN ? AND ?
               AND at BETWEEN ? AND ? ORDER BY slot LIMIT 50001",
        )?;
        let mut rows = q.query(params![version, point, device, start - start % width, end, start, end])?;
        while let Some(r) = rows.next()? {
            if bins.len() >= 50000 {
                return Ok(json!({"tooMany":true}));
            }
            if packed {
                bins.push(json!([r.get::<_,i64>(0)?,r.get::<_,i64>(1)?,r.get::<_,i64>(2)?,r.get::<_,i64>(3)?,
                    r.get::<_,Option<f64>>(4)?,r.get::<_,Option<f64>>(5)?,r.get::<_,Option<f64>>(6)?,
                    r.get::<_,i64>(7)?,r.get::<_,i64>(8)?,r.get::<_,f64>(9)?,r.get::<_,i64>(10)?,r.get::<_,String>(11)?]));
                continue
            }
            bins.push(json!({
                "slot":r.get::<_,i64>(0)?, "step":r.get::<_,i64>(1)?,
                "width":r.get::<_,i64>(2)?, "at":r.get::<_,i64>(3)?,
                "value":r.get::<_,Option<f64>>(4)?, "lo":r.get::<_,Option<f64>>(5)?,
                "hi":r.get::<_,Option<f64>>(6)?, "n":r.get::<_,i64>(7)?,
                "covered":r.get::<_,i64>(8)?, "area":r.get::<_,f64>(9)?,
                "gaps":r.get::<_,i64>(10)?, "code":r.get::<_,String>(11)?
            }));
        }
    }
    let mut raw = Vec::new();
    {
        let mut q = tx.prepare(
            "SELECT at,body,code,written FROM feed_packets WHERE plan=? AND device=?
             AND at BETWEEN ? AND ? ORDER BY at DESC LIMIT 36",
        )?;
        let mut rows = q.query(params![version, device, start, end])?;
        while let Some(r) = rows.next()? {
            let marker = r.get::<_, String>(2)?;
            let code = if let Some((code, mask)) = marker.split_once('|') {
                if !mask.split(',').any(|n| n.parse::<usize>() == Ok(idx)) {
                    continue;
                }
                code
            } else {
                marker.as_str()
            };
            let body: Value = serde_json::from_str(&r.get::<_, String>(1)?)?;
            let value = &body[idx];
            let status = match (value.is_number(), code) {
                (true, "partial") => "ok",
                (false, "ok") => "partial",
                _ => code,
            };
            raw.push(json!({"at":r.get::<_,i64>(0)?,"written":r.get::<_,i64>(3)?,
                "value":value,"code":status}));
        }
        raw.reverse();
    }
    let bounds = tx.query_row(
        "SELECT (SELECT at FROM point_bins WHERE plan=?1 AND point=?2 AND device=?3 ORDER BY slot LIMIT 1),
                (SELECT at FROM point_bins WHERE plan=?1 AND point=?2 AND device=?3 ORDER BY slot DESC LIMIT 1)",
        params![version, point, device],
        |r| Ok((r.get::<_, Option<i64>>(0)?, r.get::<_, Option<i64>>(1)?)),
    )?;
    let mut result=json!({"raw":raw,"first":bounds.0,"last":bounds.1});
    result[if packed{"packed"}else{"bins"}]=Value::Array(bins);
    Ok(result)
}

fn latest_plan(tx: &Connection) -> Result<(i64, String)> {
    let latest: Option<(i64, String)> = tx
        .query_row(
            "SELECT id,config FROM feed_plans ORDER BY id DESC LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    Ok(latest.unwrap_or((0, "[]".to_owned())))
}

fn publish_plan(db: &mut Connection, next: &str, prior: i64) -> Result<i64> {
    let parsed: Value = serde_json::from_str(next)?;
    let mut unique = std::collections::HashSet::new();
    for d in parsed.as_array().ok_or("devices")? {
        let id = d["id"].as_str().ok_or("device")?;
        let seconds = d["seconds"].as_u64().ok_or("seconds")?;
        let timeout = d["timeout"].as_u64().ok_or("timeout")?;
        if id.is_empty()
            || !unique.insert(id)
            || !(1..=86400).contains(&seconds)
            || !(100..=30000).contains(&timeout)
            || timeout > seconds * 1000
            || d["kind"].as_u64().is_none_or(|i| i > 17)
            || !matches!(d["protocol"].as_str(), Some("Modbus TCP" | "MQTT"))
            || d.get("host").is_some()
            || d.get("port").is_some()
        {
            return Err("device".into());
        }
        for point in d["points"].as_array().ok_or("tags")? {
            if !unique.insert(point["id"].as_str().ok_or("tag")?)
                || (point.get("sampleSeconds").is_some()
                    && (!matches!(point["sampleSeconds"].as_u64(),Some(1..=86400))
                    || !matches!(point["archiveSeconds"].as_u64(),Some(1|5|15|30|60|300|900|1800|3600))
                    || !matches!(point["mode"].as_str(),Some("counter"|"rate"|"gauge"))
                    || ((d["parkSource"]==true || d["productionSource"]==true)
                      && !matches!(point["sampleSeconds"].as_u64(),Some(1|2|5|10|15|30|60|300|900|1800|3600)))))
                || !point["scale"].is_number()
                || !point["offset"].is_number()
            {
                return Err("tag".into());
            }
        }
    }
    // Parse outside the writer lock. Recheck under it before appending a revision.
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let (current, config) = latest_plan(&tx)?;
    if config == next {
        return Ok(current);
    }
    if current != prior {
        return Err("stale point plan".into());
    }
    tx.execute("INSERT INTO feed_plans(config) VALUES(?)", [next])?;
    let revision = tx.last_insert_rowid();
    tx.execute("DELETE FROM feed_plans WHERE id<>? AND NOT EXISTS(SELECT 1 FROM feed_packets WHERE plan=feed_plans.id) AND NOT EXISTS(SELECT 1 FROM park_frames WHERE plan=feed_plans.id) AND NOT EXISTS(SELECT 1 FROM point_bins WHERE plan=feed_plans.id)",[revision])?;
    tx.commit()?;
    Ok(revision)
}

fn point_feed(db: &mut Connection, arg: Value) -> Result<Value> {
    // Both routine polling and reattaching the same configuration are reads.
    let tx = db.transaction()?;
    let (revision, config) = latest_plan(&tx)?;
    let (tx, revision, config) = match arg.as_str() {
        Some(next) if next != config => {
            drop(tx);
            let saved = publish_plan(db, next, revision)?;
            let read = db.transaction()?;
            let (current, config) = latest_plan(&read)?;
            if saved != current {
                return Err("stale point plan".into());
            }
            (read, current, config)
        }
        None if arg.as_i64() != Some(revision) => return Err("stale point plan".into()),
        _ => (tx, revision, config),
    };
    let plan: Value = serde_json::from_str(&config)?;
    let mut series = serde_json::Map::new();
    {
        let mut stmt=tx.prepare("SELECT at,body,code,written FROM feed_packets WHERE plan=? AND device=? ORDER BY at DESC LIMIT ?")?;
        for device in plan.as_array().ok_or("plan")? {
            let id = device["id"].as_str().ok_or("id")?;
            let mut points = Vec::new();
            let limit = std::cmp::min(
                36,
                4000 / device["points"].as_array().ok_or("tags")?.len().max(1),
            )
            .max(1);
            let mut cursor = stmt.query(params![revision, id, limit as i64])?;
            while let Some(row) = cursor.next()? {
                let values: Value = serde_json::from_str(&row.get::<_, String>(1)?)?;
                points.push(
                    json!({"at":row.get::<_,i64>(0)?,"code":row.get::<_,String>(2)?,
                    "values":values,"written":row.get::<_,i64>(3)?}),
                );
            }
            points.reverse();
            series.insert(id.to_owned(), Value::Array(points));
        }
    }
    // Keep the read bounded even after months of collection. A slow point
    // can outlive the device's short raw diagnostic buffer.
    let mut windows = serde_json::Map::new();
    {
        let mut stmt = tx.prepare(
            "SELECT slot,step,width,at,value,n,covered,area,gaps,code FROM point_bins
             WHERE plan=? AND point=? ORDER BY slot DESC LIMIT 2",
        )?;
        for device in plan.as_array().ok_or("plan")? {
            for tag in device["points"].as_array().ok_or("tags")? {
                let id = tag["id"].as_str().ok_or("tag")?;
                let mut cursor = stmt.query(params![revision, id])?;
                let mut bins = Vec::new();
                while let Some(row) = cursor.next()? {
                    bins.push(json!({
                        "slot":row.get::<_,i64>(0)?, "step":row.get::<_,i64>(1)?,
                        "width":row.get::<_,i64>(2)?, "at":row.get::<_,i64>(3)?,
                        "value":row.get::<_,Option<f64>>(4)?, "n":row.get::<_,i64>(5)?,
                        "covered":row.get::<_,i64>(6)?, "area":row.get::<_,f64>(7)?,
                        "gaps":row.get::<_,i64>(8)?, "code":row.get::<_,String>(9)?
                    }));
                }
                windows.insert(id.to_string(),Value::Array(bins));
            }
        }
    }
    let fault: String =
        tx.query_row("SELECT error FROM feed_health WHERE id=1", [], |r| r.get(0))?;
    tx.commit()?;
    Ok(json!({"version":revision,"series":series,"fault":fault,"windows":windows}))
}

// Public demos have no account/device authority. No local-lab commands,
// account data, per-user tokens or arbitrary destinations cross this boundary.
#[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
pub fn demo(resources:&Path,op:String,arg:Value)->Result<Value>{
    if !matches!(op.as_str(),"plant_status"|"plant_start"|"plant_stop"|"plant_policy"|"point_history"){
        return Ok(Value::Null)
    }
    let channel=match crate::site::environment(){
        Some("staging")=>"staging",Some("production")=>"production",_=>return Err("unknown channel".into())
    };
    let channel=crate::site::current().map_or(channel,|site|site.identifier);
    let mut lab=Lab::new(scope(Path::new(&format!("public-campus-v1-{channel}"))))?;
    lab.python=crate::portable::runtime_path(resources,"load-runtime/pythonw.exe")?;
    if op=="point_history"{
        if arg["catalog"]==true || arg["plan"].as_i64().is_some_and(|p|p<0){
            return factory::read_archive(&lab,arg)
        }
        return Err("invalid demo plan".into())
    }
    // First use only. Respect deliberate stops in subsequent sessions.
    let init=op=="plant_status" && arg["readOnly"]!=true && arg["dashboard"]==true && !lab.folder.join("plant.sqlite3").exists();
    if op=="plant_status" && arg["readOnly"]!=true || op=="plant_start"{
        check(&lab.folder)?;fs::create_dir_all(&lab.folder)?;
        factory::watched(&lab)?;
    }
    if init{factory::handle(&lab,"plant_start",&Value::Null)?;}
    factory::handle(&lab,&op,&arg)
}

pub fn handle(scope: String, op: String, arg: Value) -> Result<Value> {
    if !cfg!(feature = "local-daily-designs") {
        return Ok(Value::Null);
    }
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
    let _com = Apartment;
    let lab = Lab::new(scope)?;
    if matches!(op.as_str(),"plant_status"|"plant_start"|"plant_stop"|"plant_policy") {
        return factory::handle(&lab,&op,&arg);
    }
    if op=="point_history" && arg["catalog"]!=true && arg["plan"].as_i64().is_some_and(|v|v<0){
        return factory::read_archive(&lab,arg)
    }
    if op == "inspect" && !lab.installed() && !lab.folder.join("queue.sqlite3").is_file() {
        return Ok(Value::Null);
    }
    let mut db = open(&lab)?;
    if matches!(op.as_str(), "alarm_settings" | "alarm_query" | "point_history" | "batch" | "status" | "inspect") {
        db.execute_batch("PRAGMA query_only=ON;")?;
    }
    if op == "alarm_wx_bind" {
        if !lab.installed() || !lab.folder.join("alarm-device.dpapi").is_file() ||
            db.execute("UPDATE wx_resident SET request=unixepoch() WHERE bound=0 AND request=0
            AND EXISTS(SELECT 1 FROM wx_active WHERE member='phone')
            AND EXISTS(SELECT 1 FROM control WHERE desired=1 AND status='live' AND unixepoch()-heartbeat BETWEEN 0 AND 20)",[])? != 1 {
            return Err("binding unavailable".into());
        }
        return Ok(json!({"requested":true}));
    }
    if op == "alarm_wx_open" {
        db.execute_batch("PRAGMA query_only=ON;")?;
        return lab.open_phone(&db,&arg);
    }
    if op == "alarm_notice_status" {
        return lab.ensure_notifier(&db);
    }
    if op == "inspect" {
        // Reconnect a pre-upgrade running collector without stopping acquisition.
        let _ = lab.ensure_notifier(&db);
    }
    if matches!(op.as_str(), "alarm_settings" | "alarm_query" | "alarm_save" | "alarm_action") {
        let mut result = alarms::handle(&mut db, &op, &arg)?;
        if op == "alarm_settings" || op == "alarm_save" {
            // A delivery fault must not convert a committed rule edit into a failed save.
            result["delivery"] = lab.ensure_notifier(&db).unwrap_or(json!({"fault":"storage"}));
        }
        return Ok(result);
    }
    if op == "point_history" {
        return factory::history(&lab, &mut db, arg);
    }
    if op == "point_feed" {
        return point_feed(&mut db, arg);
    }
    if op == "ack" {
        let seq = arg.get("seq").and_then(Value::as_i64).ok_or("ack")?;
        let at = arg.get("at").and_then(Value::as_i64).ok_or("time")?;
        // The ack may delete rows. Avoid a read-to-write snapshot upgrade
        // racing a collector commit between the identity check and delete.
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM readings WHERE seq=? AND t=?)",
            params![seq, at],
            |row| row.get::<_, bool>(0),
        )? {
            tx.execute(
                "DELETE FROM readings WHERE seq<=? AND t<=?",
                params![seq, at],
            )?;
            tx.execute("DELETE FROM versions WHERE id<>(SELECT version FROM control) AND NOT EXISTS (SELECT 1 FROM readings WHERE version=versions.id)",[])?;
        }
        tx.commit()?;
        return Ok(Value::Null);
    }
    if op == "batch" {
        let tx = db.transaction()?;
        let page = batch(&tx)?;
        tx.commit()?;
        return Ok(page);
    }
    let time = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() as i64;
    match op.as_str() {
        "inspect" | "status" => {}
        "login" => {
            let enable = arg.as_bool().ok_or("switch")?;
            let previous = lab.registered()?;
            lab.startup(enable)?;
            if let Err(e) = db.execute("UPDATE control SET resume=?", [enable]) {
                let _ = lab.startup(previous);
                return Err(e.into());
            }
        }
        "start" => {
            let conf = arg.as_str().ok_or("config")?.to_string();
            let arg: Value = serde_json::from_str(&conf)?;
            let secs = arg
                .get("seconds")
                .and_then(Value::as_i64)
                .ok_or("interval")?;
            // Keep the original serialized order for pre-existing archive signatures.
            if !matches!(secs, 1 | 2 | 5 | 10)
                || arg.get("archiveSeconds").is_some_and(|v| !matches!(v.as_i64(),Some(1|5|15|30|60|300|900|1800|3600)))
                || conf.len() > 512 * 1024
                || arg.get("assets").and_then(Value::as_array).map(Vec::len) != Some(9)
                || !lab.installed()
            {
                return Err("configuration".into());
            }
            let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let (pid, beat, prior): (i64, i64, bool) =
                tx.query_row("SELECT pid,heartbeat,desired FROM control", [], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?;
            if prior && pid != 0 && (0..=secs + 6).contains(&(time - beat)) {
                return Err("already running".into());
            }
            tx.execute("INSERT OR IGNORE INTO versions(config) VALUES(?)", [&conf])?;
            tx.execute("UPDATE control SET desired=1,version=(SELECT id FROM versions WHERE config=?),seconds=?,status='connecting',heartbeat=?,pid=0",params![conf,secs,time])?;
            tx.commit()?;
            if let Err(e) = lab.launch() {
                db.execute("UPDATE control SET desired=0,status='failed'", [])?;
                return Err(e);
            }
        }
        "stop" => {
            alarms::stop(&mut db, time)?;
        }
        _ => return Err("unsupported lab operation".into()),
    }
    let tx = db.transaction()?;
    let mut result=tx.query_row("SELECT desired,resume,seconds,pid,heartbeat,last,total,removed,status,gateway FROM control",[],|r|{
        Ok(json!({"desired":r.get::<_,bool>(0)?,"resume":r.get::<_,bool>(1)?,"seconds":r.get::<_,i64>(2)?,
            "pid":r.get::<_,i64>(3)?,"heartbeat":r.get::<_,i64>(4)?,"last":r.get::<_,i64>(5)?,"total":r.get::<_,i64>(6)?,
            "removed":r.get::<_,i64>(7)?,"status":r.get::<_,String>(8)?,"gateway":r.get::<_,bool>(9)?}))
    })?;
    result["pending"] =
        json!(tx.query_row("SELECT (SELECT count(*) FROM readings)+coalesce((SELECT sum(frames-1) FROM pending_blocks),0)", [], |r| r.get::<_, i64>(0))?);
    tx.commit()?;
    if op != "status" {
        result["registered"] = json!(lab.registered().unwrap_or(false));
        result["installed"] = json!(lab.installed());
    }
    Ok(result)
}

pub fn scope(path: &Path) -> String {
    let bytes = Sha256::digest(path.to_string_lossy().to_lowercase().as_bytes());
    bytes[..16].iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod queue_access_tests {
    use super::*;

    #[test]
    fn live_feed_and_history_do_not_reserve_writer() -> Result<()> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("queue.sqlite3");
        let mut ui = Connection::open(&path)?;
        ui.execute_batch("PRAGMA journal_mode=WAL;PRAGMA busy_timeout=50")?;
        ui.execute_batch(SCHEMA)?;
        ui.execute_batch(FEEDS)?;
        let config = json!([{"id":"a","seconds":1,"timeout":500,"kind":0,
            "protocol":"MQTT","points":[{"id":"k","sampleSeconds":1,"archiveSeconds":1,
            "mode":"rate","scale":1,"offset":0}]}]).to_string();
        let revision = point_feed(&mut ui, json!(config))?["version"].clone();
        assert_eq!(revision, 1);
        let writer = Connection::open(&path)?;
        writer.execute_batch("BEGIN IMMEDIATE;UPDATE feed_health SET error='write'")?;
        for arg in [revision.clone(), json!(config)] {
            let feed = point_feed(&mut ui, arg)?;
            assert_eq!(feed["fault"], "");
            assert_eq!(feed["version"], 1);
        }
        let history = point_history(&mut ui, json!({"plan":1,"device":"a","point":"k","start":0,"end":5}))?;
        assert_eq!(history["bins"],json!([]));
        writer.execute_batch("COMMIT")?;
        assert_eq!(point_feed(&mut ui, revision)?["fault"],"write");
        Ok(())
    }
}
