use super::{json, Connection, Result, Value};
#[test]
fn alarm_lifecycle() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    db.execute_batch(include_str!("../../../../scripts/energy-lab/collector.sql"))?;
    db.execute_batch(include_str!("../../../../scripts/energy-lab/mapped.sql"))?;
    db.execute_batch(include_str!("../../../../scripts/energy-lab/alarms.sql"))?;
    db.execute_batch("PRAGMA trusted_schema=OFF;PRAGMA foreign_keys=ON;UPDATE control SET desired=1,heartbeat=unixepoch(),status='live'")?;
    db.execute(
        "insert into feed_plans(config) values(?)",
        [json!([{"id":"feed","points":[{"id":"q","mode":"rate","unit":"kW"}]}]).to_string()],
    )?;
    let add = |db: &Connection, id: i64| {
        db.execute("INSERT INTO alarm_events(token,kind,device,point,started,detail,label) VALUES(?1,'high','feed','q',100+?1,'{}','Line P01')",[id])
    };
    add(&db, 1)?;
    db.execute_batch("update alarm_events set ended=112,reason='normal'")?;
    db.execute_batch(super::SCHEMA)?;
    db.execute_batch(super::SCHEMA)?;
    let rpc = |db: &mut Connection, op: &str, arg: Value| super::handle(db, op, &arg);
    let settings = rpc(&mut db, "alarm_settings", Value::Null)?;
    assert_eq!(settings["grades"]["offline"], 2);
    let mut save = json!({"plan":1,"revision":0,"settings":settings["settings"],"grades":{"offline":2,"interrupt":3,"points":[{"device":"feed","point":"q","level":3}]}});
    for (k, v) in [("device", json!("alien")), ("level", json!(4))] {
        let mut bad = save.clone();
        bad["grades"]["points"][0][k] = v;
        assert!(rpc(&mut db, "alarm_save", bad).is_err());
    }
    assert_eq!(rpc(&mut db, "alarm_save", save.clone())?["revision"], 1);
    add(&db, 2)?;
    save["grades"]["points"][0]["level"] = json!(2);
    save["revision"] = json!(1);
    assert_eq!(rpc(&mut db, "alarm_save", save.clone())?["revision"], 2);
    add(&db, 3)?;
    let ack = json!({"event":2,"request":"sim-confirm-10001","type":"ack","actor":"Unit A","text":"","prior":0});
    let mut note = json!({"event":2,"request":"sim-note-10000002","type":"note","actor":"Unit B","text":"check","prior":0});
    assert!(rpc(&mut db, "alarm_action", note.clone()).is_err());
    let first = rpc(&mut db, "alarm_action", ack.clone())?;
    assert_eq!(rpc(&mut db, "alarm_action", ack.clone())?, first);
    let mut twin = ack;
    twin["request"] = json!("sim-confirm-10002");
    assert!(rpc(&mut db, "alarm_action", twin).is_err());
    note["prior"] = first["id"].clone();
    let second = rpc(&mut db, "alarm_action", note.clone())?;
    note["text"] = json!("changed");
    assert!(rpc(&mut db, "alarm_action", note.clone()).is_err());
    note["request"] = json!("sim-complete-10000");
    note["type"] = json!("done");
    assert!(rpc(&mut db, "alarm_action", note.clone()).is_err());
    note["prior"] = second["id"].clone();
    rpc(&mut db, "alarm_action", note)?;
    let page = rpc(
        &mut db,
        "alarm_query",
        json!({"history":true,"open":true,"snapshot":true}),
    )?;
    assert_eq!(page["active"], 2);
    assert_eq!(page["events"][0]["level"], 2);
    assert_eq!(page["events"][1]["level"], 3);
    assert_eq!(page["events"][2]["level"], 0);
    assert_eq!(page["events"][1]["actions"].as_array().unwrap().len(), 3);
    assert_eq!(page["events"][1]["ended"], Value::Null);
    db.execute_batch("update alarm_events set ended=130,reason='normal' where id=2")?;
    let filtered = rpc(
        &mut db,
        "alarm_query",
        json!({"history":true,"open":true,"snapshot":true,"level":3,"stage":"done","search":"p01"}),
    )?;
    assert_eq!(filtered["total"], 1);
    assert_eq!(filtered["events"][0]["id"], 2);
    assert_eq!(filtered["events"][0]["actions"][1]["text"], "check");
    for id in 4..35 {
        add(&db, id)?;
    }
    let full = rpc(
        &mut db,
        "alarm_query",
        json!({"history":true,"open":true,"snapshot":true}),
    )?;
    assert_eq!(full["events"].as_array().unwrap().len(), 34);
    Ok(())
}

#[test]
fn notification_settings_are_versioned_and_scoped() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    db.execute_batch(include_str!("../../../../scripts/energy-lab/collector.sql"))?;
    db.execute_batch(include_str!("../../../../scripts/energy-lab/mapped.sql"))?;
    db.execute_batch(super::SCHEMA)?;
    db.execute("insert into feed_plans(config) values('[]')", [])?;
    let read = |db: &mut Connection| super::handle(db, "alarm_settings", &Value::Null);
    let orig = read(&mut db)?;
    assert_eq!(orig["notices"][2]["popup"], false);
    let mut save =
        json!({"plan":1,"revision":0,"settings":orig["settings"],"notices":orig["notices"]});
    save["notices"][2] = json!({"popup":true,"sound":true,"seconds":5});
    for x in [json!(1), json!(-1), json!(86401), json!(10.8)] {
        let mut bad = save.clone();
        bad["notices"][1]["seconds"] = x;
        assert!(super::handle(&mut db, "alarm_save", &bad).is_err());
    }
    assert_eq!(read(&mut db)?, orig);
    assert_eq!(super::handle(&mut db, "alarm_save", &save)?["revision"], 1);
    assert!(super::handle(&mut db, "alarm_save", &save).is_err());
    let after = read(&mut db)?;
    assert_eq!(after["notices"], save["notices"]);
    assert_eq!(after["settings"], orig["settings"]);
    assert_eq!(after["grades"], orig["grades"]);
    Ok(())
}

#[test]
fn wechat_scope_binding_and_revision() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    db.execute_batch(include_str!("../../../../scripts/energy-lab/collector.sql"))?;
    db.execute_batch(include_str!("../../../../scripts/energy-lab/mapped.sql"))?;
    db.execute_batch(super::SCHEMA)?;
    db.execute_batch("PRAGMA trusted_schema=OFF;PRAGMA foreign_keys=ON;UPDATE control SET desired=1,status='live';
        INSERT INTO feed_plans(config) VALUES('[{\"id\":\"d\",\"points\":[{\"id\":\"p\"}]}]');")?;
    let initial = super::handle(&mut db, "alarm_settings", &Value::Null)?;
    assert_eq!(initial["wechat"]["enabled"], false);
    let mut arg = json!({"revision":0,"plan":1,"settings":initial["settings"],
                        "wechat":{"enabled":true,"routes":[[],["shift","ops"],[]]}});
    for bad in [
        json!([[], [], []]),
        json!([["unknown"], [], []]),
        json!([["ops", "ops"], [], []]),
        json!([["ops"]]),
    ] {
        let mut copy = arg.clone();
        copy["wechat"]["routes"] = bad;
        assert!(super::handle(&mut db, "alarm_save", &copy).is_err());
    }
    assert_eq!(
        super::handle(&mut db, "alarm_save", &arg)?["wechat"]["epoch"],
        1
    );
    assert_eq!(super::delivery(&db)?["enabled"], true);
    let phone = json!({"recipient":"shift","epoch":1});
    assert!(super::wechat::recipient(&db, &phone).is_ok());
    assert!(super::wechat::recipient(&db, &json!({"recipient":"lead","epoch":1})).is_err());
    assert!(super::handle(&mut db, "alarm_save", &arg).is_err());
    arg["revision"] = json!(1);
    arg["wechat"]["routes"][1] = json!(["ops", "shift"]);
    assert_eq!(super::handle(&mut db, "alarm_save", &arg)?["revision"], 1);
    db.execute_batch("UPDATE wx_grant SET valid_until=0")?;
    assert!(super::wechat::recipient(&db, &phone).is_err());
    assert!(super::handle(&mut db, "alarm_save", &arg).is_err());
    arg["wechat"] = json!({"enabled":false,"routes":[[],[],[]]});
    assert_eq!(super::handle(&mut db, "alarm_save", &arg)?["revision"], 2);
    assert_eq!(super::delivery(&db)?["enabled"], false);
    Ok(())
}
