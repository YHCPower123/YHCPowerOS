use rusqlite::{Connection, OpenFlags, TransactionBehavior, params_from_iter};
use serde_json::Value;
use std::path::Path;

pub(crate) const IDS: [&str; 4] = [
    "50c36a00-5b7e-4185-a619-afab7afe5a9d",
    "df6616d4-18bc-465f-b9a5-d22d6e7ee31b",
    "694b52ef-0553-472e-adef-ddda78edb71d",
    "bba4f82d-a82e-42f0-979d-f60f3e6a9f47",
];

/// The same file in the package of a website (`client_programs.py`).
pub(crate) const SITE_SHA256: &str = "ef4aa2d17767afee7e6aff2cab52a1de01b4015322066068f1e43faa58e5745f";

#[derive(Default)]
pub(crate) struct Access {
    ids: Vec<&'static str>,
}

impl Access {
    pub(crate) fn includes(&self, id: &str) -> bool {
        self.ids.contains(&id)
    }

    pub(crate) fn enabled(&self) -> bool {
        !self.ids.is_empty()
    }

    pub(crate) fn permits(&self, command: &str, body: &Value) -> bool {
        let id = if command == "execute_project_coupling_input" {
            body["payload"]["projectId"].as_str()
        } else {
            body["projectId"].as_str()
        };
        let Some(id) = id.filter(|id| self.includes(id)) else {
            return false;
        };
        match command {
            "read_project_meter_scope" => body["workspaceId"] == id,
            "open_project_coupling"
            | "open_working_draft"
            | "read_project_library_sources"
            | "begin_project_coupling_run"
            | "save_project_coupling"
            | "execute_project_coupling_input"
            | "list_project_meter_scopes"
            | "list_project_proposals"
            | "read_project_proposal"
            | "adopt_project_proposal"
            | "edit_from_project_proposal"
            | "read_project_proposal_settings"
            | "save_project_proposal_settings" => true,
            _ => false,
        }
    }

    #[cfg(test)]
    pub(crate) fn for_test(ids: impl IntoIterator<Item = &'static str>) -> Self {
        Self {
            ids: ids.into_iter().collect(),
        }
    }
}

// The seed contains only project-owned rows and the exact immutable blocks
// they reference. A single transaction preserves both archive and proposal FKs.
pub(crate) fn install(root: &Path, db: &mut Connection, sha: &str) -> Result<Access, String> {
    let path = root.join("bundled-projects.sqlite3");
    let metadata = std::fs::symlink_metadata(&path).map_err(|_| "BUNDLED_PROJECTS_MISSING")?;
    if !metadata.is_file() || metadata.len() > 32 * 1024 * 1024 {
        return Err("BUNDLED_PROJECTS_INVALID_FILE".into());
    }
    let data = std::fs::read(&path).map_err(|_| "BUNDLED_PROJECTS_MISSING")?;
    if crate::portable::digest(&data) != sha {
        return Err("BUNDLED_PROJECTS_HASH_MISMATCH".into());
    }
    let source = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| error.to_string())?;
    let mut ids = source
        .prepare("SELECT project_id FROM project ORDER BY project_id")
        .map_err(|error| error.to_string())?
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    ids.sort();
    let mut expected = IDS;
    expected.sort();
    if ids != expected {
        return Err("BUNDLED_PROJECTS_SCOPE_INVALID".into());
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let mut missing = Vec::new();
    for id in IDS {
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM project WHERE project_id=?1)",
                [id],
                |r| r.get(0),
            )
            .map_err(|error| error.to_string())?;
        if !exists {
            missing.push(id);
        }
    }
    if !missing.is_empty() {
        copy_rows(
            &source,
            &tx,
            "project_payload_block",
            "block_id,encoding,decoded_bytes,payload,payload_sha256",
            None,
            true,
        )?;
        for id in missing {
            for (table, columns, condition) in [
                (
                    "project",
                    "project_id,project_kind,created_at,load_initialization_operation_id",
                    "project_id=?1",
                ),
                (
                    "project_working_draft",
                    "project_id,revision,draft_json,saved_at",
                    "project_id=?1",
                ),
                (
                    "project_version",
                    "project_version_id,project_id,parent_project_version_id,name,saved_at",
                    "project_id=?1",
                ),
                (
                    "project_coupling_archive",
                    "project_version_id,schema_version,payload_json,payload_sha256,created_at",
                    "project_version_id IN (SELECT project_version_id FROM project_version WHERE project_id=?1)",
                ),
                (
                    "project_proposal",
                    "proposal_id,project_id,number,project_version_id,draft_revision,archive_sha256,adopted_at,basis,display_json,settings_json",
                    "project_id=?1",
                ),
            ] {
                copy_rows(&source, &tx, table, columns, Some((condition, id)), false)?;
            }
        }
    }
    tx.commit().map_err(|error| error.to_string())?;
    Ok(Access { ids: IDS.to_vec() })
}

fn copy_rows(
    source: &Connection,
    target: &Connection,
    table: &str,
    columns: &str,
    filter: Option<(&str, &str)>,
    immutable_blocks: bool,
) -> Result<(), String> {
    let qualification = filter.map_or(String::new(), |(clause, _)| format!(" WHERE {clause}"));
    let mut select = source
        .prepare(&format!("SELECT {columns} FROM {table}{qualification}"))
        .map_err(|error| error.to_string())?;
    let count = select.column_count();
    let mut rows = select
        .query(params_from_iter(filter.map(|(_, value)| value)))
        .map_err(|error| error.to_string())?;
    let placeholders = vec!["?"; count].join(",");
    let conflict = if immutable_blocks { " OR IGNORE" } else { "" };
    let mut insert = target
        .prepare(&format!(
            "INSERT{conflict} INTO {table} ({columns}) VALUES ({placeholders})"
        ))
        .map_err(|error| error.to_string())?;
    while let Some(row) = rows.next().map_err(|error| error.to_string())? {
        let values = (0..count)
            .map(|i| row.get::<_, rusqlite::types::Value>(i))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let inserted = insert
            .execute(params_from_iter(values.iter()))
            .map_err(|error| error.to_string())?;
        if immutable_blocks && inserted == 0 {
            let matches: bool = target.query_row(
                "SELECT EXISTS (SELECT 1 FROM project_payload_block WHERE block_id=?1 AND encoding=?2 AND decoded_bytes=?3 AND payload=?4 AND payload_sha256=?5)",
                params_from_iter(values.iter()), |row| row.get(0),
            ).map_err(|error| error.to_string())?;
            if !matches {
                return Err("BUNDLED_PROJECT_BLOCK_CONFLICT".into());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires the qualified four-project portable seed"]
    fn four_samples_import_idempotently_and_retain_full_workspace_and_archive() {
        let root = std::path::PathBuf::from(std::env::var_os("YHC_FULL_SAMPLE_SEED").unwrap());
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("desktop-local.sqlite3");
        let mut db = crate::working_draft::open_database(&path).unwrap();
        crate::portable_catalog::install(&root, &path, &mut db).unwrap();
        crate::portable_catalog::load_additions(&root)
            .unwrap()
            .unwrap()
            .install(&mut db)
            .unwrap();
        let sha =
            crate::portable::digest(&std::fs::read(root.join("bundled-projects.sqlite3")).unwrap());
        let samples = install(&root, &mut db, &sha).unwrap();
        let changed = db.total_changes();
        install(&root, &mut db, &sha).unwrap();
        assert_eq!(changed, db.total_changes());
        for id in IDS {
            assert!(samples.includes(id));
            let opened = crate::project_coupling::open_project(&db, id).unwrap();
            let input = &opened["draft"]["content"]["couplingWorkspace"]["input"];
            assert_eq!(input["load"]["timestamps"].as_array().unwrap().len(), 8760);
            let mut count = 0;
            for record in opened["archive"]["calculation"]["records"]
                .as_object()
                .unwrap()
                .values()
            {
                let mut request = record["request"].clone();
                assert_eq!(
                    crate::simulation_presets::verify_bound_project_releases(&db, &request),
                    Ok("CN".into()),
                    "{id}: {}",
                    request["operation"]
                );
                crate::formal_runtime::bind_execution_sources(&db, &mut request)
                    .unwrap_or_else(|error| panic!("{id} {} {error}", request["operation"]));
                count += 1;
            }
            assert!(count >= 2);
        }
    }
}
