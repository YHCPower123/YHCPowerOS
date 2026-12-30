//! Read-only receiver. The release build always pins its own demo endpoint.
use super::*;
const AGENT:&[u8]=concat!(include_str!("../../../../../scripts/energy-lab/plant_stream.py"),"\n",include_str!("../../../../../scripts/energy-lab/factory_receiver.py")).as_bytes();
const TABLES:&str=include_str!("../../../../../scripts/energy-lab/factory_receiver.sql");

// The example sites are computed on this PC by the same modules the server runs.
// Their curves are a pinned build input (build.rs), never part of the source.
#[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
const SAMPLE:&[(&str,&[u8])]=&[
    ("__init__.py",include_bytes!("../../../../../services/platform-api/src/yhcpower_platform/energy_fleet/__init__.py")),
    ("model.py",include_bytes!("../../../../../services/platform-api/src/yhcpower_platform/energy_fleet/model.py")),
    ("facility.py",include_bytes!("../../../../../services/platform-api/src/yhcpower_platform/energy_fleet/facility.py")),
    ("receiver.py",include_bytes!("../../../../../services/platform-api/src/yhcpower_platform/energy_fleet/receiver.py")),
    ("sample_sites.py",include_bytes!("../../../../../services/platform-api/src/yhcpower_platform/energy_fleet/sample_sites.py")),
    ("public_campus.py",include_bytes!("../../../../../services/platform-api/src/yhcpower_platform/energy_fleet/public_campus.py")),
    ("public-4.dat.gz",include_bytes!(concat!(env!("OUT_DIR"),"/energy-sample-public-4.dat.gz"))),
    ("reference.gz",include_bytes!(concat!(env!("OUT_DIR"),"/energy-sample-reference.gz"))),
    ("sites.gz",include_bytes!(concat!(env!("OUT_DIR"),"/energy-sample-sites.gz"))),
];

#[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
const CURVES:[(&str,&str);3]=[
    ("public-4.dat.gz","e0e57aa21f3995dd080c139d83202f78afc64cdfd99557e53c707760db28b3aa"),
    ("reference.gz","0cec958d370e34a4d322da4017a9b25f1170bf405488db6aceb610f6f3370c6a"),
    ("sites.gz","b7da9fcaa0c6fe1fd1e080983fc083c7317fafb46fd618bdff2c942c0377c190"),
];

// A self-hosted website decides whether its installer carries the curves (site.rs).
// One that has not added the example stations yet (sites.gz) keeps the first two examples.
#[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
fn site_sample()->Option<Vec<(&'static str,Vec<u8>)>>{
    let folder=crate::site::data("energy-sample")?;
    CURVES.iter().map(|(name,digest)|{
        let bytes=match fs::read(folder.join(name)){Err(_) if *name=="sites.gz"=>return Some((*name,Vec::new())),read=>read.ok()?};
        (format!("{:x}",Sha256::digest(&bytes))==*digest).then_some((*name,bytes))
    }).collect()
}

#[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
fn has_sample()->bool{SAMPLE.iter().all(|(_,bytes)|!bytes.is_empty())||site_sample().is_some()}
#[cfg(not(all(feature="product-https",not(feature="local-daily-designs"))))]
fn has_sample()->bool{true}

// The equipment of the example stations comes with their curves, so a copy without sites.gz knows nothing about them.
#[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
fn station_specs()->&'static std::collections::BTreeMap<String,Value>{
    #[derive(serde::Deserialize)]
    struct Stations{#[serde(default)]specs:std::collections::BTreeMap<String,Value>}
    static SPECS:std::sync::OnceLock<std::collections::BTreeMap<String,Value>>=std::sync::OnceLock::new();
    SPECS.get_or_init(||{
        let compiled=SAMPLE.iter().find(|(name,_)|*name=="sites.gz").map_or(&[][..],|(_,bytes)|*bytes).to_vec();
        let bytes=if compiled.is_empty(){site_sample().and_then(|files|files.into_iter().find(|(name,_)|*name=="sites.gz")).map(|(_,bytes)|bytes).unwrap_or_default()}else{compiled};
        if bytes.is_empty(){return Default::default()}
        serde_json::from_reader::<_,Stations>(std::io::BufReader::new(flate2::read::GzDecoder::new(bytes.as_slice()))).map(|v|v.specs).unwrap_or_default()
    })
}
#[cfg(not(all(feature="product-https",not(feature="local-daily-designs"))))]
fn station_specs()->&'static std::collections::BTreeMap<String,Value>{
    static NONE:std::collections::BTreeMap<String,Value>=std::collections::BTreeMap::new();
    &NONE
}

#[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
fn stage_sample(folder:&Path)->Result<()>{
    let site=if SAMPLE.iter().any(|(_,bytes)|bytes.is_empty()){site_sample().ok_or("example data not included in this copy")?}else{Vec::new()};
    let mut dir=folder.to_path_buf();
    for part in ["plant-sample","energy_fleet"]{
        dir.push(part);check(&dir)?;
        fs::create_dir_all(&dir)?;
    }
    for (name,compiled) in SAMPLE{
        let bytes=site.iter().find(|(own,_)|own==name).map_or(*compiled,|(_,bytes)|bytes);
        let path=dir.join(name);
        check(&path)?;
        if fs::read(&path).ok().as_deref()==Some(bytes){continue}
        let mut next=tempfile::NamedTempFile::new_in(&dir)?;
        std::io::Write::write_all(&mut next,bytes)?;
        next.persist(&path)?;
    }
    Ok(())
}

// Tells the reader that a page is open. One small write every half minute.
#[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
pub(super) fn watched(lab:&Lab)->Result<()>{
    let path=lab.folder.join("plant-viewer");
    check(&path)?;
    let recent=fs::metadata(&path).and_then(|m|m.modified()).ok()
        .and_then(|t|SystemTime::now().duration_since(t).ok()).is_some_and(|age|age.as_secs()<30);
    if !recent&&lab.folder.is_dir(){fs::write(&path,b"1")?}
    Ok(())
}

fn connect(lab:&Lab,write:bool)->Result<Option<Connection>>{
    check(&lab.folder)?;
    for name in ["plant.sqlite3","plant.sqlite3-wal","plant.sqlite3-shm","plant-reader.dpapi","plant-reader.lock"]{
        check(&lab.folder.join(name))?;
    }
    let path=lab.folder.join("plant.sqlite3");
    if !write && !path.is_file(){return Ok(None)}
    let db=if write{
        fs::create_dir_all(&lab.folder)?;
        Connection::open(path)?
    }else{Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?};
    db.busy_timeout(Duration::from_secs(2))?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;")?;
    if write {
        db.execute_batch(&format!("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;BEGIN IMMEDIATE;{FEEDS}{TABLES}COMMIT;"))?;
    }
    Ok(Some(db))
}

pub(super) fn read_archive(lab:&Lab,arg:Value)->Result<Value>{
    point_history(&mut connect(lab,false)?.ok_or("remote")?,arg)
}

pub(super) fn history(lab:&Lab, normal:&mut Connection,arg:Value)->Result<Value>{
    if arg["catalog"]==true {
        let mut list=point_history(normal,arg.clone())?;
        if let Some(mut extra)=connect(lab,false)? {
            let remote=point_history(&mut extra,arg)?;
            list.as_array_mut().ok_or("catalog")?.extend(remote.as_array().ok_or("remote")?.iter().rev().cloned());
        }
        return Ok(list);
    }
    if arg["plan"].as_i64().is_some_and(|v|v<0){
        return read_archive(lab,arg)
    }
    point_history(normal,arg)
}

// Latest values live in the receiver's session-local, pagefile-backed view.
// Read-only, never used for history, settings, file paths or credentials.
fn preview(scope: &str, generation:i64) -> Option<Value> {
    const SIZE:usize=1<<20;
    #[link(name="kernel32")]
    unsafe extern "system" {
        fn OpenFileMappingW(access:u32,inherit:i32,name:*const u16)->*mut std::ffi::c_void;
        fn MapViewOfFile(handle:*mut std::ffi::c_void,access:u32,high:u32,low:u32,bytes:usize)->*const u8;
        fn UnmapViewOfFile(data:*const u8)->i32;
        fn CloseHandle(handle:*mut std::ffi::c_void)->i32;
    }
    let name:Vec<u16>=format!("Local\\YhcMeterV1-{scope}").encode_utf16().chain([0]).collect();
    let mut body=Vec::new();
    // SAFETY: request an exact, fixed size and FILE_MAP_READ. Copy bytes out
    // before unmapping. A changed or odd sequence means an incomplete frame.
    unsafe {
        let handle=OpenFileMappingW(4,0,name.as_ptr());
        if handle.is_null(){return None;}
        let ptr=MapViewOfFile(handle,4,0,0,SIZE);
        CloseHandle(handle);
        if ptr.is_null(){return None;}
        let seq=ptr.cast::<u32>().read_volatile();
        let len=ptr.add(4).cast::<u32>().read_volatile() as usize;
        if seq>0 && seq%2==0 && len<=SIZE-8 {
            body.resize(len,0u8);
            std::ptr::copy_nonoverlapping(ptr.add(8),body.as_mut_ptr(),len);
        }
        std::sync::atomic::fence(std::sync::atomic::Ordering::Acquire);
        let after=ptr.cast::<u32>().read_volatile();
        UnmapViewOfFile(ptr);
        if seq!=after{return None;}
    }
    let v:Value=serde_json::from_slice(&body).ok()?;
    (v["generation"].as_i64()==Some(generation)).then_some(v)
}

fn set_periods(db:&mut Connection,arg:&Value)->Result<()> {
    let plan=arg["plan"].as_i64().filter(|id|*id<0).ok_or("invalid factory")?;
    let widths=arg["widths"].as_array().ok_or("intervals")?;
    let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let (key,labels):(String,String)=tx.query_row("SELECT site,labels FROM plant_catalog WHERE plan=? AND state<>'removed'",[plan],|r|Ok((r.get(0)?,r.get(1)?)))?;
    if serde_json::from_str::<Vec<String>>(&labels)?.len()!=widths.len() || widths.is_empty() ||
        widths.iter().any(|i|!matches!(i.as_u64(),Some(1|5|15|30|60|300|900|1800|3600))) {
        return Err("invalid saving period".into())
    }
    tx.execute("INSERT INTO plant_policy(site,widths) VALUES(?,?) ON CONFLICT(site) DO UPDATE SET widths=excluded.widths",
        params![key,serde_json::to_string(widths)?])?;
    tx.commit()?;
    Ok(())
}

// Start or stop some projects, or all when none is named. The reader stays on
// while at least one project is collected; its own switch is never per project.
fn switch(tx:&Connection,arg:&Value,on:bool)->Result<bool>{
    let mut all=tx.prepare("SELECT site FROM plant_catalog WHERE state<>'removed'")?;
    let known=all.query_map([],|r|r.get::<_,String>(0))?.collect::<std::result::Result<Vec<_>,_>>()?;
    let chosen=match &arg["sites"]{
        Value::Null=>known.clone(),
        Value::Array(list) if !list.is_empty()&&list.len()<=64=>list.iter().map(|v|{
            v.as_str().filter(|key|known.iter().any(|k|k==key)).map(String::from).ok_or_else(||"unknown project".into())
        }).collect::<Result<Vec<_>>>()?,
        _=>return Err("projects".into()),
    };
    // While the reader was off as a whole nothing was collected. Keep the other
    // projects stopped, from its last sign of life, when one is started again.
    tx.execute("INSERT OR IGNORE INTO plant_halt(site,since)
        SELECT site,(SELECT CASE WHEN pulse>0 THEN MIN(pulse,unixepoch()) ELSE unixepoch() END FROM plant_control)
        FROM plant_catalog WHERE state<>'removed' AND (SELECT enabled FROM plant_control)=0",[])?;
    for key in &chosen{
        if on{
            tx.execute("UPDATE plant_halt SET until=MAX(since,unixepoch()) WHERE site=? AND until IS NULL",[key])?;
        }else{
            tx.execute("INSERT INTO plant_halt(site,since) SELECT ?1,unixepoch()
                WHERE NOT EXISTS(SELECT 1 FROM plant_halt WHERE site=?1 AND until IS NULL)
                ON CONFLICT(site,since) DO UPDATE SET until=NULL",[key])?;
        }
    }
    // Repairs look back one day only.
    tx.execute("DELETE FROM plant_halt WHERE until<unixepoch()-172800",[])?;
    let left:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM plant_catalog c WHERE state<>'removed'
        AND NOT EXISTS(SELECT 1 FROM plant_halt h WHERE h.site=c.site AND h.until IS NULL))",[],|r|r.get(0))?;
    Ok(on||left)
}

fn live_for(data:&Value,key:&str,n:usize)->Option<Value>{
    let site=data["sites"].as_array()?.iter().find(|s|s["id"]==key)?;
    let period=site["period"].as_i64().filter(|p|matches!(p,1|2|3|5|15|30|60|120|180|300|900|1800))?;
    let rows=site["rows"].as_array()?;
    let at=site["at"].as_i64()?;
    if rows.len()!=n || at>data["now"].as_i64()? || data["now"].as_i64()?-at>period+5 ||
        !rows.iter().all(|r|r.as_array().is_some_and(|a|a.len()==10 && a.iter().all(|v|v.as_f64().is_some_and(|f|f.is_finite() && f.abs()<=1e7)))){return None;}
    let tail=site["tail"].as_array()?;
    if tail.len()>90 || !tail.iter().all(|x| x["at"].as_i64().is_some_and(|t|t>at-90&&t<=at) &&
        x["rows"].as_array().is_some_and(|v|v.len()==n&&v.iter().all(|r|r.as_array().is_some_and(
           |a|a.len()==10&&a.iter().all(|v|v.as_f64().is_some_and(|f|f.is_finite()&&f.abs()<=1e7)))))){return None}
    Some(json!({"at":at,"rows":rows,"tail":tail,"ref":site["ref"].as_i64()?}))
}

// The last reading of a stopped project: the seconds kept at the stop, or else
// the end of its saved history (stopped by an earlier version, or cut off).
fn last_known(tx:&Connection,key:&str,n:usize)->Result<Option<Value>>{
    let has:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='plant_last')",[],|r|r.get(0))?;
    let kept=if has{tx.query_row("SELECT packet FROM plant_last WHERE site=?",[key],|r|r.get::<_,String>(0)).optional()?}else{None};
    let kept=kept.and_then(|text|serde_json::from_str::<Value>(&text).ok())
        .filter(|v|v["at"].is_i64()&&v["rows"].as_array().is_some_and(|rows|rows.len()==n));
    let stream:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='plant_stream')",[],|r|r.get(0))?;
    if !stream{return Ok(kept)}
    let mut plans=tx.prepare_cached("SELECT plan FROM plant_stream WHERE site=? ORDER BY plan")?;
    let plans=plans.query_map([key],|r|r.get::<_,i64>(0))?.collect::<std::result::Result<Vec<_>,_>>()?;
    let mut end=tx.prepare_cached("SELECT at,value FROM point_bins WHERE plan=? AND point=? ORDER BY slot DESC LIMIT 1")?;
    'plans:for plan in plans{
        let mut at=0;
        let mut rows=Vec::new();
        for i in 1..=n{
            let mut row=Vec::new();
            for code in ["grid","pv","battery","soc","ev","water","air","compressor","process","carbon"]{
                let Some((t,v))=end.query_row(params![plan,format!("{key}-{i:02}.{code}")],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,f64>(1)?))).optional()? else{continue 'plans};
                // A saved window ends one second after its last reading.
                at=at.max(t-1);row.push(v);
            }
            // The common case: what was kept at the stop is the latest.
            if i==1&&kept.as_ref().is_some_and(|v|v["at"].as_i64()>=Some(at)){return Ok(kept)}
            rows.push(row);
        }
        return Ok(Some(json!({"at":at,"ref":0,"rows":rows,"tail":[]})));
    }
    Ok(kept)
}

pub(super) fn handle(lab:&Lab,op:&str,arg:&Value)->Result<Value>{
    let Some(mut db)=connect(lab,op!="plant_status")? else{
        return Ok(json!({"enabled":false,"status":"off","sites":[],"sample":has_sample()}));
    };
    // Reconnect a previously enabled receiver after Windows or the process
    // exited. Do not start a stopped reader, including concurrent user stops.
    // A reader left running by an earlier version of the app is replaced too.
    let script=lab.folder.join(format!("plant-reader-{:x}.py",Sha256::digest(AGENT)));
    let outdated=!script.exists();
    let resume=op=="plant_status" && arg["readOnly"]!=true && db.query_row("SELECT enabled=1 AND (pulse<unixepoch()-75 OR ?) AND status<>'expired' FROM plant_control",[outdated],|r|r.get::<_,bool>(0))?;
    if resume {db=connect(lab,true)?.ok_or("reader missing")?;}
    if op=="plant_policy"{set_periods(&mut db,arg)?;} else if op=="plant_start" || resume {
        if !lab.python.is_file(){return Err("runtime unavailable".into())}
        check(&script)?;
        #[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
        stage_sample(&lab.folder)?;
        if !script.exists(){
            use std::io::Write;
            let mut out=fs::OpenOptions::new().write(true).create_new(true).open(&script)?;
            out.write_all(AGENT)?;out.sync_all()?;
        }
        if fs::read(&script)?.as_slice()!=AGENT{return Err("unexpected receiver".into())}
        let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if !resume{switch(&tx,arg,true)?;}
        let n=tx.execute("UPDATE plant_control SET generation=generation+1,enabled=1,status='connecting',pulse=unixepoch()
            WHERE (enabled=0 AND ?=0) OR (enabled=1 AND (pulse<unixepoch()-75 OR ?))",params![resume as i64,outdated])?;
        if n==1 {
            let generation:i64=tx.query_row("SELECT generation FROM plant_control",[],|r|r.get(0))?;
            let mut child=Command::new(&lab.python);
            child.args(["-I","-B"]).arg(script).arg(generation.to_string());
            #[cfg(all(feature="product-https",not(feature="local-daily-designs")))]
            {
                check(&lab.python)?;
                if format!("{:x}",Sha256::digest(fs::read(&lab.python)?))!="435e222945e1a110559fb71b5ebff8c3d698689b5e5eee0371815c1141d72738"{
                    return Err("runtime changed".into())
                }
                child.arg("--sample");
            }
            child.current_dir(&lab.folder).creation_flags(0x08000000).spawn()?;
        }
        tx.commit()?;
    }else if op=="plant_stop" {
        let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if !switch(&tx,arg,false)?{
            tx.execute("UPDATE plant_control SET generation=generation+1,enabled=0,status='off'",[])?;
        }
        tx.commit()?;
    }else if op!="plant_status"{return Err("unknown receiver operation".into())}
    let dashboard=op=="plant_status" && arg["dashboard"]==true;
    let tx=db.transaction()?;
    let mut state=tx.query_row("SELECT enabled,status,pulse,healthy,expires,receiver FROM plant_control",[],|r|
       Ok(json!({"enabled":r.get::<_,i64>(0)?==1,"status":r.get::<_,String>(1)?,
        "pulse":r.get::<_,i64>(2)?,"healthy":r.get::<_,i64>(3)?,"expires":r.get::<_,i64>(4)?,
        "receiver":r.get::<_,String>(5)?})))?;
    if dashboard {state.as_object_mut().ok_or("control")?.remove("receiver");}
    let generation:i64=tx.query_row("SELECT generation FROM plant_control",[],|r|r.get(0))?;
    let stream=if state["enabled"]==true{preview(&lab.scope,generation).unwrap_or(Value::Null)}else{Value::Null};
    let has_policy:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='plant_policy')",[],|r|r.get(0))?;
    let has_halts:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='plant_halt')",[],|r|r.get(0))?;
    state["revision"]=json!(generation);
    state["sample"]=json!(has_sample());
    state["sourceAt"]=stream["now"].clone();
    state["receivedAt"]=stream["receivedAt"].clone();
    let mut sites=Vec::new();
    let mut plants=tx.prepare("SELECT plan,park,factory,labels,state,site FROM plant_catalog ORDER BY park,factory")?;
    let mut rows=plants.query([])?;
    let mut packets=tx.prepare("SELECT received,packet FROM plant_frames WHERE plan=? ORDER BY seq DESC LIMIT ?")?;
    while let Some(r)=rows.next()?{
        let plan:i64=r.get(0)?;
        let labels:Value=serde_json::from_str(&r.get::<_,String>(3)?)?;
        let mut series=Vec::new();
        let mut samples=packets.query([plan,if dashboard {3}else{96}])?;
        while let Some(sample)=samples.next()?{
            let mut packet:Value=serde_json::from_str(&sample.get::<_,String>(1)?)?;
            packet["received"]=json!(sample.get::<_,i64>(0)?);series.push(packet);
        }
        series.reverse();
        let key:String=r.get(5)?;
        let n=labels.as_array().ok_or("meter labels")?.len();
        let halted=if has_halts{tx.query_row("SELECT since FROM plant_halt WHERE site=? AND until IS NULL",[&key],|r|r.get::<_,i64>(0)).optional()?}else{None};
        let collecting=state["enabled"]==true&&halted.is_none();
        let mut live=if collecting&&r.get::<_,String>(4)?=="running"{live_for(&stream,&key,n)}else{None};
        let mut widths=json!(vec![60;n]);
        let mut current=None::<i64>;
        if has_policy {
            if let Some(v)=tx.query_row("SELECT widths FROM plant_policy WHERE site=?",[&key],|r|r.get::<_,String>(0)).optional()?{
                widths=serde_json::from_str(&v)?;
            }
            current=tx.query_row("SELECT plan FROM plant_stream WHERE site=? ORDER BY plan LIMIT 1",[&key],|r|r.get(0)).optional()?;
        }
        let period=stream["sites"].as_array().and_then(|a|a.iter().find(|s|s["id"]==key))
            .and_then(|s|s["period"].as_i64()).filter(|p|matches!(p,1|2|3|5|15|30|60|120|180|300|900|1800));
        // The UI acknowledges only complete previews. Scope its cursor to
        // this immutable stream plan and receiver generation. Archive writes
        // never use this cursor. The current row always travels in full.
        if dashboard && arg["revision"].as_i64()==Some(generation) && current.is_some() {
            if let (Some(v), Some(since))=(live.as_mut(),arg["after"].get(current.unwrap().to_string()).and_then(Value::as_i64)){
                let at=v["at"].as_i64().ok_or("clock")?;
                if (at-90..=at).contains(&since) {
                    if let Some(items)=v["tail"].as_array_mut(){
                        items.retain(|x|x["at"].as_i64().is_some_and(|t|t>since&&t<at));
                    }
                }
            }
        }
        sites.push(json!({"plan":plan,"period":period,"streamPlan":current,"park":r.get::<_,String>(1)?,"name":r.get::<_,String>(2)?,
            "labels":labels,"state":r.get::<_,String>(4)?}));
        let entry=sites.last_mut().ok_or("catalog")?;
        if let Some(spec)=station_specs().get(&key){entry["spec"]=spec.clone();}
        entry["siteKey"]=json!(key);
        entry["collecting"]=json!(collecting);
        entry["stoppedAt"]=json!(halted);
        entry["cloudProject"]=json!(key=="plant-27b528982bae4815b4c9c4fc05f50469");
        entry["live"]=live.unwrap_or(Value::Null);
        if !collecting{entry["last"]=last_known(&tx,&key,n)?.unwrap_or(Value::Null);}
        entry["frames"]=Value::Array(series);
        entry["widths"]=widths;
    }
    state["sites"]=Value::Array(sites);
    Ok(state)
}

// A historical roll-up has one common clock. Never average unlike periods
// or split a coarse bin. The configured widths form a divisibility chain.
// Only the factory stream protocol has the semantics required for summing.
pub(super) fn rollup(db:&Connection,version:i64,plan:&Value,code:&str,start:i64,end:i64)->Result<Value>{
    let devices=plan.as_array().filter(|ds|!ds.is_empty()&&ds.len()<=64).ok_or("scope")?;
    let mut tags=Vec::new();
    let mut width=1i64;
    for (i,d) in devices.iter().enumerate(){
        if d["protocol"]!="工厂用能"{return Err("scope".into())}
        let p=d["points"].as_array().ok_or("tags")?.iter().find(|p|p["code"]==code).ok_or("channel")?;
        let w=p["archiveSeconds"].as_i64().filter(|n|matches!(*n,1|5|15|30|60|300|900|1800|3600)).ok_or("period")?;
        if p["sampleSeconds"]!=1||p["mode"]!=(if code=="soc"{"gauge"}else{"rate"}){return Err("mode".into())}
        width=width.max(w);
        let weight=if code=="soc"{[240.,320.,360.,280.][i%4]}else{1.};
        tags.push((d["id"].as_str().ok_or("device")?,p["id"].as_str().ok_or("point")?,w,weight));
    }
    let divisor=if code=="soc"{tags.iter().map(|x|x.3).sum::<f64>()}else{1.};
    let mut sums=std::collections::BTreeMap::<i64,(i64,f64,f64)>::new();
    let mut query=db.prepare("SELECT slot,at,value,covered,area,gaps,width,step FROM point_bins
      WHERE plan=? AND point=? AND device=? AND slot>=? AND slot<? ORDER BY slot")?;
    let first=((start+width-1)/width)*width;
    let stop=end-end%width;
    for (device,point,w,weight) in tags{
        if width%w!=0{return Err("clock".into())}
        let mut rows=query.query(params![version,point,device,first,stop])?;
        while let Some(row)=rows.next()?{
            let slot=row.get::<_,i64>(0)?;
            if slot%w!=0 || row.get::<_,i64>(6)?!=w || row.get::<_,i64>(7)?!=1{return Err("clock".into())}
            let base=slot-slot%width;
            let sum=sums.entry(base).or_default();
            if row.get::<_,i64>(3)?==w && row.get::<_,i64>(5)?==0 && row.get::<_,i64>(1)?==slot+w {
                if let Some(value)=row.get::<_,Option<f64>>(2)?{
                    sum.0+=w;sum.1+=row.get::<_,f64>(4)?*weight;
                    if slot+w==base+width{sum.2+=value*weight;}
                }
            }
            if sums.len()>50000{return Ok(json!({"tooMany":true}))}
        }
    }
    let mut packed=Vec::with_capacity(sums.len());
    for (slot,(n,area,last)) in sums{
        let ok=n==width*devices.len() as i64;
        let seconds=if ok{width}else{0};
        let v=ok.then_some(last/divisor);
        // Do not add per-device peaks, which can occur at different seconds.
        packed.push(json!([slot,1,width,slot+width,v,null,null,seconds,seconds,if ok{area/divisor}else{0.},if ok{0}else{1},"estimated"]));
    }
    let mut result=json!({"raw":[]});
    result["packed"]=Value::Array(packed);
    Ok(result)
}
