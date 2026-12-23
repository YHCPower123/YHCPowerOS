-- Additive, scoped to the local simulation. Never part of the business database.
CREATE TABLE IF NOT EXISTS feed_plans(
 id INTEGER PRIMARY KEY AUTOINCREMENT, config TEXT NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS feed_packets(
 seq INTEGER PRIMARY KEY, plan INTEGER NOT NULL REFERENCES feed_plans(id), device TEXT NOT NULL,
 at INTEGER NOT NULL, written INTEGER NOT NULL DEFAULT (unixepoch()), code TEXT NOT NULL,
 body TEXT NOT NULL, UNIQUE(plan,device,at)
);
CREATE TABLE IF NOT EXISTS feed_health(
 id INTEGER PRIMARY KEY CHECK(id=1), error TEXT NOT NULL DEFAULT '', trimmed INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO feed_health(id) VALUES(1);
CREATE INDEX IF NOT EXISTS feed_source_time ON feed_packets(device,at);

-- Only unacknowledged frames need a companion payload. It is retired with
-- the queue row after the desktop has committed the immutable archive.
CREATE TABLE IF NOT EXISTS park_frames(
 seq INTEGER PRIMARY KEY REFERENCES readings(seq) ON DELETE CASCADE,
 plan INTEGER NOT NULL REFERENCES feed_plans(id), body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS park_plan_id ON park_frames(plan);

-- Per-point observation windows; a configuration revision is immutable.
CREATE TABLE IF NOT EXISTS point_bins(
 id INTEGER PRIMARY KEY, plan INTEGER NOT NULL REFERENCES feed_plans(id),
 device TEXT NOT NULL, point TEXT NOT NULL, slot INTEGER NOT NULL,
 step INTEGER NOT NULL, width INTEGER NOT NULL, at INTEGER NOT NULL,
 value REAL, lo REAL, hi REAL, n INTEGER NOT NULL, covered INTEGER NOT NULL,
 area REAL NOT NULL, gaps INTEGER NOT NULL, session INTEGER NOT NULL, code TEXT NOT NULL,
 UNIQUE(plan,point,slot)
);
CREATE INDEX IF NOT EXISTS point_bins_age ON point_bins(slot,id);
