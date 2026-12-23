//! Simulation-only alarm preferences and immutable transition evidence.
use super::{latest_plan, Result};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;

#[path = "alarm_wechat.rs"]
pub(super) mod wechat;

pub(super) const SCHEMA: &str = concat!(
    include_str!("../../../../scripts/energy-lab/alarms.sql"),
    "\n",
    include_str!("../../../../scripts/energy-lab/alarm_ops.sql"),
    "\n",
    include_str!("../../../../scripts/energy-lab/alarm_notify.sql"),
    "\n",
    include_str!("../../../../scripts/energy-lab/alarm_wechat.sql")
);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PointRule {
    device: String,
    point: String,
    mode: String,
    unit: String,
    #[serde(rename = "enabled")]
    _enabled: bool,
    high: Option<f64>,
    low: Option<f64>,
    n: u32,
    miss: u32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Rules {
    offline: u32,
    interrupt: u32,
    points: Vec<PointRule>,
}

fn validate(body: &Value, devices: &Value) -> Result<()> {
    let rules: Rules = serde_json::from_value(body.clone())?;
    if !(1..=60).contains(&rules.offline) || !(15..=86400).contains(&rules.interrupt) {
        return Err("alarm timing".into());
    }
    let devices = devices.as_array().ok_or("plan")?;
    let mut seen = HashSet::new();
    for r in &rules.points {
        if !seen.insert(&r.point)
            || !(1..=60).contains(&r.n)
            || !(1..=60).contains(&r.miss)
            || r.low.zip(r.high).is_some_and(|(low, high)| low >= high)
            || [r.low, r.high]
                .into_iter()
                .flatten()
                .any(|v| !v.is_finite())
            || !devices.iter().any(|d| {
                d["id"] == r.device
                    && d["points"].as_array().is_some_and(|a| {
                        a.iter().any(|p| {
                            p["id"] == r.point && p["unit"] == r.unit && p["mode"] == r.mode
                        })
                    })
            })
        {
            return Err("alarm rule".into());
        }
    }
    Ok(())
}

pub(super) fn stop(db: &mut Connection, now: i64) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute("UPDATE control SET desired=0,status='stopped'", [])?;
    tx.execute(
        "UPDATE alarm_events SET ended=max(started,?),reason='stopped' WHERE ended IS NULL",
        [now],
    )?;
    tx.execute("DELETE FROM alarm_state WHERE id=1", [])?;
    tx.commit()?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Channel {
    sound: bool,
    popup: bool,
    seconds: u32,
}

fn channels(value: &Value) -> Result<[Channel; 3]> {
    let rows: [Channel; 3] = serde_json::from_value(value.clone())?;
    for row in &rows {
        if !matches!(
            row.seconds,
            0 | 5 | 10 | 30 | 60 | 180 | 300 | 600 | 900 | 1800 | 3600
        ) {
            return Err("invalid reminder interval".into());
        }
    }
    Ok(rows)
}

pub(super) fn delivery(db: &Connection) -> Result<Value> {
    let (desired, raw, age, fault): (bool, String, i64, String) = db.query_row(
        "SELECT desired,body,unixepoch()-pulse,fault FROM alarm_notices CROSS JOIN control",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let enabled = channels(&serde_json::from_str(&raw)?)?
        .iter()
        .any(|c| c.sound || c.popup)
        || db.query_row("SELECT exists(SELECT 1 FROM wx_active)",[],|r|r.get::<_,bool>(0))?;
    let resident = if db.query_row("SELECT exists(SELECT 1 FROM sqlite_master WHERE type='table' AND name='wx_resident')",[],|r|r.get::<_,bool>(0))? {
        db.query_row("SELECT phase,bound,credits,unixepoch()-contacted,last_ack FROM wx_resident",[],|r|Ok(json!({
            "phase":r.get::<_,String>(0)?, "bound":r.get::<_,bool>(1)?, "credits":r.get::<_,i64>(2)?,
            "age":r.get::<_,i64>(3)?, "ack":r.get::<_,i64>(4)?
        })))?
    } else { Value::Null };
    Ok(json!({"resident":resident,"enabled":enabled, "desired":desired, "live":(0..=12).contains(&age), "fault":fault}))
}

pub(super) fn handle(db: &mut Connection, op: &str, arg: &Value) -> Result<Value> {
    let save = op == "alarm_save";
    let tx = db.transaction_with_behavior(if save || op == "alarm_action" {
        TransactionBehavior::Immediate
    } else {
        TransactionBehavior::Deferred
    })?;
    if op == "alarm_action" {
        let receipt = action(&tx, arg)?;
        tx.commit()?;
        return Ok(receipt);
    }
    let (revision, body): (i64, String) =
        tx.query_row("SELECT revision,body FROM alarm_settings", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let settings: Value = serde_json::from_str(&body)?;
    if op == "alarm_query" {
        let page = query(&tx, arg, &settings)?;
        tx.commit()?;
        return Ok(page);
    }
    let (plan, config) = latest_plan(&tx)?;
    let devices: Value = serde_json::from_str(&config)?;
    let current_grades = grades(&tx)?;
    let notices: Value = serde_json::from_str(&tx.query_row(
        "SELECT body FROM alarm_notices WHERE id=1",
        [],
        |r| r.get::<_, String>(0),
    )?)?;
    let wx = wechat::current(&tx,plan,&devices)?;
    let mut next = revision;
    let result = if save {
        if arg["plan"] != plan || arg["revision"] != revision {
            return Err("alarm stale".into());
        }
        let updated = &arg["settings"];
        let raw = serde_json::to_string(updated)?;
        if raw.len() > 512 * 1024 {
            return Err("alarm size".into());
        }
        validate(updated, &devices)?;
        let grade_change = arg.get("grades").is_some_and(|g| g != &current_grades);
        if grade_change {
            save_grades(&tx, &devices, &arg["grades"])?;
        }
        let delivery_change = arg.get("notices").is_some_and(|v| v != &notices);
        if delivery_change {
            channels(&arg["notices"])?;
            tx.execute(
                "UPDATE alarm_notices SET body=?,fault='' WHERE id=1",
                [arg["notices"].to_string()],
            )?;
        }
        let wx_change = if let Some(v) = arg.get("wechat") {
            wechat::apply(&tx,&wx,plan,v)?
        } else {false};
        if updated != &settings || grade_change || delivery_change || wx_change {
            next += 1;
            if updated == &settings {
                // Delivery changes don't reset the sample cursor or the threshold streak.
                tx.execute("UPDATE alarm_settings SET revision=?", [next])?;
            } else {
                tx.execute("UPDATE alarm_settings SET revision=?,body=?,effective=coalesce((SELECT max(seq) FROM feed_packets),0)",
                params![next,raw])?;
            }
        }
        json!({"revision":next,"wechat":wechat::current(&tx,plan,&devices)?})
    } else {
        json!({"plan":plan,"revision":revision,"devices":devices,"settings":settings,"grades":current_grades,"notices":notices,"wechat":wx})
    };
    tx.commit()?;
    Ok(result)
}

fn query(db: &Connection, arg: &Value, settings: &Value) -> Result<Value> {
    let (desired,now,since,stamp,period):(bool,i64,i64,i64,i64)=db.query_row(
        "SELECT desired,unixepoch(),coalesce((SELECT json_extract(body,'$.live') FROM alarm_state),heartbeat),
         coalesce((SELECT stamp FROM alarm_state),0),seconds FROM control",[],
        |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?)))?;
    let lim = settings["interrupt"]
        .as_i64()
        .ok_or("alarm timing")?
        .max(period * 2 + 3);
    let (active, interrupt): (i64, bool) = db.query_row(
        "SELECT count(*),coalesce(max(kind='interrupt'),0) FROM alarm_events WHERE ended IS NULL",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    // A dead worker cannot persist its own incident. Show it immediately using
    // its last checkpoint. The next worker reconstructs and closes the event.
    let mut page = json!({"active":active,"desired":desired,"stamp":stamp,"now":now,
        "pending":desired && !interrupt && since>0 && now-since>=lim,"since":since,"limit":lim});
    let kind = arg["kind"].as_str().unwrap_or("");
    let search = arg["search"].as_str().unwrap_or("").trim();
    let stage = arg["stage"].as_str().unwrap_or("");
    let level = arg["level"].as_i64().unwrap_or(-1);
    if kind.len() > 32
        || search.len() > 256
        || !matches!(stage, "" | "new" | "ack" | "note" | "done")
        || !(-1..=3).contains(&level)
    {
        return Err("alarm filters".into());
    }
    let offset = arg["offset"].as_i64().unwrap_or(0).max(0);
    let start = arg["start"].as_i64().unwrap_or(0);
    let end = arg["end"].as_i64().unwrap_or(i64::MAX);
    let more = arg["open"] == true;
    let active_only = arg["history"] != true;
    let snapshot = more && !active_only && arg["snapshot"] == true;
    let condition = if active_only { "e.ended IS NULL" } else { "1" };
    let filter = format!(
        "FROM alarm_events e LEFT JOIN alarm_event_grades g ON g.event=e.id
          LEFT JOIN alarm_actions a ON a.id=(SELECT max(id) FROM alarm_actions WHERE event=e.id)
          WHERE {condition} AND e.started>=?1 AND e.started<?2 AND (?3='' OR e.kind=?3)
          AND instr(lower(e.label),lower(?4))>0 AND (?5=-1 OR coalesce(g.level,0)=?5)
          AND (?6='' OR coalesce(a.type,'new')=?6)"
    );
    if more {
        let total: i64 = db.query_row(
            &format!("SELECT count(*) {filter}"),
            params![start, end, kind, search, level, stage],
            |r| r.get(0),
        )?;
        page["total"] = json!(total);
        if snapshot && total > 20000 {
            page["oversize"] = json!(true);
            page["events"] = json!([]);
            return Ok(page);
        }
    }
    let order = if active_only {
        "coalesce(g.level,0) DESC, e.started DESC,e.id DESC"
    } else {
        "e.started DESC,e.id DESC"
    };
    let size = if snapshot {
        20000
    } else if more {
        20
    } else {
        1
    };
    let mut stmt = db.prepare(&format!(
        "SELECT e.id,e.kind,e.started,e.ended,e.reason,e.detail,e.label,
          coalesce(g.level,0),coalesce(a.type,'new'),e.device,e.point {filter}
          ORDER BY {order} LIMIT ?7 OFFSET ?8"
    ))?;
    let mut rows = stmt.query(params![
        start,
        end,
        kind,
        search,
        level,
        stage,
        size,
        if snapshot { 0 } else { offset }
    ])?;
    let mut log =
        db.prepare("SELECT id,type,actor,body,at FROM alarm_actions WHERE event=? ORDER BY id")?;
    let mut events = Vec::new();
    let mut records = 0usize;
    while let Some(r) = rows.next()? {
        let id = r.get::<_, i64>(0)?;
        let detail: Value = serde_json::from_str(&r.get::<_, String>(5)?)?;
        let mut actions = Vec::new();
        if more && r.get::<_, String>(8)? != "new" {
            let mut items = log.query([id])?;
            while let Some(row) = items.next()? {
                records += 1;
                if records > 50000 {
                    page["oversize"] = json!(true);
                    page["events"] = json!([]);
                    return Ok(page);
                }
                actions.push(json!({"id":row.get::<_,i64>(0)?,"type":row.get::<_,String>(1)?,
                   "actor":row.get::<_,String>(2)?,"text":row.get::<_,String>(3)?,"at":row.get::<_,i64>(4)?}));
            }
        }
        events.push(json!({"id":id,"kind":r.get::<_,String>(1)?,
            "started":r.get::<_,i64>(2)?,"ended":r.get::<_,Option<i64>>(3)?,
            "reason":r.get::<_,String>(4)?,"detail":detail,"label":r.get::<_,String>(6)?,
            "level":r.get::<_,u8>(7)?,"stage":r.get::<_,String>(8)?,"actions":actions,
            "device":r.get::<_,String>(9)?,"point":r.get::<_,String>(10)?}));
    }
    page["events"] = Value::Array(events);
    Ok(page)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Grades {
    offline: u8,
    interrupt: u8,
    points: Vec<Grade>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Grade {
    device: String,
    point: String,
    level: u8,
}

fn grades(db: &Connection) -> Result<Value> {
    let mut out = json!({"points":[]});
    let mut stmt = db.prepare(
        "SELECT category,device,point,level FROM alarm_grades ORDER BY category,device,point",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let key = r.get::<_, String>(0)?;
        let level = r.get::<_, u8>(3)?;
        if key == "point" {
            out["points"].as_array_mut().ok_or("grades")?.push(json!({
             "device":r.get::<_,String>(1)?,"point":r.get::<_,String>(2)?,"level":level}));
        } else {
            out[key] = json!(level);
        }
    }
    Ok(out)
}

fn save_grades(db: &Connection, devices: &Value, body: &Value) -> Result<()> {
    let g: Grades = serde_json::from_value(body.clone())?;
    let mut allowed = HashSet::new();
    for d in devices.as_array().ok_or("plan")? {
        for p in d["points"].as_array().ok_or("points")? {
            allowed.insert((
                d["id"].as_str().ok_or("device")?,
                p["id"].as_str().ok_or("point")?,
            ));
        }
    }
    for p in &g.points {
        if !(1..=3).contains(&p.level) || !allowed.remove(&(p.device.as_str(), p.point.as_str())) {
            return Err("unknown or duplicate point grade".into());
        }
    }
    // Replace only current point preferences; the historical grade table is append-only.
    db.execute("DELETE FROM alarm_grades WHERE category='point'", [])?;
    for (key, level) in [("offline", g.offline), ("interrupt", g.interrupt)] {
        db.execute(
            "UPDATE alarm_grades SET level=? WHERE category=?",
            params![level, key],
        )?;
    }
    let mut insert = db.prepare("INSERT INTO alarm_grades VALUES('point',?,?,?)")?;
    for p in g.points {
        insert.execute(params![p.device, p.point, p.level])?;
    }
    Ok(())
}

// The operator is a local, self-entered label. It never grants any authority.
fn action(db: &Connection, arg: &Value) -> Result<Value> {
    use rusqlite::OptionalExtension;
    let event = arg["event"].as_i64().ok_or("event")?;
    let request = arg["request"].as_str().ok_or("request")?;
    let prior = arg["prior"].as_i64().ok_or("prior")?;
    let kind = arg["type"].as_str().ok_or("action")?;
    let actor = arg["actor"].as_str().ok_or("actor")?.trim();
    let text = arg["text"].as_str().ok_or("text")?.trim();
    if !(12..=80).contains(&request.len())
        || !request
            .bytes()
            .all(|x| x.is_ascii_alphanumeric() || x == b'-')
        || !matches!(kind, "ack" | "note" | "done")
        || actor.is_empty()
        || actor.chars().count() > 40
        || actor.chars().any(char::is_control)
        || text.chars().count() > 500
        || text
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
        || (kind != "ack" && text.is_empty())
    {
        return Err("invalid action".into());
    }
    if let Some((id,same))=db.query_row(
        "SELECT id,event=? AND type=? AND actor=? AND body=? FROM alarm_actions WHERE request=?",
        params![event,kind,actor,text,request],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,bool>(1)?))).optional()? {
        if !same{return Err("mismatched replay".into())}
        return Ok(json!({"id":id}));
    }
    let (last,state):(i64,String)=db.query_row(
        "SELECT coalesce(a.id,0),coalesce(a.type,'new') FROM alarm_events e LEFT JOIN alarm_actions a
         ON a.id=(SELECT max(id) FROM alarm_actions WHERE event=e.id) WHERE e.id=?",
        [event],|r|Ok((r.get(0)?,r.get(1)?)))?;
    if last != prior || state == "done" || (kind == "ack") != (state == "new") {
        return Err("alarm state changed".into());
    }
    db.execute(
        "INSERT INTO alarm_actions(event,request,type,actor,body) VALUES(?,?,?,?,?)",
        params![event, request, kind, actor, text],
    )?;
    Ok(json!({"id":db.last_insert_rowid()}))
}

#[cfg(test)]
#[path = "energy_alarm_tests.rs"]
mod tests;
