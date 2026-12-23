//! Account-private company profiles for Desktop proposal output.
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Arc;
use tauri::Manager;

use crate::product_account::{self, AccountAccess};

const CONFLICT: &str = "PERSONAL_COMPANY_REVISION_CONFLICT";
const INVALID: &str = "PERSONAL_COMPANY_INVALID";
const MAX_REVISION: i64 = 9_007_199_254_740_991;

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CompanyDraft {
    name: String,
    introduction: String,
    address: String,
    website: String,
    phone: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    logo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    qr_code: Option<String>,
    cases: Vec<CompanyCase>,
    contacts: Vec<Contact>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct CompanyCase {
    name: String,
    description: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Contact {
    name: String,
    phone: String,
}

#[derive(Serialize)]
struct Company {
    id: String,
    revision: i64,
    version: i64,
    #[serde(flatten)]
    content: CompanyDraft,
}

fn valid_text(value: &str, max: usize, multiline: bool) -> bool {
    value.chars().count() <= max
        && value
            .chars()
            .all(|ch| !ch.is_control() || multiline && matches!(ch, '\n' | '\r' | '\t'))
}

fn validate_image(source: &str) -> Result<(), String> {
    const MAX_BYTES: usize = 2 * 1024 * 1024;
    let invalid = || "PERSONAL_COMPANY_IMAGE_INVALID".to_owned();
    let (prefix, encoded) = source.split_once(',').ok_or_else(invalid)?;
    let signature = match prefix {
        "data:image/png;base64" => b"\x89PNG\r\n\x1a\n".as_slice(),
        "data:image/jpeg;base64" => b"\xff\xd8\xff".as_slice(),
        _ => return Err(invalid()),
    };
    if encoded.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err(invalid());
    }
    let decoded = STANDARD.decode(encoded).map_err(|_| invalid())?;
    if decoded.len() > MAX_BYTES
        || decoded.len() <= signature.len()
        || !decoded.starts_with(signature)
    {
        return Err(invalid());
    }
    Ok(())
}

fn validate_content(content: &CompanyDraft) -> Result<(), String> {
    if content.name.trim().is_empty()
        || !valid_text(&content.name, 120, false)
        || !valid_text(&content.introduction, 4000, true)
        || !valid_text(&content.address, 500, false)
        || !valid_text(&content.website, 500, false)
        || !valid_text(&content.phone, 80, false)
        || content.cases.len() > 20
        || content.contacts.len() > 20
        || content.cases.iter().any(|row| {
            row.name.trim().is_empty()
                || !valid_text(&row.name, 120, false)
                || !valid_text(&row.description, 2000, true)
        })
        || content.contacts.iter().any(|row| {
            row.name.trim().is_empty()
                || !valid_text(&row.name, 120, false)
                || !valid_text(&row.phone, 80, false)
        })
    {
        return Err(INVALID.into());
    }
    if !content.website.is_empty()
        && !reqwest::Url::parse(&content.website).is_ok_and(|url| {
            matches!(url.scheme(), "http" | "https")
                && url.username().is_empty()
                && url.password().is_none()
        })
    {
        return Err(INVALID.into());
    }
    for image in [&content.logo, &content.qr_code].into_iter().flatten() {
        validate_image(image)?;
    }
    Ok(())
}

fn with_owner<T>(
    db: &Connection,
    account: &AccountAccess,
    country: &str,
    epoch: u64,
    action: impl FnOnce(&str) -> Result<T, String>,
) -> Result<T, String> {
    if !matches!(country, "CN" | "VN") {
        return Err("PERSONAL_COMPANY_COUNTRY_REQUIRED".into());
    }
    account.with_owner(db, epoch, action)
}

fn require_account(owner: &str) -> Result<(), String> {
    if uuid::Uuid::parse_str(owner).is_err() {
        return Err("PERSONAL_COMPANY_ACCOUNT_REQUIRED".into());
    }
    Ok(())
}

fn list(db: &Connection, owner: &str, country: &str) -> Result<Vec<Company>, String> {
    if owner == "LOCAL" {
        return Ok(Vec::new());
    }
    let mut statement = db.prepare(
        "SELECT company_id,revision,content_json FROM personal_proposal_company
         WHERE owner_key=?1 AND country_code=?2 ORDER BY json_extract(content_json,'$.name'),company_id",
    ).map_err(|_| "PERSONAL_COMPANY_READ_FAILED")?;
    let rows = statement
        .query_map(params![owner, country], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|_| "PERSONAL_COMPANY_READ_FAILED")?;
    rows.map(|row| {
        let (id, revision, raw) = row.map_err(|_| "PERSONAL_COMPANY_READ_FAILED")?;
        let content = serde_json::from_str(&raw).map_err(|_| "PERSONAL_COMPANY_READ_FAILED")?;
        Ok(Company {
            id,
            revision,
            version: revision,
            content,
        })
    })
    .collect()
}

fn save(
    db: &Connection,
    owner: &str,
    country: &str,
    id: Option<&str>,
    expected: Option<i64>,
    content: CompanyDraft,
) -> Result<Company, String> {
    require_account(owner)?;
    validate_content(&content)?;
    let raw = serde_json::to_string(&content).map_err(|_| INVALID)?;
    let (id, revision) = match (id, expected) {
        (None, None) => {
            let id = uuid::Uuid::new_v4().to_string();
            db.execute(
                "INSERT INTO personal_proposal_company(owner_key,country_code,company_id,revision,content_json) VALUES(?1,?2,?3,1,?4)",
                params![owner,country,id,raw],
            ).map_err(|_| "PERSONAL_COMPANY_SAVE_FAILED")?;
            (id, 1)
        }
        (Some(id), Some(expected))
            if uuid::Uuid::parse_str(id).is_ok() && (1..MAX_REVISION).contains(&expected) =>
        {
            let updated = db
                .execute(
                    "UPDATE personal_proposal_company SET revision=revision+1,content_json=?1
                 WHERE owner_key=?2 AND country_code=?3 AND company_id=?4 AND revision=?5",
                    params![raw, owner, country, id, expected],
                )
                .map_err(|_| "PERSONAL_COMPANY_SAVE_FAILED")?;
            if updated != 1 {
                return Err(CONFLICT.into());
            }
            (id.to_owned(), expected + 1)
        }
        _ => return Err(INVALID.into()),
    };
    Ok(Company {
        id,
        revision,
        version: revision,
        content,
    })
}

fn remove(
    db: &Connection,
    owner: &str,
    country: &str,
    id: &str,
    expected: i64,
) -> Result<(), String> {
    require_account(owner)?;
    if uuid::Uuid::parse_str(id).is_err() || !(1..=MAX_REVISION).contains(&expected) {
        return Err(INVALID.into());
    }
    let deleted = db.execute(
        "DELETE FROM personal_proposal_company WHERE owner_key=?1 AND country_code=?2 AND company_id=?3 AND revision=?4",
        params![owner,country,id,expected],
    ).map_err(|_| "PERSONAL_COMPANY_DELETE_FAILED")?;
    if deleted != 1 {
        return Err(CONFLICT.into());
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn list_personal_proposal_companies(
    app: tauri::AppHandle,
    country_code: String,
    account_epoch: u64,
) -> Result<Value, String> {
    product_account::command(app, move |app, path| {
        let db = crate::working_draft::open_initialized_database(&path)?;
        let account = app.state::<Arc<AccountAccess>>();
        with_owner(&db, &account, &country_code, account_epoch, |owner| {
            Ok(json!(list(&db, owner, &country_code)?))
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn save_personal_proposal_company(
    app: tauri::AppHandle,
    country_code: String,
    account_epoch: u64,
    company_id: Option<String>,
    expected_revision: Option<i64>,
    content: CompanyDraft,
) -> Result<Value, String> {
    product_account::command(app, move |app, path| {
        let db = crate::working_draft::open_initialized_database(&path)?;
        let account = app.state::<Arc<AccountAccess>>();
        with_owner(&db, &account, &country_code, account_epoch, |owner| {
            Ok(json!(save(
                &db,
                owner,
                &country_code,
                company_id.as_deref(),
                expected_revision,
                content
            )?))
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn delete_personal_proposal_company(
    app: tauri::AppHandle,
    country_code: String,
    account_epoch: u64,
    company_id: String,
    expected_revision: i64,
) -> Result<Value, String> {
    product_account::command(app, move |app, path| {
        let db = crate::working_draft::open_initialized_database(&path)?;
        let account = app.state::<Arc<AccountAccess>>();
        with_owner(&db, &account, &country_code, account_epoch, |owner| {
            remove(&db, owner, &country_code, &company_id, expected_revision)?;
            Ok(Value::Null)
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn company_mutations_are_owned_revisioned_and_isolated_from_local_and_other_accounts() {
        let mut db = Connection::open_in_memory().unwrap();
        crate::working_draft::apply_migrations(&mut db).unwrap();
        let account = AccountAccess::new();
        let alice = json!({"userId":uuid::Uuid::new_v4().to_string(),"loginName":"synthetic-alice","displayName":"甲"});
        let bob = json!({"userId":uuid::Uuid::new_v4().to_string(),"loginName":"synthetic-bob","displayName":"乙"});
        let content = CompanyDraft {
            name: "甲企业".into(),
            ..Default::default()
        };
        let local = with_owner(&db, &account, "CN", 0, |owner| {
            save(&db, owner, "CN", None, None, content.clone())
        });
        assert_eq!(
            local.err().as_deref(),
            Some("PERSONAL_COMPANY_ACCOUNT_REQUIRED")
        );
        product_account::remember_user(&db, &alice).unwrap();
        let original = with_owner(&db, &account, "CN", 0, |owner| {
            save(&db, owner, "CN", None, None, content.clone())
        })
        .unwrap();
        assert_eq!((original.revision, original.version), (1, 1));
        let updated = with_owner(&db, &account, "CN", 0, |owner| {
            save(
                &db,
                owner,
                "CN",
                Some(&original.id),
                Some(1),
                CompanyDraft {
                    phone: "010-12345678".into(),
                    ..content
                },
            )
        })
        .unwrap();
        assert_eq!((updated.revision, updated.version), (2, 2));
        let stale_delete = with_owner(&db, &account, "CN", 0, |owner| {
            remove(&db, owner, "CN", &original.id, 1)
        });
        assert_eq!(stale_delete.err().as_deref(), Some(CONFLICT));
        assert!(
            with_owner(&db, &account, "VN", 0, |owner| list(&db, owner, "VN"))
                .unwrap()
                .is_empty()
        );
        let logged_out = account.logout(&db).unwrap();
        let epoch = logged_out["epoch"].as_u64().unwrap();
        assert!(
            with_owner(&db, &account, "CN", epoch, |owner| list(&db, owner, "CN"))
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            with_owner(&db, &account, "CN", 0, |_| Ok(())).unwrap_err(),
            "ACCOUNT_STALE_OPERATION"
        );
        product_account::remember_user(&db, &bob).unwrap();
        assert!(
            with_owner(&db, &account, "CN", epoch, |owner| list(&db, owner, "CN"))
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            with_owner(&db, &account, "CN", epoch, |owner| remove(
                &db,
                owner,
                "CN",
                &original.id,
                2
            ))
            .unwrap_err(),
            CONFLICT
        );
        product_account::remember_user(&db, &alice).unwrap();
        let recovered =
            with_owner(&db, &account, "CN", epoch, |owner| list(&db, owner, "CN")).unwrap();
        assert_eq!(recovered.len(), 1);
        assert_eq!(recovered[0].content.phone, "010-12345678");
        with_owner(&db, &account, "CN", epoch, |owner| {
            remove(&db, owner, "CN", &original.id, 2)
        })
        .unwrap();
        assert!(
            with_owner(&db, &account, "CN", epoch, |owner| list(&db, owner, "CN"))
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn rejects_active_images_and_unknown_owner_fields() {
        assert!(
            serde_json::from_value::<CompanyDraft>(json!({
                "name":"个人公司","introduction":"","address":"","website":"","phone":"",
                "cases":[],"contacts":[],"ownerKey":"LOCAL"
            }))
            .is_err()
        );
        let company = CompanyDraft {
            name: "个人公司".into(),
            logo: Some("data:image/png;base64,PHN2Zz4=".into()),
            ..Default::default()
        };
        assert_eq!(
            validate_content(&company).unwrap_err(),
            "PERSONAL_COMPANY_IMAGE_INVALID"
        );
    }
}
