//! Differences between two versions of a program file (`scripts/release/desktop-patches.py`).
//!
//! They are made from the general programs, before a website signs its copy. So the own file is first turned back into
//! the general one, then the new general one is made from it, and `Seal` puts the website's signature on that.
use std::io::Read;

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use sha2::{Digest, Sha256};

const MAGIC: &[u8] = b"YHCP\x01\0\0\0";
/// The largest program file is far below; a wrong length must not fill the memory.
const LIMIT: u64 = 256 * 1024 * 1024;

/// A general file: what signing changes in its header had the content `head` there.
#[derive(Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Form {
    pub sha256: String,
    pub size_bytes: u64,
    head: String,
}

#[derive(Clone, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Seal {
    head: String,
    tail: String,
}

#[derive(Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Patch {
    pub name: String,
    pub sha256: String,
    pub packed_bytes: u64,
    pub from: Form,
    pub to: Form,
    pub seal: Option<Seal>,
}

impl Patch {
    pub(crate) fn valid(&self) -> bool {
        [&self.sha256, &self.from.sha256, &self.to.sha256].iter().all(|hash| crate::portable::valid_hash(hash))
            && self.packed_bytes > 0 && [self.packed_bytes, self.from.size_bytes, self.to.size_bytes].iter().all(|size| *size <= LIMIT)
    }

    /// The new file, or None when anything does not fit. The caller compares it with the list of the website.
    pub(crate) fn apply(&self, own: Vec<u8>, patch: &[u8]) -> Option<Vec<u8>> {
        let old = self.from.of(own)?;
        let mut new = merge(&old, patch, self.to.size_bytes as usize)?;
        if digest(&new) != self.to.sha256 { return None }
        if let Some(seal) = &self.seal {
            write_header(&mut new, &decode_hex(&seal.head)?)?;
            new.extend(STANDARD.decode(&seal.tail).ok()?);
        }
        Some(new)
    }
}

impl Form {
    /// The general file inside `own`, which may carry a signature.
    pub(crate) fn of(&self, mut own: Vec<u8>) -> Option<Vec<u8>> {
        let size = self.size_bytes as usize;
        if own.len() < size { return None }
        if own.len() > size || digest(&own) != self.sha256 {
            own.truncate(size);
            write_header(&mut own, &decode_hex(&self.head)?)?;
            if digest(&own) != self.sha256 { return None }
        }
        Some(own)
    }
}

fn digest(bytes: &[u8]) -> String { format!("{:x}", Sha256::digest(bytes)) }

fn decode_hex(text: &str) -> Option<Vec<u8>> {
    if text.len() != 24 || !text.is_ascii() { return None }
    (0..12).map(|index| u8::from_str_radix(&text[index * 2..index * 2 + 2], 16).ok()).collect()
}

/// The two places that signing changes: the checksum, and where the signature lies.
fn write_header(program: &mut [u8], head: &[u8]) -> Option<()> {
    let start = u32::from_le_bytes(program.get(60..64)?.try_into().ok()?) as usize;
    let optional = start.checked_add(24)?;
    let kind = program.get(optional..optional.checked_add(2)?)?;
    let directory = optional.checked_add(if kind == [0x0b, 0x01] { 128 } else { 144 })?;
    program.get_mut(optional + 64..optional + 68)?.copy_from_slice(&head[..4]);
    program.get_mut(directory..directory.checked_add(8)?)?.copy_from_slice(&head[4..]);
    Some(())
}

fn merge(old: &[u8], patch: &[u8], size: usize) -> Option<Vec<u8>> {
    let mut rest = patch.strip_prefix(MAGIC)?;
    let mut lengths = [0usize; 3];
    for length in &mut lengths {
        let (number, next) = rest.split_first_chunk::<8>()?;
        *length = usize::try_from(u64::from_le_bytes(*number)).ok()?;
        rest = next;
    }
    let mut parts = Vec::new();
    for length in lengths {
        let (packed, next) = rest.split_at_checked(length)?;
        let mut part = Vec::new();
        flate2::read::DeflateDecoder::new(packed).take(LIMIT + 1).read_to_end(&mut part).ok()?;
        if part.len() as u64 > LIMIT { return None }
        parts.push(part);
        rest = next;
    }
    let [control, added, extra] = parts.try_into().ok()?;
    let (mut added, mut extra) = (&added[..], &extra[..]);
    if !rest.is_empty() || control.len() % 12 != 0 { return None }
    let count = control.len() / 12;
    let number = |index: usize| i64::from(i32::from_le_bytes(control[index * 4..index * 4 + 4].try_into().unwrap()));
    let (mut new, mut position) = (Vec::with_capacity(size), 0i64);
    for index in 0..count {
        let (add, copy) = (usize::try_from(number(index)).ok()?, usize::try_from(number(count + index)).ok()?);
        let from = usize::try_from(position).ok()?;
        let base = old.get(from..from.checked_add(add)?)?;
        let (difference, next) = added.split_at_checked(add)?;
        added = next;
        if new.len() + add + copy > size { return None }
        new.extend(base.iter().zip(difference).map(|(a, b)| a.wrapping_add(*b)));
        let (text, next) = extra.split_at_checked(copy)?;
        extra = next;
        new.extend_from_slice(text);
        position += add as i64 + number(2 * count + index);
    }
    (new.len() == size && added.is_empty() && extra.is_empty()).then_some(new)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    /// One difference: the first `same` bytes are the old ones, the rest is new.
    pub(crate) fn difference(same: usize, rest: &[u8]) -> Vec<u8> {
        let pack = |bytes: &[u8]| {
            let mut output = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
            output.write_all(bytes).unwrap();
            output.finish().unwrap()
        };
        let control: Vec<u8> = [same as i32, rest.len() as i32, 0].iter().flat_map(|value| value.to_le_bytes()).collect();
        let parts = [pack(&control), pack(&vec![0; same]), pack(rest)];
        [MAGIC.to_vec(), parts.iter().flat_map(|part| (part.len() as u64).to_le_bytes()).collect(), parts.concat()].concat()
    }

    pub(crate) fn form(bytes: &[u8]) -> Form {
        Form { sha256: digest(bytes), size_bytes: bytes.len() as u64, head: "00".repeat(12) }
    }

    fn program(text: &[u8]) -> Vec<u8> {
        let mut bytes = vec![0; 400];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[60] = 64;
        bytes[88..90].copy_from_slice(&[0x0b, 0x02]);
        bytes.extend(text);
        bytes
    }

    fn signed(mut bytes: Vec<u8>, signature: &[u8]) -> Vec<u8> {
        write_header(&mut bytes, &[7; 12]).unwrap();
        bytes.extend(signature);
        bytes
    }

    #[test]
    fn a_signed_program_becomes_the_new_signed_program() {
        let (old, new) = (program(b"old"), program(b"new and longer"));
        let data = difference(400, b"new and longer");
        let mut patch = Patch { name: "YHCPowerOS.exe".into(), sha256: digest(&data), packed_bytes: data.len() as u64, from: form(&old), to: form(&new),
            seal: Some(Seal { head: "07".repeat(12), tail: STANDARD.encode(b"site") }) };
        let expected = signed(new.clone(), b"site");
        assert!(patch.valid());
        // With a signature of this website, an earlier one, or none.
        for own in [signed(old.clone(), b"site"), signed(old.clone(), b"another signature"), old.clone()] {
            assert!(patch.apply(own, &data) == Some(expected.clone()));
        }
        assert!(patch.apply(program(b"odd"), &data).is_none());
        assert!(patch.apply(old.clone(), &data[..data.len() - 1]).is_none());
        assert!(patch.apply(old.clone(), &difference(400, b"something else")).is_none());
        assert!(patch.apply(old.clone(), &difference(5000, b"")).is_none());
        patch.seal = None;
        assert!(patch.apply(old, &data) == Some(new));
    }

    /// Made and checked by `desktop-patches.py` from two real versions; the files are not in the repository.
    #[test]
    fn real_programs() {
        let Some(folder) = std::env::var_os("YHC_PATCH_SAMPLE").map(std::path::PathBuf::from) else { return };
        let read = |name: &str| std::fs::read(folder.join(name)).unwrap();
        let mut row: serde_json::Value = serde_json::from_slice(&read("patch.json")).unwrap();
        row["seal"] = serde_json::Value::Null;
        let patch: Patch = serde_json::from_value(row).unwrap();
        assert!(patch.apply(read("old"), &read("patch")) == Some(read("new")));
    }
}
