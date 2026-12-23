//! A single read-only MQTT 3.1.1 subscription on a fixed loopback simulator.
//! Never accepts a URL, credentials, a topic or a command from the renderer.
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const TOPIC: &[u8] = b"\0\x11yhc/lab/telemetry";

fn receive(stream: &mut TcpStream, mut want: &mut [u8], end: Instant) -> Result<(), &'static str> {
    while !want.is_empty() {
        let left = end
            .checked_duration_since(Instant::now())
            .ok_or("timeout")?;
        stream.set_read_timeout(Some(left)).map_err(|_| "timeout")?;
        let n = stream.read(want).map_err(|_| "receive")?;
        if n == 0 {
            return Err("incomplete");
        }
        want = &mut want[n..];
    }
    Ok(())
}

fn extract(frame: &[u8]) -> Result<String, &'static str> {
    let body = frame.strip_prefix(TOPIC).ok_or("topic")?;
    if body.is_empty() || body.len() > 108 {
        return Err("payload");
    }
    String::from_utf8(body.to_vec()).map_err(|_| "encoding")
}

pub(crate) fn sample() -> Result<String, &'static str> {
    let target = SocketAddr::from((Ipv4Addr::LOCALHOST, 15584));
    let mut stream = TcpStream::connect_timeout(&target, Duration::from_millis(600))
        .map_err(|_| "lab offline")?;
    let end = Instant::now() + Duration::from_millis(4000);
    stream
        .set_write_timeout(Some(Duration::from_millis(500)))
        .map_err(|_| "timeout")?;
    let salt = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "clock")?
        .as_nanos() as u64;
    let mut connect = b"\x10\x1f\0\x04MQTT\x04\x02\0\x0f\0\x13".to_vec();
    connect.extend_from_slice(format!("YHC{salt:016x}").as_bytes());
    stream.write_all(&connect).map_err(|_| "connect")?;
    let mut ack = [0; 4];
    receive(&mut stream, &mut ack, end)?;
    if ack != [32, 2, 0, 0] {
        return Err("connack");
    }
    let mut sub = b"\x82\x16\0\x01".to_vec();
    sub.extend_from_slice(TOPIC);
    sub.push(0);
    stream.write_all(&sub).map_err(|_| "subscribe")?;
    let mut confirm = [0; 5];
    receive(&mut stream, &mut confirm, end)?;
    if confirm != [144, 3, 0, 1, 0] {
        return Err("suback");
    }
    let mut header = [0; 2];
    receive(&mut stream, &mut header, end)?;
    // This narrow simulation contract permits one short, live QoS 0 publication.
    if header[0] != 48 || header[1] >= 128 {
        return Err("not live lab data");
    }
    let mut data = vec![0; usize::from(header[1])];
    receive(&mut stream, &mut data, end)?;
    let _ = stream.write_all(&[224, 0]);
    extract(&data)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_topic_and_size() {
        assert!(extract(b"").is_err());
        assert!(extract(TOPIC).is_err());
        assert!(extract(b"\0\x11yhc/lab/telemetrx{}").is_err());
        assert!(extract(&[TOPIC, &[65u8; 109]].concat()).is_err());
        assert_eq!(extract(&[TOPIC, b"{}"].concat()).unwrap(), "{}");
    }
}
