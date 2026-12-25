//! JSON answers of our own server. They are asked for compressed, and neither the bytes on the wire nor the
//! text that they unpack to may exceed the limit of the caller.
use std::io::Read;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum BodyError { Interrupted, TooLarge, Invalid }

pub(crate) fn compact(request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    request.header(reqwest::header::ACCEPT_ENCODING, "gzip")
}

pub(crate) async fn read(response: &mut reqwest::Response, limit: usize) -> Result<Vec<u8>, BodyError> {
    let gzip = match response.headers().get(reqwest::header::CONTENT_ENCODING).map(|value| value.as_bytes()) {
        None | Some(b"identity") => false,
        Some(b"gzip") => true,
        Some(_) => return Err(BodyError::Invalid),
    };
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| BodyError::Interrupted)? {
        if bytes.len().saturating_add(chunk.len()) > limit { return Err(BodyError::TooLarge); }
        bytes.extend_from_slice(&chunk);
    }
    if gzip { unpack(&bytes, limit) } else { Ok(bytes) }
}

fn unpack(bytes: &[u8], limit: usize) -> Result<Vec<u8>, BodyError> {
    let mut text = Vec::new();
    flate2::read::GzDecoder::new(bytes).take(limit as u64 + 1).read_to_end(&mut text).map_err(|_| BodyError::Invalid)?;
    if text.len() > limit { return Err(BodyError::TooLarge); }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn packed(text: &[u8]) -> Vec<u8> {
        let mut writer = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        writer.write_all(text).unwrap();
        writer.finish().unwrap()
    }

    #[test]
    fn a_compressed_answer_is_limited_by_what_it_unpacks_to() {
        let text = vec![b' '; 100_000];
        let bytes = packed(&text);
        assert!(bytes.len() < 1_000);
        assert_eq!(unpack(&bytes, 100_000), Ok(text));
        assert_eq!(unpack(&bytes, 99_999), Err(BodyError::TooLarge));
        assert_eq!(unpack(&bytes[..bytes.len() / 2], 100_000), Err(BodyError::Invalid));
        assert_eq!(unpack(b"{}", 100_000), Err(BodyError::Invalid));
    }
}
