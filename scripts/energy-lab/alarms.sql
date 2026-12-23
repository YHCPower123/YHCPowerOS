-- Local simulation scope only. Cursor and open/closed transitions commit together.
CREATE TABLE IF NOT EXISTS alarm_settings(
 id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL DEFAULT 0,
 effective INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL
);
INSERT OR IGNORE INTO alarm_settings(id,body)
VALUES(1,'{"offline":3,"interrupt":30,"points":[]}');
CREATE TABLE IF NOT EXISTS alarm_state(
 id INTEGER PRIMARY KEY CHECK(id=1), stamp INTEGER NOT NULL, cursor INTEGER NOT NULL, body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alarm_events(
 id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL, kind TEXT NOT NULL,
 device TEXT NOT NULL, point TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER,
 reason TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL, label TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS alarm_open ON alarm_events(token) WHERE ended IS NULL;
CREATE INDEX IF NOT EXISTS alarm_history ON alarm_events(started DESC,id DESC);
