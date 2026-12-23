BEGIN;
CREATE TABLE project_attachment (
    project_id TEXT NOT NULL REFERENCES project(project_id),
    sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 255),
    bytes INTEGER NOT NULL CHECK(bytes > 0),
    PRIMARY KEY(project_id,sha256,name)
);
CREATE TABLE project_cloud_owner (
    project_id TEXT PRIMARY KEY REFERENCES project(project_id),
    owner_user_id TEXT NOT NULL CHECK(length(owner_user_id)=36),
    package_sha256 TEXT NOT NULL CHECK(length(package_sha256)=64)
);
INSERT INTO schema_migration(version) VALUES('000046_project_attachment');
COMMIT;
