//! WeChat alarm simulation. The native profile determines the only available site.
//! Client input selects recipients; it cannot set entitlements, identities or an endpoint.
use super::{json, Connection, Deserialize, HashSet, Result, Value};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Options {
    enabled: bool,
    routes: [Vec<String>; 3],
}

pub(super) fn current(db: &Connection, plan: i64, devices: &Value) -> Result<Value> {
    let points = devices
        .as_array()
        .ok_or("plan")?
        .iter()
        .filter_map(|d| d["points"].as_array())
        .map(Vec::len)
        .sum::<usize>();
    let (enabled,epoch,bound,eligible):(bool,i64,i64,bool) = db.query_row(
        "SELECT enabled,epoch,plan,tier IN ('9.9','980') AND valid_until>unixepoch() AND packs>0 AND ? BETWEEN 1 AND packs*100 FROM wx_scope CROSS JOIN wx_grant",
        [points as i64], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?;
    let mut q = db.prepare("SELECT id,name FROM wx_members WHERE subscribed=1 ORDER BY rowid")?;
    let people = q
        .query_map([], |r| {
            Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?}))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut routes: [Vec<String>; 3] = Default::default();
    let mut q=db.prepare("SELECT level,member FROM wx_routes JOIN wx_members ON id=member WHERE subscribed=1 ORDER BY wx_members.rowid")?;
    let mut rows = q.query([])?;
    while let Some(row) = rows.next()? {
        let idx = usize::from(row.get::<_, u8>(0)?);
        routes[idx - 1].push(row.get(1)?);
    }
    let stale = enabled && (bound != plan || !eligible);
    Ok(
        json!({"enabled":enabled && !stale,"epoch":epoch,"eligible":eligible && plan>0,
        "people":people,"points":points,"stale":stale,"routes":if stale{json!([[],[],[]])}else{json!(routes)}}),
    )
}

pub(super) fn apply(db: &Connection, current: &Value, plan: i64, arg: &Value) -> Result<bool> {
    let value: Options = serde_json::from_value(arg.clone())?;
    let mut assignments = Vec::new();
    for (i, ids) in value.routes.iter().enumerate() {
        let mut seen = HashSet::new();
        for id in ids {
            if !seen.insert(id)
                || !current["people"]
                    .as_array()
                    .ok_or("members")?
                    .iter()
                    .any(|p| p["id"] == *id)
            {
                return Err("unbound or duplicate recipient".into());
            }
            assignments.push((i + 1, id));
        }
    }
    if value.enabled == assignments.is_empty() || (value.enabled && current["eligible"] != true) {
        return Err("inactive scope or no recipients".into());
    }
    if current["stale"] != true
        && current["enabled"] == value.enabled
        && value.routes.iter().enumerate().all(|(i, ids)| {
            current["routes"][i].as_array().is_some_and(|old| {
                old.len() == ids.len() && ids.iter().all(|id| old.iter().any(|x| x == id))
            })
        })
    {
        return Ok(false);
    }
    // Revoke all previous simulator leases on scope or recipient changes. Do not replay history.
    db.execute(
        "UPDATE wx_scope SET epoch=epoch+1,enabled=?,plan=?,points=?",
        rusqlite::params![
            value.enabled,
            plan,
            current["points"].as_i64().ok_or("points")?
        ],
    )?;
    db.execute("DELETE FROM wx_routes", [])?;
    for (level, id) in assignments {
        db.execute(
            "INSERT INTO wx_routes VALUES(?,?)",
            rusqlite::params![level as i64, id],
        )?;
    }
    Ok(true)
}

pub(in super::super) fn recipient(db: &Connection, arg: &Value) -> Result<(String, i64)> {
    let member = arg["recipient"].as_str().ok_or("member")?;
    let epoch = arg["epoch"].as_i64().ok_or("revision")?;
    if !matches!(member, "shift" | "ops" | "lead")
        || !db.query_row(
            "SELECT exists(SELECT 1 FROM wx_active WHERE member=? AND epoch=?)",
            rusqlite::params![member, epoch],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Err("inactive recipient".into());
    }
    Ok((member.to_owned(), epoch))
}
