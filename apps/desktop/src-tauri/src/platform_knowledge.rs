//! Read-only desktop projection. This cache is independent of project SQLite.
use crate::{loopback_access::Profile, loopback_credential_store::CredentialVault};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub(crate) const LIMIT: usize = 8 * 1024 * 1024;
const INVALID: &str = "KNOWLEDGE_SNAPSHOT_INVALID";
const STORAGE: &str = "KNOWLEDGE_CACHE_UNAVAILABLE";
const AUTH_REQUIRED: &str = "KNOWLEDGE_AUTHORIZATION_REQUIRED";
const AUTH_INVALID: &str = "KNOWLEDGE_AUTHORIZATION_INVALID";
const AUTH_EXPIRED: &str = "KNOWLEDGE_AUTHORIZATION_EXPIRED";
const AUTH_STORAGE: &str = "KNOWLEDGE_AUTHORIZATION_STORAGE_FAILED";
const DENIED_MARKER:&[u8]=b"{\"denied\":true}";

// A successful knowledge download binds its content to the existing verified
// session's identity and deadline. This OS-user record cannot sign in online.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct OfflineAccess {
    receipt: Value,
    snapshot_sha256: String,
    last_seen: u64,
}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct BasicProjection {snapshot_sha256:String,projection_sha256:String}
fn projection_target(profile:Profile)->String{format!("{}:BasicProjectionV1",access_target(profile))}
fn denied_target(profile:Profile)->String{format!("{}:DeniedV1",access_target(profile))}

fn access_target(profile: Profile) -> String {
    format!("{}:KnowledgeRead", crate::loopback_credential_store::target(profile))
}

fn check_receipt(receipt: &Value, profile: Profile, now: u64) -> Result<u64, String> {
    crate::catalog_update::validate_read_receipt(receipt, profile, "CN", "GEO_GRID", now)
        .map_err(|error| if error.ends_with("_EXPIRED") { AUTH_EXPIRED } else { AUTH_INVALID })?;
    receipt["expiresAtEpochSeconds"].as_u64().ok_or_else(|| AUTH_INVALID.into())
}
pub(crate) fn basic_bundle_access_until(vault:&dyn CredentialVault,profile:Profile,now:u64,projection:&str)->Result<Option<u64>,String>{
    let mut access=match read_access(vault,profile,now){Ok(value)=>value,Err(error)if error==AUTH_REQUIRED=>return Ok(None),Err(error)=>return Err(error)};
    let Some(bytes)=vault.read(&projection_target(profile)).map_err(|_|AUTH_STORAGE)? else{return Ok(None)};
    let binding:BasicProjection=serde_json::from_slice(&bytes).map_err(|_|AUTH_INVALID)?;
    if binding.snapshot_sha256!=access.snapshot_sha256||binding.projection_sha256!=projection{return Ok(None);}
    access.last_seen=now;write_access(vault,profile,&access)?;
    Ok(access.receipt["expiresAtEpochSeconds"].as_u64())
}

fn read_access(vault: &dyn CredentialVault, profile: Profile, now: u64) -> Result<OfflineAccess, String> {
    if let Some(value)=vault.read(&denied_target(profile)).map_err(|_|AUTH_STORAGE)?{return Err(if value==DENIED_MARKER{"KNOWLEDGE_AUTHORIZATION_DENIED"}else{AUTH_INVALID}.into());}
    let bytes = vault.read(&access_target(profile)).map_err(|_| AUTH_STORAGE)?.ok_or(AUTH_REQUIRED)?;
    if bytes==DENIED_MARKER{return Err("KNOWLEDGE_AUTHORIZATION_DENIED".into());}
    let access: OfflineAccess = serde_json::from_slice(&bytes).map_err(|_| AUTH_INVALID)?;
    check_receipt(&access.receipt, profile, now)?;
    if now < access.last_seen {
        return Err(AUTH_INVALID.into());
    }
    Ok(access)
}

fn write_access(vault: &dyn CredentialVault, profile: Profile, access: &OfflineAccess) -> Result<(), String> {
    let bytes = serde_json::to_vec(access).map_err(|_| AUTH_INVALID)?;
    vault.write(&access_target(profile), &bytes).map_err(|_| AUTH_STORAGE.into())
}

fn snapshot_digest(snapshot: &Value) -> Result<String, String> {
    let bytes = serde_json::to_vec(snapshot).map_err(|_| INVALID)?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

pub(crate) fn access_until(vault: &dyn CredentialVault, profile: Profile, now: u64) -> Option<u64> {
    read_access(vault, profile, now).ok()?.receipt["expiresAtEpochSeconds"].as_u64()
}

pub(crate) fn revoke_access(vault: &dyn CredentialVault, profile: Profile) -> Result<(), String> {
    // Explicit server rejection survives restart/logout. A successful new knowledge
    // authorization replaces it through install_access; a GEO_GRID receipt cannot.
    let main=vault.delete(&access_target(profile));let projection=vault.delete(&projection_target(profile));
    main.and(projection).map_err(|_| AUTH_STORAGE.into())
}
pub(crate) fn deny_access(vault:&dyn CredentialVault,profile:Profile)->Result<(),String>{
 let denied=vault.write(&denied_target(profile),DENIED_MARKER);let revoked=revoke_access(vault,profile);denied.map_err(|_|AUTH_STORAGE.to_string()).and(revoked)
}

pub(crate) fn revoke_if_incompatible(
    vault: &dyn CredentialVault, profile: Profile, current: &Value, now: u64,
) -> Result<(), String> {
    if let Ok(previous) = read_access(vault, profile, now) {
        if previous.receipt["subjectId"] != current["subjectId"]
            || previous.receipt["expiresAtEpochSeconds"].as_u64() > current["expiresAtEpochSeconds"].as_u64()
        {
            revoke_access(vault, profile)?;
        }
    }
    Ok(())
}

pub(crate) fn install_access(
    vault: &dyn CredentialVault, profile: Profile, receipt: Value, snapshot: &Value, now: u64,
) -> Result<u64, String> {
    let expiry = check_receipt(&receipt, profile, now)?;
    let access = OfflineAccess { receipt, snapshot_sha256: snapshot_digest(snapshot)?, last_seen: now };
    // AI-only publications are valid online but cannot be matched to the
    // immutable desktop bundle. Bundle eligibility is not an online gate.
    let binding=crate::knowledge_bundle_contract::projection_fingerprint(snapshot).ok()
        .map(|projection_sha256|BasicProjection{snapshot_sha256:access.snapshot_sha256.clone(),projection_sha256});
    write_access(vault, profile, &access)?;
    if let Some(binding)=binding {vault.write(&projection_target(profile),&serde_json::to_vec(&binding).map_err(|_|AUTH_INVALID)?).map_err(|_|AUTH_STORAGE)?;}
    else {vault.delete(&projection_target(profile)).map_err(|_|AUTH_STORAGE)?;}
    vault.delete(&denied_target(profile)).map_err(|_|AUTH_STORAGE)?;
    Ok(expiry)
}

pub(crate) fn read_authorized(
    path: &Path, vault: &dyn CredentialVault, profile: Profile, now: u64,
) -> Result<Value, String> {
    let mut access = read_access(vault, profile, now)?;
    let mut snapshot = read(path, profile.origin)?.ok_or(AUTH_REQUIRED)?;
    if snapshot_digest(&snapshot)? != access.snapshot_sha256 {
        return Err(AUTH_INVALID.into());
    }
    if now != access.last_seen {
        access.last_seen = now;
        write_access(vault, profile, &access)?;
    }
    snapshot["accessUntil"] = access.receipt["expiresAtEpochSeconds"].clone();
    Ok(snapshot)
}

fn cache_path(project_database: &Path) -> PathBuf {
    project_database.with_extension("platform-knowledge.sqlite3")
}

fn revision(snapshot: &Value) -> Result<i64, String> {
    if snapshot["schemaVersion"] != 1
        || !["categories", "cards", "retrieval"].iter()
            .all(|key| snapshot[*key].as_array().is_some_and(|rows| rows.len() <= 1000))
    {
        return Err(INVALID.into());
    }
    snapshot["revision"].as_i64().filter(|revision| *revision > 0 && *revision < 9007199254740991)
        .ok_or_else(|| INVALID.into())
}

pub(crate) fn read(project_database: &Path, origin: &str) -> Result<Option<Value>, String> {
    let path = cache_path(project_database);
    if !path.is_file() {
        return Ok(None);
    }
    let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| STORAGE)?;
    let record: Option<(i64, String)> = db.query_row(
        "SELECT revision, snapshot FROM knowledge_snapshot WHERE origin=?1 AND length(snapshot)<=?2",
        params![origin, LIMIT as i64],
        |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional().map_err(|_| STORAGE)?;
    let Some((stored_revision, snapshot)) = record else { return Ok(None) };
    let snapshot: Value = serde_json::from_str(&snapshot).map_err(|_| INVALID)?;
    if revision(&snapshot)? != stored_revision {
        return Err(INVALID.into());
    }
    Ok(Some(snapshot))
}

/// The saved copy together with the tag that the server gave it.
pub(crate) fn read_tagged(project_database: &Path, origin: &str) -> Option<(Value, String)> {
    let db = Connection::open_with_flags(cache_path(project_database), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    let tag = db.query_row("SELECT tag FROM knowledge_snapshot_tag WHERE origin=?1", [origin], |row| row.get(0)).ok()?;
    Some((read(project_database, origin).ok()??, tag))
}

pub(crate) fn save(project_database: &Path, origin: &str, snapshot: &Value) -> Result<(), String> {
    save_tagged(project_database, origin, snapshot, None)
}

pub(crate) fn save_tagged(project_database: &Path, origin: &str, snapshot: &Value, tag: Option<&str>) -> Result<(), String> {
    let revision = revision(snapshot)?;
    let encoded = serde_json::to_string(snapshot).map_err(|_| INVALID)?;
    if encoded.len() > LIMIT {
        return Err(INVALID.into());
    }
    let mut db = Connection::open(cache_path(project_database)).map_err(|_| STORAGE)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|_| STORAGE)?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS knowledge_snapshot(
        origin TEXT PRIMARY KEY, revision INTEGER NOT NULL, snapshot TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS knowledge_snapshot_tag(origin TEXT PRIMARY KEY, tag TEXT NOT NULL) STRICT;").map_err(|_| STORAGE)?;
    let changes = tx.execute(
        "INSERT INTO knowledge_snapshot(origin,revision,snapshot) VALUES(?1,?2,?3)
         ON CONFLICT(origin) DO UPDATE SET revision=excluded.revision,snapshot=excluded.snapshot
         WHERE excluded.revision>knowledge_snapshot.revision
            OR (excluded.revision=knowledge_snapshot.revision AND excluded.snapshot=knowledge_snapshot.snapshot)",
        params![origin, revision, encoded],
    ).map_err(|_| STORAGE)?;
    if changes != 1 {
        return Err("KNOWLEDGE_SNAPSHOT_CHANGED".into());
    }
    match tag {
        Some(tag) => tx.execute("INSERT OR REPLACE INTO knowledge_snapshot_tag(origin,tag) VALUES(?1,?2)", [origin, tag]),
        None => tx.execute("DELETE FROM knowledge_snapshot_tag WHERE origin=?1", [origin]),
    }.map_err(|_| STORAGE)?;
    tx.commit().map_err(|_| STORAGE.into())
}

pub(crate) fn revoke(project_database: &Path, origin: &str) -> Result<(), String> {
    let path = cache_path(project_database);
    if path.is_file() {
        let db = Connection::open(path).map_err(|_| STORAGE)?;
        db.execute("DELETE FROM knowledge_snapshot WHERE origin=?1", [origin]).map_err(|_| STORAGE)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn knowledge_grant_binds_content_profile_clock_and_expiry() {
        let profile = Profile::named("local").unwrap();
        let vault = crate::loopback_credential_store::tests::MemoryVault::default();
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("project.sqlite3");
        let snapshot = json!({"schemaVersion":1,"revision":11,"categories":[],"cards":[],"retrieval":[]});
        let receipt = json!({"contractVersion":"1.0.0","environment":profile.environment,
            "origin":profile.origin,"clientId":profile.client,"credentialId":profile.credential,
            "operation":"READ","featureCode":"GEO_GRID","countryCode":"CN",
            "scope":{"scopeType":"GLOBAL","ownerOemId":null},"subjectId":"00000000-0000-4000-8000-000000000001",
            "issuedAtEpochSeconds":100,"expiresAtEpochSeconds":604900});
        save(&path, profile.origin, &snapshot).unwrap();
        assert_eq!(read_authorized(&path, &vault, profile, 101).unwrap_err(), AUTH_REQUIRED);
        install_access(&vault, profile, receipt.clone(), &snapshot, 101).unwrap();
        let mut ai_only=snapshot.clone();ai_only["revision"]=json!(12);ai_only["retrieval"]=json!([{"id":"AI-ONLY","version":1,"aliases":[],"excerpts":[]}]);
        save(&path,profile.origin,&ai_only).unwrap();
        install_access(&vault,profile,receipt.clone(),&ai_only,101).unwrap();
        assert_eq!(read_authorized(&path,&vault,profile,101).unwrap()["retrieval"][0]["id"],"AI-ONLY");
        assert!(basic_bundle_access_until(&vault,profile,101,&crate::knowledge_bundle_contract::projection_fingerprint(&snapshot).unwrap()).unwrap().is_none());
        revoke(&path,profile.origin).unwrap();save(&path,profile.origin,&snapshot).unwrap();
        install_access(&vault,profile,receipt.clone(),&snapshot,101).unwrap();
        assert_eq!(read_authorized(&path, &vault, profile, 102).unwrap()["revision"], 11);
        assert_eq!(read_authorized(&path, &vault, profile, 101).unwrap_err(), AUTH_INVALID);
        assert_eq!(read_authorized(&path, &vault, profile, 604900).unwrap_err(), AUTH_EXPIRED);
        assert!(access_until(&vault, Profile::named("staging").unwrap(), 102).is_none());
        let mut tampered = snapshot.clone();
        tampered["revision"] = json!(12);
        save(&path, profile.origin, &tampered).unwrap();
        assert_eq!(read_authorized(&path, &vault, profile, 103).unwrap_err(), AUTH_INVALID);

        let mut other = receipt;
        other["subjectId"] = json!("00000000-0000-4000-8000-000000000002");
        revoke_if_incompatible(&vault, profile, &other, 103).unwrap();
        assert_eq!(read_authorized(&path, &vault, profile, 103).unwrap_err(), AUTH_REQUIRED);
    }

    #[test]
    fn offline_snapshot_is_independent_bounded_and_cannot_roll_back() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("project.sqlite3");
        let origin = "http://127.0.0.1:18205";
        let snapshot = json!({"schemaVersion":1,"revision":7,"categories":[],"cards":[],"retrieval":[]});
        assert!(read(&project, origin).unwrap().is_none());
        save(&project, origin, &snapshot).unwrap();
        save(&project, origin, &snapshot).unwrap();
        assert!(!project.exists());
        assert_eq!(read(&project, origin).unwrap(), Some(snapshot.clone()));
        assert!(read(&project, "http://localhost:18302").unwrap().is_none());
        let mut stale = snapshot.clone();
        stale["revision"] = 6.into();
        assert!(save(&project, origin, &stale).is_err());
        assert_eq!(read(&project, origin).unwrap(), Some(snapshot));
        revoke(&project, origin).unwrap();
        assert!(read(&project, origin).unwrap().is_none());
    }
}
