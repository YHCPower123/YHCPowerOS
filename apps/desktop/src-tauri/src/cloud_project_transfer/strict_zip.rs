// Provenance: read-only ZIP qualification from 6d7f958; no archive controllers or commerce.
//! Raw central-directory qualification before zip 6 folds duplicate names.
use super::{BAD,bad};
use std::collections::BTreeSet;
pub(crate) struct Member {pub(crate) name:String,pub(crate) bytes:u64,pub(crate) header_start:u64,pub(crate) data_start:u64,pub(crate) compressed_size:u64}
fn read<const N:usize>(bytes:&[u8],at:usize)->Result<[u8;N],String>{
    bytes.get(at..at.checked_add(N).ok_or(BAD)?).ok_or(BAD)?.try_into().map_err(bad)
}
fn u16_at(b:&[u8],at:usize)->Result<u16,String>{Ok(u16::from_le_bytes(read(b,at)?))}
fn u32_at(b:&[u8],at:usize)->Result<u32,String>{Ok(u32::from_le_bytes(read(b,at)?))}
fn u64_at(b:&[u8],at:usize)->Result<u64,String>{Ok(u64::from_le_bytes(read(b,at)?))}
fn index(value:u64)->Result<usize,String>{usize::try_from(value).map_err(bad)}
fn compatible32(short:u32,long:u64)->bool{short==u32::MAX||short as u64==long}
fn compatible16(short:u16,long:u64)->bool{short==u16::MAX||short as u64==long}
fn zip64_extra(extra:&[u8])->Result<Option<&[u8]>,String>{
    let mut at=0;let mut zip64=None;
    while at<extra.len(){
        let kind=u16_at(extra,at)?;let length=u16_at(extra,at+2)? as usize;at=at.checked_add(4).ok_or(BAD)?;
        let end=at.checked_add(length).ok_or(BAD)?;let value=extra.get(at..end).ok_or(BAD)?;
        if kind==1{if zip64.replace(value).is_some(){return Err(BAD.into());}}
        at=end;
    }
    Ok(zip64)
}
fn wide_value(extra:Option<&[u8]>,cursor:&mut usize,ordinary:u32)->Result<u64,String>{
    if ordinary!=u32::MAX{return Ok(ordinary as u64);}
    let value=u64_at(extra.ok_or(BAD)?,*cursor)?;*cursor+=8;Ok(value)
}
pub(crate) fn members(bytes:&[u8])->Result<Vec<Member>,String>{
    if bytes.len()<22{return Err(BAD.into());}
    let low=bytes.len().saturating_sub(22+65535);
    let end=(low..=bytes.len()-22).rev().find(|&at|{
        bytes[at..at+4]==*b"PK\x05\x06"&&at+22+u16::from_le_bytes([bytes[at+20],bytes[at+21]]) as usize==bytes.len()
    }).ok_or(BAD)?;
    if u16_at(bytes,end+4)?!=0||u16_at(bytes,end+6)?!=0{return Err(BAD.into());}
    let on_disk=u16_at(bytes,end+8)?;let count32=u16_at(bytes,end+10)?;
    let size32=u32_at(bytes,end+12)?;let offset32=u32_at(bytes,end+16)?;
    let locator=end.checked_sub(20).filter(|&at|bytes[at..at+4]==*b"PK\x06\x07");
    let (count,size,offset,footer)=if let Some(locator)=locator{
        if u32_at(bytes,locator+4)?!=0||u32_at(bytes,locator+16)?!=1{return Err(BAD.into());}
        let start=index(u64_at(bytes,locator+8)?)?;
        if u32_at(bytes,start)?!=0x06064b50||u64_at(bytes,start+4)?<44||u32_at(bytes,start+16)?!=0||u32_at(bytes,start+20)?!=0{return Err(BAD.into());}
        let record_size=index(u64_at(bytes,start+4)?)?;
        let record_end=start.checked_add(12).and_then(|n|n.checked_add(record_size)).ok_or(BAD)?;
        if record_end!=locator{return Err(BAD.into());}
        let count=u64_at(bytes,start+32)?;let size=u64_at(bytes,start+40)?;let offset=u64_at(bytes,start+48)?;
        if u64_at(bytes,start+24)?!=count||!compatible16(on_disk,count)||!compatible16(count32,count)||!compatible32(size32,size)||!compatible32(offset32,offset){return Err(BAD.into());}
        (count,size,offset,start)
    }else{
        if count32==u16::MAX||size32==u32::MAX||offset32==u32::MAX||on_disk!=count32{return Err(BAD.into());}
        (count32 as u64,size32 as u64,offset32 as u64,end)
    };
    if count>20000||offset.checked_add(size)!=Some(footer as u64){return Err(BAD.into());}
    let central=index(offset)?;let mut at=central;let mut out=Vec::new();let mut names=BTreeSet::new();let mut physical=Vec::new();
    while at<footer{
        if footer-at<46||u32_at(bytes,at)?!=0x02014b50||u16_at(bytes,at+34)?!=0{return Err(BAD.into());}
        let length=u16_at(bytes,at+28)? as usize;let extra=u16_at(bytes,at+30)? as usize;let comment=u16_at(bytes,at+32)? as usize;
        let name_end=at.checked_add(46).and_then(|n|n.checked_add(length)).ok_or(BAD)?;
        let extra_end=name_end.checked_add(extra).ok_or(BAD)?;let next=extra_end.checked_add(comment).ok_or(BAD)?;
        if next>footer||length>240{return Err(BAD.into());}
        let name=std::str::from_utf8(bytes.get(at+46..name_end).ok_or(BAD)?).map_err(bad)?;
        crate::portable::safe_member(name).map_err(bad)?;
        if !names.insert(name.to_ascii_lowercase()){return Err(BAD.into());}
        let extended=zip64_extra(bytes.get(name_end..extra_end).ok_or(BAD)?)?;let mut cursor=0;
        let expanded=wide_value(extended,&mut cursor,u32_at(bytes,at+24)?)?;
        let compressed=wide_value(extended,&mut cursor,u32_at(bytes,at+20)?)?;
        let local=index(wide_value(extended,&mut cursor,u32_at(bytes,at+42)?)?)?;
        if extended.is_some_and(|data|data.len()!=cursor){return Err(BAD.into());}
        let flags=u16_at(bytes,at+8)?;let method=u16_at(bytes,at+10)?;let crc=u32_at(bytes,at+16)?;
        if flags&1!=0||local>=central||central-local<30||u32_at(bytes,local)?!=0x04034b50||u16_at(bytes,local+6)?!=flags||u16_at(bytes,local+8)?!=method{return Err(BAD.into());}
        let local_name=u16_at(bytes,local+26)? as usize;let local_extra=u16_at(bytes,local+28)? as usize;
        let local_name_end=local.checked_add(30).and_then(|n|n.checked_add(local_name)).ok_or(BAD)?;
        let data_start=local_name_end.checked_add(local_extra).ok_or(BAD)?;
        if data_start>central||bytes.get(local+30..local_name_end).ok_or(BAD)?!=name.as_bytes(){return Err(BAD.into());}
        let local64=zip64_extra(bytes.get(local_name_end..data_start).ok_or(BAD)?)?;let mut local_cursor=0;
        let local_expanded=wide_value(local64,&mut local_cursor,u32_at(bytes,local+22)?)?;
        let local_compressed=wide_value(local64,&mut local_cursor,u32_at(bytes,local+18)?)?;
        if local64.is_some_and(|data|data.len()!=local_cursor){return Err(BAD.into());}
        let data_end=data_start.checked_add(index(compressed)?).ok_or(BAD)?;if data_end>central{return Err(BAD.into());}
        let end=if flags&8==0{
            if u32_at(bytes,local+14)?!=crc||local_expanded!=expanded||local_compressed!=compressed{return Err(BAD.into());}data_end
        }else{
            if (u32_at(bytes,local+14)?!=0&&u32_at(bytes,local+14)?!=crc)||(local_expanded!=0&&local_expanded!=expanded)||(local_compressed!=0&&local_compressed!=compressed){return Err(BAD.into());}
            let signed=u32_at(bytes,data_end)?==0x08074b50;let descriptor=data_end.checked_add(if signed{4}else{0}).ok_or(BAD)?;
            if u32_at(bytes,descriptor)?!=crc{return Err(BAD.into());}
            let is64=local64.is_some()||compressed>=u32::MAX as u64||expanded>=u32::MAX as u64;
            let (actual_compressed,actual_expanded,size)=if is64{(u64_at(bytes,descriptor+4)?,u64_at(bytes,descriptor+12)?,20)}else{(u32_at(bytes,descriptor+4)? as u64,u32_at(bytes,descriptor+8)? as u64,12)};
            if actual_compressed!=compressed||actual_expanded!=expanded{return Err(BAD.into());}descriptor.checked_add(size).ok_or(BAD)?
        };
        if end>central{return Err(BAD.into());}physical.push((local,end));
        out.push(Member{name:name.into(),bytes:expanded,header_start:local as u64,data_start:data_start as u64,compressed_size:compressed});if out.len()>20000{return Err(BAD.into());}at=next;
    }
    if at!=footer||out.len() as u64!=count{return Err(BAD.into());}
    physical.sort_unstable();let mut previous=0;
    for (start,end) in physical{if start!=previous||end<start{return Err(BAD.into());}previous=end;}
    if previous!=central{return Err(BAD.into());}
    Ok(out)
}
