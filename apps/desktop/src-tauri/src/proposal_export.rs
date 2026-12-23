use tauri::{WebviewWindow, ipc::Request};

#[cfg(windows)]
mod windows_export {
    use std::{
        ffi::OsString,
        fs::{self, File},
        io::{BufRead, BufReader, Cursor, Read, Write},
        os::windows::{ffi::OsStringExt, fs::OpenOptionsExt},
        path::{Path, PathBuf},
    };

    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use serde::{Deserialize, Serialize};
    use sha2::{Digest, Sha256};
    use tauri::{
        Manager, WebviewWindow,
        ipc::{InvokeBody, Request},
    };
    use windows::{
        Win32::{
            Foundation::{ERROR_CANCELLED, HWND},
            System::Com::{
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
                CoTaskMemFree, CoUninitialize,
            },
            UI::Shell::{
                Common::COMDLG_FILTERSPEC, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR,
                FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST, FOS_STRICTFILETYPES, FileSaveDialog,
                IFileSaveDialog, SIGDN_FILESYSPATH,
            },
        },
        core::{HRESULT, PCWSTR, w},
    };

    const MAX_BYTES: usize = 64 * 1024 * 1024;

    #[derive(Clone, Copy)]
    struct ExportFormat {
        extension: &'static str,
        label: &'static str,
    }

    impl ExportFormat {
        fn qualify(name: &str, bytes: &[u8]) -> Result<Self, &'static str> {
            if name.encode_utf16().count() > 128
                || name.chars().any(|c| c.is_control() || "\\/:<>\"|?*".contains(c))
                || bytes.is_empty()
                || bytes.len() > MAX_BYTES
            {
                return Err("PROPOSAL_EXPORT_INVALID");
            }
            let (extension, label) = match Path::new(name).extension().and_then(|e| e.to_str()) {
                Some("html") if bytes.get(..15).is_some_and(|head| head.eq_ignore_ascii_case(b"<!doctype html>")) => {
                    ("html", "H5 网页")
                }
                Some("png") if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => {
                    ("png", "PNG 图片")
                }
                Some("pdf") if bytes.starts_with(b"%PDF-") => {
                    ("pdf", "PDF 文档")
                }
                Some("zip") if bytes.starts_with(b"PK\x03\x04") => {
                    let archive = zip::ZipArchive::new(Cursor::new(bytes))
                        .map_err(|_| "PROPOSAL_EXPORT_INVALID")?;
                    if archive.is_empty() || !archive.file_names().all(|entry|
                        !entry.contains(['/', '\\']) && entry.ends_with(".xlsx"))
                    {
                        return Err("PROPOSAL_EXPORT_INVALID");
                    }
                    ("zip", "基础数据压缩包")
                }
                Some("xlsx") if bytes.starts_with(b"PK\x03\x04") => {
                    ("xlsx", "Excel 工作簿")
                }
                Some(extension @ ("pptx" | "docx")) if bytes.starts_with(b"PK\x03\x04") => {
                    let (extension, label, main_part) = if extension == "pptx" {
                        ("pptx", "PowerPoint 演示文稿", "ppt/presentation.xml")
                    } else {
                        ("docx", "Word 文档", "word/document.xml")
                    };
                    let archive = zip::ZipArchive::new(Cursor::new(bytes))
                        .map_err(|_| "PROPOSAL_EXPORT_INVALID")?;
                    if ["[Content_Types].xml", "_rels/.rels", main_part]
                        .iter().any(|part| archive.index_for_name(part).is_none())
                    {
                        return Err("PROPOSAL_EXPORT_INVALID");
                    }
                    (extension, label)
                }
                _ => return Err("PROPOSAL_EXPORT_INVALID"),
            };
            Ok(Self { extension, label })
        }
    }

    // Each successful COM initialization on the dialog thread, including S_FALSE, must be balanced.
    struct ComApartment;

    impl Drop for ComApartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() };
        }
    }

    fn pick_destination(
        owner: HWND,
        name: &str,
        format: ExportFormat,
    ) -> windows::core::Result<Option<PathBuf>> {
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let _apartment = ComApartment;
            let dialog: IFileSaveDialog =
                CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
            let options = dialog.GetOptions()?;
            let options = options | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR
                | FOS_PATHMUSTEXIST | FOS_STRICTFILETYPES;
            dialog.SetOptions(if format.extension == "zip" {
                options & !FOS_OVERWRITEPROMPT
            } else {
                options | FOS_OVERWRITEPROMPT
            })?;
            dialog.SetTitle(if format.extension == "zip" { w!("保存基础数据压缩包") } else { w!("保存方案文件") })?;
            let label: Vec<u16> = format.label.encode_utf16().chain(Some(0)).collect();
            let filter: Vec<u16> = format!("*.{}", format.extension)
                .encode_utf16().chain(Some(0)).collect();
            dialog.SetFileTypes(&[COMDLG_FILTERSPEC {
                pszName: PCWSTR(label.as_ptr()),
                pszSpec: PCWSTR(filter.as_ptr()),
            }])?;
            let default_extension: Vec<u16> =
                format.extension.encode_utf16().chain(Some(0)).collect();
            dialog.SetDefaultExtension(PCWSTR(default_extension.as_ptr()))?;
            let suggested_name: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
            dialog.SetFileName(PCWSTR(suggested_name.as_ptr()))?;
            match dialog.Show(Some(owner)) {
                Ok(()) => (),
                Err(error) if error.code() == HRESULT::from_win32(ERROR_CANCELLED.0) => return Ok(None),
                Err(error) => return Err(error),
            }

            let item = dialog.GetResult()?;
            let selected = item.GetDisplayName(SIGDN_FILESYSPATH)?;
            let path = PathBuf::from(OsString::from_wide(selected.as_wide()));
            CoTaskMemFree(Some(selected.0.cast()));
            Ok(Some(path))
        }
    }

    fn target_file(path: &Path, extension: &str) -> Result<tempfile::NamedTempFile, &'static str> {
        if !path.is_absolute()
            || !path.extension().and_then(|e| e.to_str()).is_some_and(|value| value.eq_ignore_ascii_case(extension))
        {
            return Err("PROPOSAL_EXPORT_EXTENSION");
        }
        let parent = path.parent().ok_or("PROPOSAL_EXPORT_WRITE_FAILED")?;
        tempfile::NamedTempFile::new_in(parent).map_err(|_| "PROPOSAL_EXPORT_WRITE_FAILED")
    }

    fn write_file(pending: &mut tempfile::NamedTempFile, bytes: &[u8]) -> Result<(), &'static str> {
        pending.write_all(bytes).map_err(|_| "PROPOSAL_EXPORT_WRITE_FAILED")?;
        pending.as_file().sync_all().map_err(|_| "PROPOSAL_EXPORT_WRITE_FAILED")
    }

    const RECOVERY_REQUIRED: &str = "PROJECT_EXPORT_RECOVERY_REQUIRED";

    #[derive(Clone, Deserialize, Serialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct KnowledgeBinding { article_id: String, version: u64, source_sha256: String }

    impl KnowledgeBinding {
        fn valid(&self) -> bool {
            !self.article_id.is_empty() && self.article_id.len() <= 64
                && self.article_id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
                && self.article_id.as_bytes()[0].is_ascii_alphanumeric()
                && self.version > 0 && self.version < 9_007_199_254_740_991
                && self.source_sha256.len() == 64
                && self.source_sha256.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        }
    }

    #[derive(Clone, Deserialize, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct PendingPackage {
        receipt: String,
        file_name: String,
        destination: PathBuf,
        max_points: u16,
        weather_included: bool,
        sha256: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        knowledge: Option<KnowledgeBinding>,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub(crate) struct SavedPackage {
        destination: PathBuf,
        deducted_points: u16,
        weather_included: bool,
    }

    fn journal_path(window: &WebviewWindow, owner: &str) -> Result<PathBuf, String> {
        let store = window.state::<crate::LocalStorePath>();
        let directory = store.0.parent().ok_or(RECOVERY_REQUIRED)?;
        let profile = crate::loopback_access::Profile::compiled()?;
        let key = Sha256::digest(format!("{}\n{owner}", profile.identifier));
        Ok(directory.join("input-export-recovery").join(format!("{key:x}.pending")))
    }

    fn export_journal(window: &WebviewWindow, owner: &str, knowledge: bool) -> Result<PathBuf, String> {
        let path = journal_path(window, owner)?;
        if !knowledge { return Ok(path); }
        Ok(path.parent().and_then(Path::parent).ok_or(RECOVERY_REQUIRED)?
            .join("knowledge-export-recovery").join(path.file_name().ok_or(RECOVERY_REQUIRED)?))
    }

    fn lock_export(journal: &Path) -> Result<File, String> {
        let parent = journal.parent().ok_or("PROPOSAL_EXPORT_WRITE_FAILED")?;
        fs::create_dir_all(parent).map_err(|_| "PROPOSAL_EXPORT_WRITE_FAILED")?;
        File::options().create(true).write(true).share_mode(0)
            .open(journal.with_extension("lock")).map_err(|error| {
                if matches!(error.raw_os_error(), Some(32 | 33)) {
                    "PROPOSAL_EXPORT_BUSY"
                } else {
                    "PROPOSAL_EXPORT_WRITE_FAILED"
                }.into()
            })
    }

    fn read_pending(path: &Path) -> Result<Option<(PendingPackage, BufReader<Box<dyn Read + Send>>)>, String> {
        let file = match File::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(RECOVERY_REQUIRED.into()),
        };
        if file.metadata().map_err(|_| RECOVERY_REQUIRED)?.len() > (MAX_BYTES + 128 * 1024) as u64 { return Err(RECOVERY_REQUIRED.into()); }
        let mut file = BufReader::new(file);
        const MAGIC: &[u8] = b"YHC-KNOWLEDGE-EXPORT-v1\n";
        let protected = file.fill_buf().map_err(|_| RECOVERY_REQUIRED)?.starts_with(MAGIC);
        let input: Box<dyn Read + Send> = if protected {
            let mut encoded = Vec::new(); file.read_to_end(&mut encoded).map_err(|_| RECOVERY_REQUIRED)?;
            let decoded = crate::protected_data::seal(&encoded[MAGIC.len()..], false,
                format!("YHC KNOWLEDGE EXPORT v1:{}", path.display()).as_bytes()).map_err(|_| RECOVERY_REQUIRED)?;
            Box::new(Cursor::new(decoded))
        } else { Box::new(file) };
        let mut reader = BufReader::new(input);
        let mut header = Vec::new();
        reader.by_ref().take(64 * 1024).read_until(b'\n', &mut header)
            .map_err(|_| RECOVERY_REQUIRED)?;
        let pending = serde_json::from_slice::<PendingPackage>(&header).map_err(|_| RECOVERY_REQUIRED)?;
        if pending.knowledge.is_some() && !protected { return Err(RECOVERY_REQUIRED.into()); }
        Ok(Some((pending, reader)))
    }

    fn read_pending_as(path:&Path,knowledge:bool)->Result<Option<(PendingPackage,BufReader<Box<dyn Read+Send>>)>,String>{
        let value=read_pending(path)?;
        if value.as_ref().is_some_and(|(meta,_)|meta.knowledge.is_some()!=knowledge){return Err(RECOVERY_REQUIRED.into());}
        Ok(value)
    }

    fn save_pending(path: &Path, pending: &PendingPackage, bytes: &[u8], new: bool) -> Result<(), String> {
        let parent = path.parent().ok_or(RECOVERY_REQUIRED)?;
        fs::create_dir_all(parent).map_err(|_| RECOVERY_REQUIRED)?;
        let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|_| RECOVERY_REQUIRED)?;
        if pending.knowledge.is_some() {
            let mut plain = serde_json::to_vec(pending).map_err(|_| RECOVERY_REQUIRED)?;
            plain.push(b'\n'); plain.extend_from_slice(bytes);
            let encoded = crate::protected_data::seal(&plain, true,
                format!("YHC KNOWLEDGE EXPORT v1:{}", path.display()).as_bytes()).map_err(|_| RECOVERY_REQUIRED)?;
            file.write_all(b"YHC-KNOWLEDGE-EXPORT-v1\n").map_err(|_| RECOVERY_REQUIRED)?;
            write_file(&mut file, &encoded).map_err(|_| RECOVERY_REQUIRED)?;
        } else {
            serde_json::to_writer(&mut file, pending).map_err(|_| RECOVERY_REQUIRED)?;
            file.write_all(b"\n").map_err(|_| RECOVERY_REQUIRED)?;
            write_file(&mut file, bytes).map_err(|_| RECOVERY_REQUIRED)?;
        }
        if new {
            file.persist_noclobber(path).map_err(|_| RECOVERY_REQUIRED)?;
        } else {
            file.persist(path).map_err(|_| RECOVERY_REQUIRED)?;
        }
        Ok(())
    }

    fn package_bytes(reader: BufReader<Box<dyn Read + Send>>, pending: &PendingPackage) -> Result<Vec<u8>, String> {
        let mut bytes = Vec::new();
        reader.take((MAX_BYTES + 1) as u64).read_to_end(&mut bytes).map_err(|_| RECOVERY_REQUIRED)?;
        if bytes.len() > MAX_BYTES || format!("{:x}", Sha256::digest(&bytes)) != pending.sha256 {
            return Err(RECOVERY_REQUIRED.into());
        }
        Ok(bytes)
    }

    fn destination_matches(pending: &PendingPackage, byte_count: usize) -> bool {
        let path = &pending.destination;
        fs::symlink_metadata(path).is_ok_and(|info| info.is_file() && info.len() == byte_count as u64)
            && File::open(path).is_ok_and(|file| {
                let mut digest = Sha256::new();
                std::io::copy(&mut file.take((byte_count + 1) as u64), &mut digest).is_ok()
                    && format!("{:x}", digest.finalize()) == pending.sha256
            })
    }

    fn settle_package(
        pending: &PendingPackage,
        request: impl Fn(&str, Option<&serde_json::Value>) -> Result<serde_json::Value, String>,
    ) -> Result<u16, String> {
        let mut quote = serde_json::json!({ "maxPoints": pending.max_points });
        if let Some(binding) = &pending.knowledge {
            if !binding.valid() { return Err(RECOVERY_REQUIRED.into()); }
            quote["articleId"] = serde_json::json!(binding.article_id);
            quote["version"] = serde_json::json!(binding.version);
            quote["sourceSha256"] = serde_json::json!(binding.source_sha256);
        }
        let invoke = |action, body| request(action, body).or_else(|error| {
            if error == "ACCOUNT_NETWORK_FAILED" { request(action, body) } else { Err(error) }
        });
        let reservation = invoke("reserve", Some(&quote))?;
        match (reservation["status"].as_str(), reservation["points"].as_u64()) {
            (Some("FREE" | "APPLIED"), Some(0)) => Ok(0),
            (Some("APPLIED"), Some(300)) if pending.max_points == 300 => Ok(300),
            (Some("RESERVED"), Some(300)) if pending.max_points == 300 => {
                let settlement = invoke("settle", pending.knowledge.as_ref().map(|_| &quote))?;
                if settlement["status"] == "APPLIED" && settlement["points"] == 300 {
                    Ok(300)
                } else {
                    Err(RECOVERY_REQUIRED.into())
                }
            }
            _ => Err(RECOVERY_REQUIRED.into()),
        }
    }

    fn publish_package(
        journal: &Path, pending: PendingPackage, bytes: &[u8], recover: bool,
        request: impl Fn(&str, Option<&serde_json::Value>) -> Result<serde_json::Value, String>,
    ) -> Result<SavedPackage, String> {
        let path = &pending.destination;
        let mut output = if recover && destination_matches(&pending, bytes.len()) {
            None
        } else {
            match fs::symlink_metadata(path) {
                Ok(_) => return Err("PROJECT_EXPORT_DESTINATION_EXISTS".into()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
                Err(_) => return Err("PROPOSAL_EXPORT_WRITE_FAILED".into()),
            }
            let file = target_file(path, if pending.knowledge.is_some() { "docx" } else { "zip" })?;
            file.as_file().set_len(bytes.len() as u64).map_err(|_| "PROPOSAL_EXPORT_WRITE_FAILED")?;
            Some(file)
        };
        save_pending(journal, &pending, bytes, !recover).map_err(|error| {
            if !recover && !journal.exists() { "PROPOSAL_EXPORT_WRITE_FAILED".into() } else { error }
        })?;
        let deducted_points = match settle_package(&pending, &request) {
            Ok(points) => points,
            Err(error) if matches!(error.as_str(), "SOURCE_POINTS_INSUFFICIENT"
                | "PROJECT_EXPORT_PRICE_CHANGED" | "PROJECT_EXPORT_RESERVATION_EXPIRED"
                | "KNOWLEDGE_EXPORT_SOURCE_CHANGED" | "KNOWLEDGE_ARTICLE_NOT_READABLE" | "KNOWLEDGE_ARTICLE_NOT_FOUND") => {
                fs::remove_file(journal).map_err(|_| RECOVERY_REQUIRED)?;
                return Err(error);
            }
            Err(_) => return Err(RECOVERY_REQUIRED.into()),
        };
        if pending.knowledge.is_some() { request("validate", None).map_err(|_| RECOVERY_REQUIRED)?; }
        if let Some(file) = output.as_mut() {
            write_file(file, bytes).map_err(|_| RECOVERY_REQUIRED)?;
        }
        if let Some(file) = output {
            file.persist_noclobber(path).map_err(|_| RECOVERY_REQUIRED)?;
        }
        fs::remove_file(journal).map_err(|_| RECOVERY_REQUIRED)?;
        Ok(SavedPackage { destination: pending.destination, deducted_points, weather_included: pending.weather_included })
    }

    pub(super) fn pending(window: WebviewWindow, expected_epoch: u64, knowledge: bool) -> Result<Option<serde_json::Value>, String> {
        let account = window.state::<std::sync::Arc<crate::product_account::AccountAccess>>();
        let (epoch, owner, _) = account.lease()?;
        if epoch != expected_epoch {
            return Err("ACCOUNT_STALE_OPERATION".into());
        }
        account.with_lease(epoch, &owner, || Ok(read_pending_as(&export_journal(&window, &owner, knowledge)?,knowledge)?.map(|(meta, _)| {
            serde_json::json!({ "receipt": meta.receipt, "fileName": meta.file_name })
        })))
    }

    pub(super) async fn save_package(window: WebviewWindow, request: Request<'_>, knowledge: bool) -> Result<Option<SavedPackage>, String> {
        let _activity = crate::software_update::enter_operation().map_err(|_| "PROPOSAL_EXPORT_BUSY")?;
        let header = |name| request.headers().get(name).and_then(|value| value.to_str().ok());
        let expected_epoch = header("x-yhc-account-epoch").and_then(|value| value.parse::<u64>().ok())
            .ok_or("ACCOUNT_SESSION_REQUIRED")?;
        let account = window.state::<std::sync::Arc<crate::product_account::AccountAccess>>();
        let (epoch, owner, client) = account.lease()?;
        if epoch != expected_epoch {
            return Err("ACCOUNT_STALE_OPERATION".into());
        }
        let journal = export_journal(&window, &owner, knowledge)?;
        // The store may be opened by more than one app process.
        let operation = lock_export(&journal)?;
        let (mut pending, bytes, recover) = match read_pending_as(&journal,knowledge)? {
            Some((pending, reader)) if header("x-yhc-export-receipt") == Some(pending.receipt.as_str()) => {
                let bytes = package_bytes(reader, &pending)?;
                (pending, bytes, true)
            }
            Some(_) => return Err(RECOVERY_REQUIRED.into()),
            None if header("x-yhc-export-receipt").is_some() => return Err("PROJECT_EXPORT_RECOVERY_NOT_FOUND".into()),
            None => {
                let (name, bytes) = export_payload(&request)?;
                if ExportFormat::qualify(&name, bytes)?.extension != if knowledge { "docx" } else { "zip" } {
                    return Err("PROPOSAL_EXPORT_INVALID".into());
                }
                let max_points = match header("x-yhc-export-max-points") {
                    Some("0") => 0,
                    Some("300") => 300,
                    _ => return Err("PROPOSAL_EXPORT_INVALID".into()),
                };
                let binding = if knowledge {
                    let binding = KnowledgeBinding {
                        article_id: header("x-yhc-article-id").ok_or("PROPOSAL_EXPORT_INVALID")?.into(),
                        version: header("x-yhc-article-version").and_then(|s| s.parse().ok()).ok_or("PROPOSAL_EXPORT_INVALID")?,
                        source_sha256: header("x-yhc-source-sha256").ok_or("PROPOSAL_EXPORT_INVALID")?.into(),
                    };
                    if !binding.valid() { return Err("PROPOSAL_EXPORT_INVALID".into()); }
                    Some(binding)
                } else { None };
                let weather_included = if knowledge { false } else { match header("x-yhc-export-weather") {
                    Some("true") => true,
                    Some("false") => false,
                    _ => return Err("PROPOSAL_EXPORT_INVALID".into()),
                }};
                (PendingPackage {
                    receipt: uuid::Uuid::new_v4().to_string(), file_name: name,
                    destination: PathBuf::new(), max_points, weather_included,
                    sha256: format!("{:x}", Sha256::digest(bytes)), knowledge: binding,
                }, bytes.to_vec(), false)
            }
        };
        if !recover || !destination_matches(&pending, bytes.len()) {
            let format = if knowledge { ExportFormat { extension: "docx", label: "Word" } } else { ExportFormat { extension: "zip", label: "基础数据压缩包" } };
            let Some(path) = choose_destination(&window, pending.file_name.clone(), format).await? else {
                return Ok(None);
            };
            pending.destination = path;
        }
        let account = account.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let _operation = operation;
            let execute = || {
                let receipt = pending.receipt.clone();
                let knowledge = pending.knowledge.is_some();
                let base = if knowledge { "/api/v2/knowledge/export" }
                    else { "/api/v2/account/payment/project-input-export" };
                publish_package(&journal, pending, &bytes, recover, |action, body| {
                    if knowledge {
                        account.with_lease(epoch,&owner,||Ok(()))?;
                        if action=="validate" { return Ok(serde_json::Value::Null); }
                    }
                    let value = account.request(&client, reqwest::Method::POST,
                        &format!("{base}/{receipt}/{action}"), body, &[])?;
                    if knowledge { account.with_lease(epoch,&owner,||Ok(value)) } else { Ok(value) }
                }).map(Some)
            };
            if knowledge { execute() } else { account.with_lease(epoch, &owner, execute) }
        }).await.map_err(|_| RECOVERY_REQUIRED)?
    }

    fn export_payload<'a>(request: &'a Request<'_>) -> Result<(String, &'a [u8]), String> {
        let encoded_name = request.headers().get("x-yhc-export-name")
            .filter(|name| name.as_bytes().len() <= 1024)
            .ok_or("PROPOSAL_EXPORT_INVALID")?;
        let name = STANDARD.decode(encoded_name.as_bytes()).ok()
            .and_then(|bytes| String::from_utf8(bytes).ok()).ok_or("PROPOSAL_EXPORT_INVALID")?;
        let InvokeBody::Raw(bytes) = request.body() else {
            return Err("PROPOSAL_EXPORT_INVALID".into());
        };
        Ok((name, bytes))
    }

    // A modal shell dialog on the dispatcher stalls WebView IPC, including FC04
    // reads. Keep the same owner, overwrite prompts and validation, but give this
    // dialog its own STA. The HWND and COM objects never cross thread boundaries.
    async fn choose_footprint_destination(
        window: &WebviewWindow, name: String, format: ExportFormat,
    ) -> Result<Option<PathBuf>, String> {
        use std::sync::atomic::{AtomicBool, Ordering};
        static PICKING: AtomicBool = AtomicBool::new(false);
        struct Picker;
        impl Drop for Picker {
            fn drop(&mut self) { PICKING.store(false, Ordering::Release); }
        }
        if PICKING.swap(true, Ordering::AcqRel) {
            return Err("PROPOSAL_EXPORT_BUSY".into());
        }
        let guard = Picker;
        let owner = window.clone();
        let (tx, mut rx) = tauri::async_runtime::channel(1);
        std::thread::Builder::new().name("footprint-save".into()).spawn(move || {
            let _guard = guard;
            let selection = owner.hwnd()
                .map_err(|_| "PROPOSAL_EXPORT_DIALOG_FAILED")
                .and_then(|handle| pick_destination(handle, &name, format)
                    .map_err(|_| "PROPOSAL_EXPORT_DIALOG_FAILED"));
            let _ = tx.try_send(selection);
        }).map_err(|_| "PROPOSAL_EXPORT_DIALOG_FAILED")?;
        Ok(rx.recv().await.ok_or("PROPOSAL_EXPORT_DIALOG_FAILED")??)
    }

    async fn choose_destination(
        window: &WebviewWindow, name: String, format: ExportFormat,
    ) -> Result<Option<PathBuf>, String> {
        let (send, mut receive) = tauri::async_runtime::channel(1);
        let owner = window.clone();
        window.run_on_main_thread(move || {
            let selection = owner.hwnd()
                .map_err(|_| "PROPOSAL_EXPORT_DIALOG_FAILED")
                .and_then(|handle| pick_destination(handle, &name, format)
                    .map_err(|_| "PROPOSAL_EXPORT_DIALOG_FAILED"));
            let _ = send.try_send(selection);
        }).map_err(|_| "PROPOSAL_EXPORT_DIALOG_FAILED")?;
        Ok(receive.recv().await.ok_or("PROPOSAL_EXPORT_DIALOG_FAILED")??)
    }

    pub(super) async fn save(window: WebviewWindow, request: Request<'_>) -> Result<Option<String>, String> {
        let _activity = crate::software_update::enter_operation().map_err(|_| "PROPOSAL_EXPORT_BUSY")?;
        let (name, bytes) = export_payload(&request)?;
        let format = ExportFormat::qualify(&name, bytes)?;
        if format.extension == "zip" {
            return Err("PROPOSAL_EXPORT_INVALID".into());
        }
        let bytes = bytes.to_vec();
        let footprint = request.headers().get("x-yhc-export-view")
            .is_some_and(|value| value.as_bytes() == b"footprint")
            && matches!(format.extension, "docx" | "pdf");
        let destination = if footprint {
            choose_footprint_destination(&window, name, format).await?
        } else {
            choose_destination(&window, name, format).await?
        };
        let Some(path) = destination else {
            return Ok(None);
        };
        tauri::async_runtime::spawn_blocking(move || {
            let mut file = target_file(&path, format.extension)?;
            write_file(&mut file, &bytes)?;
            file.persist(&path).map_err(|_| "PROPOSAL_EXPORT_WRITE_FAILED")?;
            Ok(Some(path.to_string_lossy().into_owned()))
        }).await.map_err(|_| "PROPOSAL_EXPORT_WRITE_FAILED")?
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::cell::Cell;

        #[test]
        fn one_window_owns_the_pending_export_until_it_closes() {
            let root = tempfile::tempdir().unwrap();
            let journal = root.path().join("export.pending");
            let lock = lock_export(&journal).unwrap();
            assert_eq!(lock_export(&journal).err().as_deref(), Some("PROPOSAL_EXPORT_BUSY"));
            drop(lock);
            assert!(lock_export(&journal).is_ok());
        }

        fn package(destination: PathBuf, bytes: &[u8], max_points: u16) -> PendingPackage {
            PendingPackage {
                receipt: uuid::Uuid::new_v4().to_string(), file_name: "export.zip".into(),
                destination, max_points, weather_included: true,
                sha256: format!("{:x}", Sha256::digest(bytes)), knowledge: None,
            }
        }

        #[test]
        fn charged_export_recovers_same_receipt_after_lost_settlement_response() {
            let root = tempfile::tempdir().unwrap();
            let journal = root.path().join("export.pending");
            let destination = root.path().join("export.zip");
            let bytes = b"original archive";
            let operation = package(destination.clone(), bytes, 300);
            let debits = Cell::new(0);
            assert_eq!(publish_package(&journal, operation.clone(), bytes, false, |action, body| {
                assert_eq!(read_pending(&journal).unwrap().unwrap().0.receipt, operation.receipt);
                assert!(!destination.exists());
                if action == "reserve" {
                    assert_eq!(body.unwrap()["maxPoints"], 300);
                    Ok(serde_json::json!({"status":"RESERVED","points":300}))
                } else {
                    assert!(body.is_none());
                    debits.set(1);
                    Err("ACCOUNT_NETWORK_FAILED".into())
                }
            }).err().as_deref(), Some(RECOVERY_REQUIRED));

            let (stored, reader) = read_pending(&journal).unwrap().unwrap();
            assert_eq!(stored.receipt, operation.receipt);
            let payload = package_bytes(reader, &stored).unwrap();
            let saved = publish_package(&journal, stored, &payload, true, |action, _| {
                assert_eq!(action, "reserve");
                assert_eq!(debits.get(), 1);
                Ok(serde_json::json!({"status":"APPLIED","points":300}))
            }).unwrap();
            assert_eq!(saved.deducted_points, 300);
            assert_eq!(fs::read(destination).unwrap(), bytes);
            assert!(!journal.exists());
        }

        #[test]
        fn knowledge_word_receipt_is_bound_and_recovery_uses_same_bytes() {
            let root = tempfile::tempdir().unwrap();
            let journal = root.path().join("knowledge.pending");
            let destination = root.path().join("article.docx");
            let bytes = b"frozen Word package";
            let mut operation = package(destination.clone(), bytes, 300);
            operation.knowledge = Some(KnowledgeBinding { article_id: "TEST-READ".into(), version: 4,
                source_sha256: "a".repeat(64) });
            let result = publish_package(&journal, operation, bytes, false, |action, body| {
                let body = body.unwrap();
                assert_eq!(body["articleId"], "TEST-READ"); assert_eq!(body["version"], 4);
                if action == "reserve" { Ok(serde_json::json!({"status":"RESERVED","points":300})) }
                else { Err("ACCOUNT_NETWORK_FAILED".into()) }
            });
            assert_eq!(result.err().as_deref(), Some(RECOVERY_REQUIRED));
            assert!(!destination.exists());
            let protected=fs::read(&journal).unwrap();
            assert!(protected.starts_with(b"YHC-KNOWLEDGE-EXPORT-v1\n"));
            assert!(!protected.windows(bytes.len()).any(|part|part==bytes));
            let other=root.path().join("other-account.pending");fs::write(&other,&protected).unwrap();
            assert!(read_pending(&other).is_err());
            let (stored, reader) = read_pending(&journal).unwrap().unwrap();
            let payload = package_bytes(reader, &stored).unwrap();
            publish_package(&journal, stored, &payload, true, |action, body| {
                if action=="validate" { return Ok(serde_json::Value::Null); }
                assert_eq!(action,"reserve"); assert_eq!(body.unwrap()["sourceSha256"],"a".repeat(64));
                Ok(serde_json::json!({"status":"APPLIED","points":300}))
            }).unwrap();
            assert_eq!(fs::read(destination).unwrap(), bytes);
        }

        #[test]
        fn invalid_knowledge_binding_cannot_charge_and_legacy_journal_deserializes() {
            let mut operation = package(PathBuf::from("article.docx"), b"file", 300);
            operation.knowledge = Some(KnowledgeBinding { article_id:"../x".into(),version:1,source_sha256:"a".repeat(64) });
            assert_eq!(settle_package(&operation, |_,_|panic!("invalid binding must not reach commerce")).err().as_deref(),Some(RECOVERY_REQUIRED));
            let mut old = serde_json::to_value(package(PathBuf::from("export.zip"),b"old",300)).unwrap();
            old.as_object_mut().unwrap().remove("knowledge");
            assert!(serde_json::from_value::<PendingPackage>(old).unwrap().knowledge.is_none());
            let root=tempfile::tempdir().unwrap();let journal=root.path().join("wrong-kind.pending");
            let legacy=package(root.path().join("old.zip"),b"old",300);save_pending(&journal,&legacy,b"old",true).unwrap();
            assert!(read_pending_as(&journal,true).is_err());assert!(journal.exists());
            assert!(read_pending_as(&journal,false).unwrap().is_some());
        }

        #[test]
        fn price_change_leaves_no_zip_and_never_touches_an_existing_destination() {
            let root = tempfile::tempdir().unwrap();
            let journal = root.path().join("export.pending");
            let destination = root.path().join("export.zip");
            let bytes = b"archive";
            let operation = package(destination.clone(), bytes, 0);
            assert_eq!(publish_package(&journal, operation.clone(), bytes, false, |action, body| {
                assert_eq!(action, "reserve");
                assert_eq!(body.unwrap()["maxPoints"], 0);
                Err("PROJECT_EXPORT_PRICE_CHANGED".into())
            }).err().as_deref(), Some("PROJECT_EXPORT_PRICE_CHANGED"));
            assert!(!journal.exists());
            assert!(!destination.exists());

            fs::write(&destination, b"other file").unwrap();
            assert_eq!(publish_package(&journal, operation, bytes, false, |_, _| {
                panic!("occupied destination must precede any billing request")
            }).err().as_deref(), Some("PROJECT_EXPORT_DESTINATION_EXISTS"));
            assert_eq!(fs::read(destination).unwrap(), b"other file");
        }
    }
}

#[cfg(windows)]
#[tauri::command]
pub(crate) fn read_pending_project_input_export(
    window: WebviewWindow, account_epoch: u64,
) -> Result<Option<serde_json::Value>, String> {
    windows_export::pending(window, account_epoch, false)
}

#[cfg(windows)]
#[tauri::command]
pub(crate) async fn save_project_input_export(
    window: WebviewWindow, request: Request<'_>,
) -> Result<Option<windows_export::SavedPackage>, String> {
    windows_export::save_package(window, request, false).await
}

#[cfg(not(windows))]
#[tauri::command]
pub(crate) fn read_pending_project_input_export(_: WebviewWindow, account_epoch: u64) -> Result<(), String> {
    let _ = account_epoch;
    Err("PROPOSAL_EXPORT_DIALOG_UNAVAILABLE".into())
}

#[cfg(not(windows))]
#[tauri::command]
pub(crate) async fn save_project_input_export(window: WebviewWindow, request: Request<'_>) -> Result<(), String> {
    let _ = (window, request);
    Err("PROPOSAL_EXPORT_DIALOG_UNAVAILABLE".into())
}

#[tauri::command]
pub(crate) async fn save_proposal_export(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<Option<String>, String> {
    #[cfg(windows)]
    return windows_export::save(window, request).await;

    #[cfg(not(windows))]
    {
        let _ = (window, request);
        Err("PROPOSAL_EXPORT_DIALOG_UNAVAILABLE".into())
    }
}

#[cfg(windows)]
#[tauri::command]
pub(crate) fn read_pending_knowledge_export(window: WebviewWindow, account_epoch: u64) -> Result<Option<serde_json::Value>, String> {
    windows_export::pending(window, account_epoch, true)
}
#[cfg(windows)]
#[tauri::command]
pub(crate) async fn save_knowledge_export(window: WebviewWindow, request: Request<'_>) -> Result<Option<windows_export::SavedPackage>, String> {
    windows_export::save_package(window, request, true).await
}

#[cfg(not(windows))]
#[tauri::command]
pub(crate) fn read_pending_knowledge_export(_:WebviewWindow,account_epoch:u64)->Result<(),String>{let _=account_epoch;Err("PROPOSAL_EXPORT_DIALOG_UNAVAILABLE".into())}
#[cfg(not(windows))]
#[tauri::command]
pub(crate) async fn save_knowledge_export(_:WebviewWindow,request:Request<'_>)->Result<(),String>{let _=request;Err("PROPOSAL_EXPORT_DIALOG_UNAVAILABLE".into())}
