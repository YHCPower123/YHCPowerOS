-- Additive to a running local simulator. No backfill: old events retain unknown severity.
CREATE TABLE IF NOT EXISTS alarm_grades(
 category TEXT NOT NULL, device TEXT NOT NULL, point TEXT NOT NULL,
 level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 3),
 PRIMARY KEY(category,device,point)
);
INSERT OR IGNORE INTO alarm_grades VALUES('offline','','',2),('interrupt','','',3);

CREATE TABLE IF NOT EXISTS alarm_event_grades(
 event INTEGER PRIMARY KEY REFERENCES alarm_events(id),
 level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 3)
);
-- The original worker and the editor share a single SQLite write transaction
-- boundary. A rule edit cannot sneak between the event and its frozen grade.
CREATE TRIGGER IF NOT EXISTS alarm_grade_at_creation AFTER INSERT ON alarm_events
BEGIN
 INSERT INTO alarm_event_grades(event,level) VALUES(NEW.id,
    coalesce((SELECT level FROM alarm_grades
       WHERE category=CASE WHEN NEW.point='' THEN NEW.kind ELSE 'point' END
         AND device=CASE WHEN NEW.point='' THEN '' ELSE NEW.device END AND point=NEW.point),1));
END;

CREATE TABLE IF NOT EXISTS alarm_actions(
 id INTEGER PRIMARY KEY AUTOINCREMENT, event INTEGER NOT NULL REFERENCES alarm_events(id),
 request TEXT NOT NULL UNIQUE, type TEXT NOT NULL CHECK(type IN ('ack','note','done')),
 actor TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS actions_by_event ON alarm_actions(event,id);
CREATE UNIQUE INDEX IF NOT EXISTS one_alarm_decision ON alarm_actions(event,type) WHERE type IN ('ack','done');
