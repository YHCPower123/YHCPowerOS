-- This schema exists only in the isolated desktop simulator. It never grants a real entitlement.
CREATE TABLE IF NOT EXISTS wx_grant(
 id INTEGER PRIMARY KEY CHECK(id=1),tier TEXT NOT NULL,packs INTEGER NOT NULL,valid_until INTEGER NOT NULL
);
INSERT OR IGNORE INTO wx_grant VALUES(1,'9.9',1,4102444800);
CREATE TABLE IF NOT EXISTS wx_members(
 id TEXT PRIMARY KEY,name TEXT NOT NULL,subscribed INTEGER NOT NULL CHECK(subscribed in (0,1))
);
INSERT OR IGNORE INTO wx_members VALUES('shift','值班员',1),('ops','运维员',1),('lead','负责人',1);
CREATE TABLE IF NOT EXISTS wx_scope(
 id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL DEFAULT 0,
 epoch INTEGER NOT NULL DEFAULT 0,plan INTEGER NOT NULL DEFAULT 0,points INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO wx_scope(id) VALUES(1);
CREATE TABLE IF NOT EXISTS wx_routes(
 level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 3),
 member TEXT NOT NULL REFERENCES wx_members(id),PRIMARY KEY(level,member)
);
CREATE VIEW IF NOT EXISTS wx_active AS
 SELECT s.epoch,s.plan,r.level,m.id AS member,m.name
 FROM wx_scope s CROSS JOIN wx_grant g CROSS JOIN wx_routes r JOIN wx_members m ON m.id=r.member
 WHERE s.enabled=1 AND s.points>0 AND g.tier IN ('9.9','980') AND g.valid_until>unixepoch()
 AND g.packs>0 AND s.points<=100*g.packs AND m.subscribed=1
 AND s.plan=(SELECT max(id) FROM feed_plans);

-- Route once at grade freeze. Delivery never performs I/O in the sampling transaction.
CREATE TABLE IF NOT EXISTS wx_outbox(
 id INTEGER PRIMARY KEY AUTOINCREMENT,event INTEGER NOT NULL REFERENCES alarm_events(id),
 level INTEGER NOT NULL,member TEXT NOT NULL,epoch INTEGER NOT NULL,
 sent INTEGER,card TEXT, UNIQUE(event,member)
);
CREATE INDEX IF NOT EXISTS wx_pending ON wx_outbox(epoch,id) WHERE sent IS NULL;
CREATE INDEX IF NOT EXISTS wx_read ON wx_outbox(epoch,member,id DESC);
CREATE TRIGGER IF NOT EXISTS wx_route_new AFTER INSERT ON alarm_event_grades
WHEN EXISTS (SELECT 1 FROM wx_scope WHERE enabled=1)
BEGIN
 INSERT OR IGNORE INTO wx_outbox(event,level,member,epoch)
 SELECT NEW.event,NEW.level,member,epoch FROM wx_active
 WHERE level=NEW.level AND EXISTS(SELECT 1 FROM control WHERE desired=1);
END;
CREATE VIEW IF NOT EXISTS wx_visible AS
 SELECT o.id,o.event,o.member,o.epoch,o.level,o.sent,o.card,v.name,e.kind,e.label,e.started,e.ended,e.detail,
        a.actor,a.at AS confirmed
 FROM wx_outbox o JOIN wx_active v ON v.member=o.member AND v.level=o.level AND v.epoch=o.epoch
 JOIN alarm_events e ON e.id=o.event LEFT JOIN alarm_actions a ON a.event=e.id AND a.type='ack';
