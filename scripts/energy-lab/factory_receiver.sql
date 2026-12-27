-- Separate local simulation receiver, never a live project or a source of controls.
CREATE TABLE IF NOT EXISTS plant_control(
 id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'off', pulse INTEGER NOT NULL DEFAULT 0,
 healthy INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL DEFAULT 0,
 receiver TEXT NOT NULL DEFAULT '', generation INTEGER NOT NULL DEFAULT 0);
INSERT OR IGNORE INTO plant_control(id) VALUES(1);
CREATE TABLE IF NOT EXISTS plant_catalog(
 site TEXT PRIMARY KEY, plan INTEGER UNIQUE NOT NULL REFERENCES feed_plans(id),
 park TEXT NOT NULL, factory TEXT NOT NULL, labels TEXT NOT NULL, state TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS plant_frames(
 plan INTEGER NOT NULL REFERENCES feed_plans(id), seq INTEGER NOT NULL,
 slot INTEGER NOT NULL, published INTEGER NOT NULL, received INTEGER NOT NULL,
 packet TEXT NOT NULL, PRIMARY KEY(plan,seq), UNIQUE(plan,slot));

CREATE TABLE IF NOT EXISTS plant_policy(
 site TEXT PRIMARY KEY REFERENCES plant_catalog(site), widths TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS plant_stream(
 site TEXT NOT NULL REFERENCES plant_catalog(site),plan INTEGER PRIMARY KEY REFERENCES feed_plans(id),
 widths TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS plant_stream_revision ON plant_stream(site,plan);
-- The times during which the user stopped one project. An open one has no end.
-- Readings inside are neither shown nor saved, also not by a later repair.
CREATE TABLE IF NOT EXISTS plant_halt(
 site TEXT NOT NULL REFERENCES plant_catalog(site), since INTEGER NOT NULL,
 until INTEGER, PRIMARY KEY(site,since));
CREATE UNIQUE INDEX IF NOT EXISTS plant_halt_open ON plant_halt(site) WHERE until IS NULL;
-- The last seconds before a stop, so that the pages can still show them.
CREATE TABLE IF NOT EXISTS plant_last(
 site TEXT PRIMARY KEY REFERENCES plant_catalog(site), at INTEGER NOT NULL, packet TEXT NOT NULL);
