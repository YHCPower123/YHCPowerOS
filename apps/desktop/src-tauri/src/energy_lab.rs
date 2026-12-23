//! Fixed lab endpoint only. No arbitrary addresses, site writes or generic TCP bridge.
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::{Duration, Instant};

pub(crate) fn read_inputs(probe: bool) -> Result<Vec<u16>, &'static str> {
    let target = SocketAddr::from((Ipv4Addr::LOCALHOST, 15502));
    let count = if probe { 4u8 } else { 42u8 };
    let mut stream = TcpStream::connect_timeout(&target, Duration::from_millis(600))
        .map_err(|_| "lab unavailable")?;
    let request = [0x59, 1, 0, 0, 0, 6, 61, 4, 0, 0, 0, count];
    stream
        .set_write_timeout(Some(Duration::from_millis(500)))
        .map_err(|_| "timeout")?;
    stream.write_all(&request).map_err(|_| "lab unavailable")?;
    let mut data = vec![0; 9 + 2 * usize::from(count)];
    let deadline = Instant::now() + Duration::from_millis(1500);
    let mut filled = 0;
    while filled < data.len() {
        let left = deadline
            .checked_duration_since(Instant::now())
            .ok_or("timeout")?;
        stream.set_read_timeout(Some(left)).map_err(|_| "timeout")?;
        let n = stream
            .read(&mut data[filled..])
            .map_err(|_| "read failed")?;
        if n == 0 {
            return Err("incomplete");
        }
        filled += n;
    }
    decode(&data, count)
}

fn decode(data: &[u8], count: u8) -> Result<Vec<u16>, &'static str> {
    if data.len() != 9 + 2 * usize::from(count)
        || data[..9] != [0x59, 1, 0, 0, 0, 3 + count * 2, 61, 4, count * 2]
        || data.get(9..13) != Some(&[0x59, 0x48, 0, 1][..])
    {
        return Err("unexpected lab response");
    }
    Ok(data[9..]
        .chunks_exact(2)
        .map(|p| u16::from_be_bytes([p[0], p[1]]))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_complete_identified_lab_responses() {
        let data = [0x59, 1, 0, 0, 0, 11, 61, 4, 8, 0x59, 0x48, 0, 1, 0, 2, 0, 3];
        assert_eq!(decode(&data, 4).unwrap(), [0x5948, 1, 2, 3]);
        assert!(decode(&data[..16], 4).is_err());
        for i in 0..13 {
            let mut wrong = data;
            wrong[i] += 1;
            assert!(decode(&wrong, 4).is_err());
        }
    }
}
