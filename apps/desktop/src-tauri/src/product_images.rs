use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{ErrorKind, Read},
    path::Path,
};
use tauri::Manager;

const MAX_MANIFEST: usize = 16_384;
const MAX_IMAGE: usize = 360_000;
const PNG_HEADER: &[u8] = b"\x89PNG\r\n\x1a\n";

fn read_pack_file(
    root: &Path,
    relative: &Path,
    limit: usize,
) -> Result<Option<Vec<u8>>, String> {
    let root = match root.canonicalize() {
        Ok(value) => value,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("PRODUCT_IMAGE_PACK_UNAVAILABLE".into()),
    };
    let path = match root.join(relative).canonicalize() {
        Ok(value) if value.starts_with(&root) => value,
        Ok(_) => return Err("PRODUCT_IMAGE_PATH_INVALID".into()),
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("PRODUCT_IMAGE_PACK_UNAVAILABLE".into()),
    };
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|file| file.take(limit as u64 + 1).read_to_end(&mut bytes))
        .map_err(|_| "PRODUCT_IMAGE_PACK_UNAVAILABLE")?;
    if bytes.len() > limit {
        return Err("PRODUCT_IMAGE_SIZE_INVALID".into());
    }
    Ok(Some(bytes))
}

fn manifest(root: &Path, product_id: &str) -> Result<Option<serde_json::Value>, String> {
    if product_id.is_empty()
        || product_id.len() > 160
        || !product_id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return Ok(None);
    }
    let relative = Path::new("manifests").join(format!("{product_id}.json"));
    read_pack_file(root, &relative, MAX_MANIFEST)?
        .map(|bytes| serde_json::from_slice(&bytes).map_err(|_| "PRODUCT_IMAGE_MANIFEST_INVALID".into()))
        .transpose()
}

fn image(root: &Path, sha256: &str) -> Result<Vec<u8>, String> {
    if sha256.len() != 64 || !sha256.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Err("PRODUCT_IMAGE_ID_INVALID".into());
    }
    let relative = Path::new("images").join(format!("{sha256}.png"));
    let bytes = read_pack_file(root, &relative, MAX_IMAGE)?.ok_or("PRODUCT_IMAGE_UNAVAILABLE")?;
    if !bytes.starts_with(PNG_HEADER) || format!("{:x}", Sha256::digest(&bytes)) != sha256 {
        return Err("PRODUCT_IMAGE_INTEGRITY_MISMATCH".into());
    }
    Ok(bytes)
}

#[tauri::command]
pub(crate) fn read_product_image_manifest(
    app: tauri::AppHandle,
    product_id: String,
) -> Result<Option<serde_json::Value>, String> {
    let path = app.path().resource_dir().map_err(|_| "PRODUCT_IMAGE_PACK_UNAVAILABLE")?;
    manifest(&path.join("resources/product-images"), &product_id)
}

#[tauri::command]
pub(crate) fn read_product_image(
    app: tauri::AppHandle,
    sha256: String,
) -> Result<tauri::ipc::Response, String> {
    let path = app.path().resource_dir().map_err(|_| "PRODUCT_IMAGE_PACK_UNAVAILABLE")?;
    image(&path.join("resources/product-images"), &sha256).map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_manifest_and_untrusted_names_do_not_read_outside_pack() {
        let root = tempfile::tempdir().unwrap();
        assert_eq!(manifest(root.path(), "PV-L-650").unwrap(), None);
        assert_eq!(manifest(root.path(), "../PV-L-650").unwrap(), None);
        assert_eq!(image(root.path(), "../sample").unwrap_err(), "PRODUCT_IMAGE_ID_INVALID");
        std::fs::create_dir(root.path().join("manifests")).unwrap();
        std::fs::write(root.path().join("manifests/PV-L-650.json"), br#"{"schemaVersion":1}"#).unwrap();
        assert_eq!(manifest(root.path(), "PV-L-650").unwrap().unwrap()["schemaVersion"], 1);
    }

    #[test]
    fn reads_only_matching_bounded_png_bytes() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("images");
        std::fs::create_dir(&dir).unwrap();
        let bytes = [PNG_HEADER, b"example"].concat();
        let sha = format!("{:x}", Sha256::digest(&bytes));
        let file = dir.join(format!("{sha}.png"));
        std::fs::write(&file, &bytes).unwrap();
        assert_eq!(image(root.path(), &sha).unwrap(), bytes);
        std::fs::write(&file, [PNG_HEADER, b"different"].concat()).unwrap();
        assert_eq!(image(root.path(), &sha).unwrap_err(), "PRODUCT_IMAGE_INTEGRITY_MISMATCH");
        std::fs::write(&file, vec![0; MAX_IMAGE + 1]).unwrap();
        assert_eq!(image(root.path(), &sha).unwrap_err(), "PRODUCT_IMAGE_SIZE_INVALID");
    }
}
