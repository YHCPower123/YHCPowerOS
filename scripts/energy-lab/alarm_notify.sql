-- Local opt-in delivery. Preserve the original event, assigned severity and response log.
CREATE TABLE IF NOT EXISTS alarm_notices(
 id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL,
 pulse INTEGER NOT NULL DEFAULT 0, fault TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO alarm_notices(id,body) VALUES(1,
 '[{"popup":false,"sound":false,"seconds":0},{"popup":false,"sound":false,"seconds":300},{"popup":false,"sound":false,"seconds":60}]');

-- A single durable cursor per incident and channel, not a row per repeat.
CREATE TABLE IF NOT EXISTS alarm_delivery(
 event INTEGER PRIMARY KEY REFERENCES alarm_events(id),
 popup_at INTEGER, sound_at INTEGER,
 popups INTEGER NOT NULL DEFAULT 0, sounds INTEGER NOT NULL DEFAULT 0
);
