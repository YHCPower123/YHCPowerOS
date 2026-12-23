//! Lossless physical archive container. Business schemas, numbers and hashes are unchanged.
use std::collections::{BTreeMap,HashMap,HashSet};
use std::io::{Read,Write};
use serde::{Deserialize,Serialize};
use serde_json::Value;
use base64::{Engine as _,engine::general_purpose::STANDARD};
use sha2::{Digest,Sha256};
const FORMAT:&str="YHC_PROJECT_ARCHIVE_PACK_V1";
const FORMAT_V2:&str="YHC_PROJECT_ARCHIVE_PACK_V2";
const PROJECTION_LIMIT:usize=16*1024;
const LIMIT:usize=256*1024*1024;
const MIN_PACK:usize=256*1024;
const TREE_BLOCK:usize=8192;
fn bad()->String{"PROJECT_ARCHIVE_CORRUPT".into()}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct Container{storage_format:String,logical_sha256:String,logical_bytes:usize,root:Node,blocks:BTreeMap<String,Block>,#[serde(default,skip_serializing_if="Option::is_none")]display_projection:Option<Value>}
#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
pub(crate) struct Block{pub(crate) encoding:String,pub(crate) decoded_bytes:usize,pub(crate) data:Payload}
/// Compressed block bytes. Base64 is only how they are written in JSON, so
/// reading, comparing and storing a block never has to convert them.
#[derive(Clone,PartialEq,Eq)]
pub(crate) struct Payload(std::sync::Arc<[u8]>);
impl From<Vec<u8>> for Payload{fn from(bytes:Vec<u8>)->Self{Self(bytes.into())}}
impl std::ops::Deref for Payload{type Target=[u8];fn deref(&self)->&[u8]{&self.0}}
impl Serialize for Payload{fn serialize<S:serde::Serializer>(&self,out:S)->Result<S::Ok,S::Error>{out.serialize_str(&STANDARD.encode(&self.0))}}
impl<'de> Deserialize<'de> for Payload{fn deserialize<D:serde::Deserializer<'de>>(input:D)->Result<Self,D::Error>{
 STANDARD.decode(String::deserialize(input)?).map(Self::from).map_err(serde::de::Error::custom)
}}
#[derive(Clone,Serialize,Deserialize)]
enum Node{#[serde(rename="v")]Scalar(Value),#[serde(rename="a")]Array(Vec<Node>),#[serde(rename="o")]Object(BTreeMap<String,Node>),#[serde(rename="r")]Reference(String)}
fn block_hash(encoding:&str,bytes:&[u8])->String{let mut hash=Sha256::new();hash.update(encoding.as_bytes());hash.update([0]);hash.update(bytes);format!("{:x}",hash.finalize())}
/// Runs independent CPU work on a few threads and keeps the input order.
pub(crate) fn parallel<T:Sync,R:Send>(items:&[T],work:impl Fn(&T)->R+Sync)->Vec<R>{
 let workers=std::thread::available_parallelism().map_or(1,|n|n.get()).min(6).min(items.len());
 if workers<2{return items.iter().map(work).collect();}
 let next=std::sync::atomic::AtomicUsize::new(0);
 let mut rows=std::thread::scope(|scope|{
  let threads=(0..workers).map(|_|scope.spawn(||{
   let mut rows=Vec::new();
   loop{let i=next.fetch_add(1,std::sync::atomic::Ordering::Relaxed);let Some(item)=items.get(i)else{return rows;};rows.push((i,work(item)));}
  })).collect::<Vec<_>>();
  threads.into_iter().flat_map(|t|t.join().unwrap_or_else(|e|std::panic::resume_unwind(e))).collect::<Vec<_>>()
 });
 rows.sort_unstable_by_key(|(i,_)|*i);rows.into_iter().map(|(_,row)|row).collect()
}
/// One logical JSON value. Members that are already owned elsewhere stay shared
/// instead of being copied into a second complete value.
pub(crate) enum Tree<'a>{Value(&'a Value),Object(BTreeMap<&'a str,Tree<'a>>)}
impl Serialize for Tree<'_>{fn serialize<S:serde::Serializer>(&self,out:S)->Result<S::Ok,S::Error>{match self{Tree::Value(v)=>v.serialize(out),Tree::Object(o)=>o.serialize(out)}}}
fn plain(value:&Value)->bool{!value.is_array()&&!value.is_object()}
/// Only plain values, or rows of plain values that all have the same names.
fn flat(rows:&[Value])->bool{
 if rows.iter().all(plain){return true;}
 rows.first().and_then(Value::as_object).filter(|o|!o.is_empty()).is_some_and(|first|rows.iter().all(|v|v.as_object().is_some_and(|o|o.keys().eq(first.keys())&&o.values().all(plain))))
}
/// The stored form of a long array of plain values or of equal flat rows.
fn leaf(rows:&[Value])->Result<Option<(&'static str,Vec<u8>)>,String>{
 if rows.iter().all(plain){return Ok(Some(("json-array-v1",serde_json::to_vec(rows).map_err(|_|bad())?)));}
 if !flat(rows){return Ok(None);}let Some(first)=rows.first().and_then(Value::as_object)else{return Ok(None)};
 let data=rows.iter().map(|v|v.as_object().map(|o|o.values().collect::<Vec<_>>())).collect::<Vec<_>>();
 Ok(Some(("columns-v1",serde_json::to_vec(&(first.keys().collect::<Vec<_>>(),data)).map_err(|_|bad())?)))
}
fn deflate(bytes:&[u8])->Result<Payload,String>{
 let mut zipped=flate2::write::DeflateEncoder::new(Vec::new(),flate2::Compression::fast());zipped.write_all(bytes).map_err(|_|bad())?;
 Ok(zipped.finish().map_err(|_|bad())?.into())
}
/// One raw deflate stream whose sections were compressed side by side.
pub(crate) fn deflate_sections(bytes:&[u8])->Result<Vec<u8>,String>{
 let sections=bytes.chunks(1<<20).collect::<Vec<_>>();let last=sections.len().saturating_sub(1);
 let packed=parallel(&sections.iter().enumerate().collect::<Vec<_>>(),|(i,section)|{
  let mut out=Vec::with_capacity(section.len()/4+64);let mut zip=flate2::Compress::new(flate2::Compression::fast(),false);
  let flush=if *i==last{flate2::FlushCompress::Finish}else{flate2::FlushCompress::Sync};
  loop{
   let read=zip.total_in() as usize;let status=zip.compress_vec(&section[read..],&mut out,flush).map_err(|_|bad())?;
   // A full output buffer means that more may follow, also after all input was read.
   if status==flate2::Status::StreamEnd||*i!=last&&zip.total_in() as usize==section.len()&&out.len()<out.capacity(){return Ok::<_,String>(out);}
   out.reserve(section.len()/4+64);
  }
 });
 let mut all=Vec::new();for part in packed{all.extend(part?);}Ok(all)
}
fn stored_block(encoding:&str,bytes:&[u8],stored:Option<Block>)->Result<Block,String>{
 if let Some(block)=stored{if block.encoding!=encoding||block.decoded_bytes!=bytes.len()||inflate(&block)?!=bytes{return Err(bad());}return Ok(block);}
 if bytes.len()>LIMIT{return Err(bad());}
 Ok(Block{encoding:encoding.into(),decoded_bytes:bytes.len(),data:deflate(bytes)?})
}
type Lookup<'a>=&'a dyn Fn(&str)->Result<Option<Block>,String>;
/// Describes a value by nodes and unpacked blocks. It never touches storage, so
/// separate parts of one value can be described side by side.
#[derive(Default)]
struct Encoder{blocks:BTreeMap<String,(&'static str,Vec<u8>)>}
impl Encoder{
 fn block(&mut self,encoding:&'static str,bytes:Vec<u8>)->Node{let key=block_hash(encoding,&bytes);self.blocks.entry(key.clone()).or_insert((encoding,bytes));Node::Reference(key)}
 fn branch(&mut self,node:Node,depth:usize)->Result<Node,String>{
  let raw=serde_json::to_vec(&node).map_err(|_|bad())?;Ok(if depth>0&&raw.len()>=TREE_BLOCK{self.block("tree-v1",raw)}else{node})
 }
 fn node(&mut self,value:&Value,depth:usize)->Result<Node,String>{
  if depth>64{return Err(bad());}
  if let Value::Array(rows)=value{if rows.len()>=32{if let Some((encoding,bytes))=leaf(rows)?{return Ok(self.block(encoding,bytes));}}}
  match value{
   Value::Array(v)=>{let node=Node::Array(self.rows(v,depth+1)?);self.branch(node,depth)},
   Value::Object(v)=>{let node=Node::Object(v.iter().map(|(k,v)|Ok((k.clone(),self.node(v,depth+1)?))).collect::<Result<_,String>>()?);self.branch(node,depth)},
   _=>Ok(Node::Scalar(value.clone()))
  }
 }
 fn rows(&mut self,rows:&[Value],depth:usize)->Result<Vec<Node>,String>{rows.iter().map(|v|self.node(v,depth)).collect()}
 fn join(&mut self,outline:&Outline<'_>,depth:usize,parts:&mut impl Iterator<Item=Vec<Node>>)->Result<Node,String>{
  match outline{
   Outline::Value=>parts.next().and_then(|mut nodes|nodes.pop()).ok_or_else(bad),
   Outline::Rows(count)=>{let mut rows=Vec::new();for _ in 0..*count{rows.append(&mut parts.next().ok_or_else(bad)?);}self.branch(Node::Array(rows),depth)},
   Outline::Object(o)=>{let mut node=BTreeMap::new();for(k,v)in o{node.insert((*k).to_owned(),self.join(v,depth+1,parts)?);}self.branch(Node::Object(node),depth)}
  }
 }
}
// The upper objects of an archive only hold its records. Whatever lies below
// them, and every run of rows in a long table there, is one independent part.
const SPLIT_DEPTH:usize=6;
const SPLIT_ROWS:usize=512;
enum Outline<'a>{Value,Rows(usize),Object(Vec<(&'a str,Outline<'a>)>)}
enum EncodePart<'a>{Value(&'a Value,usize),Rows(&'a [Value],usize)}
fn outline<'a>(tree:&'a Tree<'a>,depth:usize,parts:&mut Vec<EncodePart<'a>>)->Outline<'a>{
 match tree{
  Tree::Object(o)=>Outline::Object(o.iter().map(|(k,v)|(*k,outline(v,depth+1,parts))).collect()),
  Tree::Value(Value::Object(o))if depth<SPLIT_DEPTH=>Outline::Object(o.iter().map(|(k,v)|(k.as_str(),outline_value(v,depth+1,parts))).collect()),
  Tree::Value(value)=>outline_value(value,depth,parts)
 }
}
fn outline_value<'a>(value:&'a Value,depth:usize,parts:&mut Vec<EncodePart<'a>>)->Outline<'a>{
 if depth<SPLIT_DEPTH{match value{
  Value::Object(o)=>return Outline::Object(o.iter().map(|(k,v)|(k.as_str(),outline_value(v,depth+1,parts))).collect()),
  // Flat tables stay whole: they become one block of columns.
  Value::Array(rows)if rows.len()>SPLIT_ROWS&&!flat(rows)=>{let before=parts.len();parts.extend(rows.chunks(SPLIT_ROWS).map(|rows|EncodePart::Rows(rows,depth+1)));return Outline::Rows(parts.len()-before);},_=>{}
 }}
 parts.push(EncodePart::Value(value,depth));Outline::Value
}
/// Encodes one value. Blocks that are already stored are compared and reused.
fn encode_tree(tree:&Tree<'_>,lookup:Option<Lookup<'_>>)->Result<(Node,BTreeMap<String,Block>),String>{
 let clock=std::time::Instant::now();let ms=||clock.elapsed().as_secs_f64()*1000.;
 let mut parts=Vec::new();let outline=outline(tree,0,&mut parts);
 let rows=parallel(&parts,|part|{let mut encoder=Encoder::default();
  let nodes=match part{EncodePart::Value(value,depth)=>vec![encoder.node(value,*depth)?],EncodePart::Rows(rows,depth)=>encoder.rows(rows,*depth)?};Ok::<_,String>((nodes,encoder.blocks))});
 let mut encoder=Encoder::default();let mut nodes=Vec::new();
 for row in rows{let (part,blocks)=row?;nodes.push(part);encoder.blocks.extend(blocks);}
 let mut nodes=nodes.into_iter();let root=encoder.join(&outline,0,&mut nodes)?;
 if encoder.blocks.len()>16384{return Err(bad());}
 let described_ms=ms();
 let pending=encoder.blocks.into_iter().map(|(key,(encoding,bytes))|{let stored=match lookup{Some(lookup)=>lookup(&key)?,None=>None};Ok((key,encoding,bytes,stored))}).collect::<Result<Vec<_>,String>>()?;
 let read_ms=ms();
 let blocks=parallel(&pending,|(_,encoding,bytes,stored)|stored_block(encoding,bytes,stored.clone()));
 let blocks=pending.into_iter().zip(blocks).map(|((key,..),block)|Ok((key,block?))).collect::<Result<_,String>>()?;
 crate::coupled_resident::trace_timing("archive_pack",0,"blocks",serde_json::json!({"parts":parts.len(),"describeMs":described_ms,"readStoredMs":read_ms-described_ms,"compareOrPackMs":ms()-read_ms}));
 Ok((root,blocks))
}
pub(crate) fn encode(value:&Value)->Result<String,String>{encode_projection(value,None)}
fn encode_projection(value:&Value,projection:Option<Value>)->Result<String,String>{let logical=serde_json::to_vec(value).map_err(|_|bad())?;encode_projection_bytes(value,projection,&logical)}
fn encode_projection_bytes(value:&Value,projection:Option<Value>,logical:&[u8])->Result<String,String>{
 if projection.as_ref().is_some_and(|v|serde_json::to_vec(v).map_or(true,|b|b.len()>PROJECTION_LIMIT)){return Err(bad());}
 if logical.len()>LIMIT{return Err(bad());}
 if logical.len()<MIN_PACK&&projection.is_none(){return String::from_utf8(logical.to_vec()).map_err(|_|bad());}
 let (root,blocks)=encode_tree(&Tree::Value(value),None)?;
 let container=Container{storage_format:if projection.is_some(){FORMAT_V2}else{FORMAT}.into(),display_projection:projection,logical_sha256:crate::portable::digest(&logical),logical_bytes:logical.len(),root,blocks};
 serde_json::to_string(&container).map_err(|_|bad())
}
// Expensive packing runs before the Repository write transaction. Only the
// committed timestamp and its original-byte hash segment are completed inside it.
pub(crate) struct PreparedSave{encoded:String,marker:String,prefix:Sha256,suffix:Vec<u8>,logical_bytes:usize,logical_sha:String,packed:bool}
pub(crate) fn prepare_save(value:Value)->Result<PreparedSave,String>{prepare_save_projection(value,None)}
pub(crate) fn prepare_save_projection(mut value:Value,projection:Option<Value>)->Result<PreparedSave,String>{
 let with_projection=projection.is_some();
 let marker=uuid::Uuid::new_v4().to_string();let object=value.as_object_mut().ok_or_else(bad)?;object.insert("createdAt".into(),Value::String(marker.clone()));
 let logical=serde_json::to_vec(&value).map_err(|_|bad())?;let quoted=serde_json::to_vec(&marker).map_err(|_|bad())?;
 let hits=logical.windows(quoted.len()).enumerate().filter(|(_,v)|*v==quoted.as_slice()).map(|(i,_)|i).collect::<Vec<_>>();if hits.len()!=1{return Err(bad());}
 let offset=hits[0];let mut prefix=Sha256::new();prefix.update(&logical[..offset]);let suffix=logical[offset+quoted.len()..].to_vec();
 let encoded=encode_projection_bytes(&value,projection,&logical)?;if encoded.matches(&format!("\"{marker}\"")).count()!=1{return Err(bad());}
 Ok(PreparedSave{encoded,marker,prefix,suffix,logical_bytes:logical.len(),logical_sha:crate::portable::digest(&logical),packed:with_projection||logical.len()>=MIN_PACK})
}
impl PreparedSave{
 pub(crate) fn finish(self,created_at:&str)->Result<String,String>{
  let quoted=serde_json::to_string(created_at).map_err(|_|bad())?;let marker=serde_json::to_string(&self.marker).map_err(|_|bad())?;
  let mut raw=self.encoded.replace(&marker,&quoted);
  if self.packed{
   let mut hash=self.prefix;hash.update(quoted.as_bytes());hash.update(&self.suffix);let hash=format!("{:x}",hash.finalize());
   let old_hash=format!("\"logicalSha256\":\"{}\"",self.logical_sha);let old_length=format!("\"logicalBytes\":{}",self.logical_bytes);
   if raw.matches(&old_hash).count()!=1||raw.matches(&old_length).count()!=1{return Err(bad());}
   raw=raw.replace(&old_hash,&format!("\"logicalSha256\":\"{hash}\""));raw=raw.replace(&old_length,&format!("\"logicalBytes\":{}",self.logical_bytes-marker.len()+quoted.len()));
  }Ok(raw)
 }
}

// Reconstruct canonical JSON into a bounded byte buffer, then parse it once.
// Shared arrays stay byte buffers during reconstruction: no repeated Value clones.
struct JsonBuffer{bytes:Vec<u8>,limit:usize}
impl Write for JsonBuffer{
 fn write(&mut self,bytes:&[u8])->std::io::Result<usize>{if bytes.len()>self.limit.saturating_sub(self.bytes.len()){return Err(std::io::Error::other("archive output limit"));}self.bytes.extend_from_slice(bytes);Ok(bytes.len())}
 fn flush(&mut self)->std::io::Result<()>{Ok(())}
}
impl JsonBuffer{
 fn put(&mut self,bytes:&[u8])->Result<(),String>{self.write_all(bytes).map_err(|_|bad())}
 fn value(&mut self,value:&Value)->Result<(),String>{serde_json::to_writer(self,value).map_err(|_|bad())}
}
// Decode reuse is private to one authenticated immutable manifest reader.
// Canonical vectors are bounded separately and never outlive that page read.
#[derive(Default)]
struct DecodedVectorCache{values:std::cell::RefCell<HashMap<String,std::sync::Arc<Vec<u8>>>>,bytes:std::cell::Cell<usize>}
impl DecodedVectorCache{
 fn get(&self,id:&str)->Option<std::sync::Arc<Vec<u8>>>{self.values.borrow().get(id).cloned()}
 fn insert(&self,id:&str,value:std::sync::Arc<Vec<u8>>){if self.values.borrow().contains_key(id)||value.len()>LIMIT.saturating_sub(self.bytes.get()){return;}self.bytes.set(self.bytes.get()+value.len());self.values.borrow_mut().insert(id.into(),value);}
}
fn leaf_json(encoding:&str,raw:&[u8],limit:usize)->Result<Vec<u8>,String>{
 let mut leaf=JsonBuffer{bytes:Vec::new(),limit};
 match encoding{
  "json-array-v1"=>{let v:Value=serde_json::from_slice(raw).map_err(|_|bad())?;if !v.as_array().is_some_and(|a|a.iter().all(|v|!v.is_array()&&!v.is_object())){return Err(bad());}leaf.value(&v)?;},
  "columns-v1"=>{
   let (keys,rows):(Vec<String>,Vec<Vec<Value>>)=serde_json::from_slice(raw).map_err(|_|bad())?;
   if keys.is_empty()||keys.len()>1024||!keys.windows(2).all(|w|w[0]<w[1]){return Err(bad());}
   let keys=keys.iter().map(|k|{let mut raw=serde_json::to_vec(k).map_err(|_|bad())?;raw.push(b':');Ok(raw)}).collect::<Result<Vec<_>,String>>()?;
   leaf.put(b"[")?;for(i,row)in rows.into_iter().enumerate(){if row.len()!=keys.len()||row.iter().any(|v|v.is_array()||v.is_object()){return Err(bad());}if i>0{leaf.put(b",")?;}leaf.put(b"{")?;for(j,(key,v))in keys.iter().zip(row).enumerate(){if j>0{leaf.put(b",")?;}leaf.put(key)?;leaf.value(&v)?;}leaf.put(b"}")?;}leaf.put(b"]")?;
  },_=>return Err(bad())
 }
 Ok(leaf.bytes)
}
struct Decoder<'a>{blocks:&'a BTreeMap<String,Block>,authenticated:Option<&'a BTreeMap<String,std::sync::Arc<AuthenticatedPathBlock>>>,shared_vectors:Option<&'a DecodedVectorCache>,active:HashSet<String>,used:HashSet<String>,vectors:HashMap<String,std::sync::Arc<Vec<u8>>>,nodes:usize,bytes:usize}
impl Decoder<'_>{
 fn node(&mut self,node:Node,depth:usize,out:&mut JsonBuffer)->Result<(),String>{
  if depth>64||self.nodes==0{return Err(bad());}self.nodes-=1;
  match node{
   Node::Scalar(v)if !v.is_array()&&!v.is_object()=>out.value(&v),Node::Scalar(_)=>Err(bad()),
   Node::Array(v)=>{out.put(b"[")?;for(i,v)in v.into_iter().enumerate(){if i>0{out.put(b",")?;}self.node(v,depth+1,out)?;}out.put(b"]")},
   Node::Object(v)=>{out.put(b"{")?;for(i,(k,v))in v.into_iter().enumerate(){if i>0{out.put(b",")?;}serde_json::to_writer(&mut *out,&k).map_err(|_|bad())?;out.put(b":")?;self.node(v,depth+1,out)?;}out.put(b"}")},
   Node::Reference(id)=>self.block(&id,depth+1,out)
  }
 }
 /// Follows the upper objects only and leaves everything below as separate parts.
 fn split(&mut self,node:Node,depth:usize,parts:&mut DecodeParts)->Result<Shape,String>{
  if depth>64||self.nodes==0{return Err(bad());}
  match node{
   Node::Object(o)if depth<SPLIT_DEPTH*2=>{self.nodes-=1;
    parts.text(b"{");let mut shape=Vec::new();
    for(i,(k,v))in o.into_iter().enumerate(){if i>0{parts.text(b",");}parts.text(&serde_json::to_vec(&k).map_err(|_|bad())?);parts.text(b":");shape.push((k,self.split(v,depth+1,parts)?));}
    parts.text(b"}");Ok(Shape::Object(shape))
   }
   Node::Array(rows)if rows.len()>SPLIT_ROWS=>{
    parts.text(b"[");let mut rows=rows.into_iter().peekable();let mut count=0;
    while rows.peek().is_some(){if count>0{parts.text(b",");}count+=1;parts.part(Node::Array(rows.by_ref().take(SPLIT_ROWS).collect()),depth,true);}
    parts.text(b"]");Ok(Shape::Rows(count))
   }
   Node::Reference(id)=>match self.authenticated.and_then(|blocks|blocks.get(&id)).cloned(){
    Some(tree)=>{
     if self.blocks.get(&id).is_none_or(|b|b.decoded_bytes>self.bytes)||!self.active.insert(id.clone()){return Err(bad());}
     self.nodes-=1;self.bytes-=tree.bytes.len();self.used.insert(id.clone());
     let shape=self.split(serde_json::from_slice(&tree.bytes).map_err(|_|bad())?,depth+1,parts)?;self.active.remove(&id);Ok(shape)
    }
    None=>{parts.part(Node::Reference(id),depth,false);Ok(Shape::Value)}
   },
   node=>{parts.part(node,depth,false);Ok(Shape::Value)}
  }
 }
 fn block(&mut self,id:&str,depth:usize,out:&mut JsonBuffer)->Result<(),String>{
  if depth>64||!crate::portable::valid_hash(id)||!self.active.insert(id.into()){return Err(bad());}
  self.used.insert(id.into());if let Some(bytes)=self.vectors.get(id){out.put(bytes)?;self.active.remove(id);return Ok(());}
  let block=self.blocks.get(id).ok_or_else(bad)?;
  if block.decoded_bytes>LIMIT||block.decoded_bytes>self.bytes{return Err(bad());}self.bytes-=block.decoded_bytes;
  if let Some(bytes)=self.shared_vectors.and_then(|cache|cache.get(id)){out.put(&bytes)?;self.vectors.insert(id.into(),bytes);self.active.remove(id);return Ok(());}
  let owned_raw;
  let raw=if let Some(checked)=self.authenticated.and_then(|blocks|blocks.get(id)){
   if checked.block.encoding!=block.encoding||checked.block.decoded_bytes!=block.decoded_bytes||checked.block.data!=block.data{return Err(bad());}
   checked.bytes.as_slice()
  }else{owned_raw=block_bytes(id,block)?;owned_raw.as_slice()};
  if block.encoding=="tree-v1"{let node:Node=serde_json::from_slice(&raw).map_err(|_|bad())?;self.node(node,depth+1,out)?;}
  else{
   let leaf=leaf_json(&block.encoding,raw,out.limit.saturating_sub(out.bytes.len()))?;
   out.put(&leaf)?;let bytes=std::sync::Arc::new(leaf);if let Some(cache)=self.shared_vectors{cache.insert(id,bytes.clone());}self.vectors.insert(id.into(),bytes);
  }
  self.active.remove(id);Ok(())
 }
}
pub(crate) fn decode(raw:&str)->Result<Value,String>{
 if raw.len()>LIMIT{return Err(bad());}
 let value:Value=serde_json::from_str(raw).map_err(|_|bad())?;
 if value.get("storageFormat").is_none(){return Ok(value);}
 let container:Container=serde_json::from_value(value).map_err(|_|bad())?;
 decode_container(container)
}
fn decode_container(container:Container)->Result<Value,String>{
 if !matches!(container.storage_format.as_str(),FORMAT|FORMAT_V2)||container.storage_format==FORMAT&&container.display_projection.is_some()||container.storage_format==FORMAT_V2&&container.display_projection.is_none()||container.display_projection.as_ref().is_some_and(|v|serde_json::to_vec(v).map_or(true,|b|b.len()>PROJECTION_LIMIT))||container.logical_bytes>LIMIT||container.logical_bytes==0||!crate::portable::valid_hash(&container.logical_sha256)||container.blocks.len()>16384{return Err(bad());}
 // Every block is checked on its own before anything is put together.
 let clock=std::time::Instant::now();let ms=||clock.elapsed().as_secs_f64()*1000.;
 let ids=container.blocks.iter().collect::<Vec<_>>();
 let checked=parallel(&ids,|(id,block)|{let bytes=block_bytes(id,block)?;Ok::<_,String>(if block.encoding=="tree-v1"{(None,bytes)}else{(Some(leaf_json(&block.encoding,&bytes,LIMIT)?),Vec::new())})});
 let mut vectors=HashMap::new();let mut trees=BTreeMap::new();
 for((id,block),row)in ids.iter().zip(checked){let (vector,bytes)=row?;
  if let Some(vector)=vector{vectors.insert((*id).clone(),std::sync::Arc::new(vector));}
  else{trees.insert((*id).clone(),std::sync::Arc::new(AuthenticatedPathBlock{block:(*block).clone(),bytes}));}
 }
 let blocks_ms=ms();let limit=container.logical_bytes;
 let decoder=||Decoder{blocks:&container.blocks,authenticated:Some(&trees),shared_vectors:None,active:HashSet::new(),used:HashSet::new(),vectors:vectors.clone(),nodes:5_000_000,bytes:LIMIT*3};
 let mut upper=decoder();let mut parts=DecodeParts::default();let shape=upper.split(container.root,0,&mut parts)?;
 let total=std::sync::atomic::AtomicUsize::new(0);
 let rows=parallel(&parts.nodes,|(node,depth)|{
  if total.load(std::sync::atomic::Ordering::Relaxed)>limit{return Err(bad());}
  let mut decoder=decoder();let mut out=JsonBuffer{bytes:Vec::new(),limit:limit+2};decoder.node(node.clone(),*depth,&mut out)?;
  total.fetch_add(out.bytes.len(),std::sync::atomic::Ordering::Relaxed);
  let value=serde_json::from_slice::<Value>(&out.bytes).map_err(|_|bad())?;Ok::<_,String>((out.bytes,value,decoder.used))
 }).into_iter().collect::<Result<Vec<_>,_>>()?;
 let parts_ms=ms();
 // The original hash covers the complete text, in its original order.
 let mut hash=Sha256::new();let mut length=0;let mut used=upper.used;
 for segment in &parts.segments{let bytes=match segment{Segment::Text(text)=>text.as_slice(),Segment::Part(i)=>&rows[*i].0,Segment::Rows(i)=>{let bytes=&rows[*i].0;&bytes[1..bytes.len()-1]}};length+=bytes.len();hash.update(bytes);}
 let mut values=Vec::with_capacity(rows.len());for(_,value,part)in rows{values.push(value);used.extend(part);}
 if used.len()!=container.blocks.len()||length!=limit||format!("{:x}",hash.finalize())!=container.logical_sha256{return Err(bad());}
 let mut values=values.into_iter();let value=shape.fill(&mut values)?;if values.next().is_some(){return Err(bad());}
 crate::coupled_resident::trace_timing("archive_read",0,"container",serde_json::json!({"blocksMs":blocks_ms,"partsMs":parts_ms-blocks_ms,"hashMs":ms()-parts_ms,"parts":parts.nodes.len(),"logicalBytes":limit}));
 Ok(value)
}
enum Segment{Text(Vec<u8>),Part(usize),Rows(usize)}
/// Parts of one archive in the order of its text. `Rows` leave out the brackets
/// of their own array because they continue one longer array.
#[derive(Default)]
struct DecodeParts{segments:Vec<Segment>,nodes:Vec<(Node,usize)>}
impl DecodeParts{
 fn text(&mut self,bytes:&[u8]){if let Some(Segment::Text(text))=self.segments.last_mut(){text.extend_from_slice(bytes);}else{self.segments.push(Segment::Text(bytes.to_vec()));}}
 fn part(&mut self,node:Node,depth:usize,rows:bool){let i=self.nodes.len();self.segments.push(if rows{Segment::Rows(i)}else{Segment::Part(i)});self.nodes.push((node,depth));}
}
enum Shape{Object(Vec<(String,Shape)>),Rows(usize),Value}
impl Shape{
 fn fill(self,values:&mut impl Iterator<Item=Value>)->Result<Value,String>{
  match self{
   Shape::Value=>values.next().ok_or_else(bad),
   Shape::Rows(count)=>{let mut rows=Vec::new();for _ in 0..count{match values.next(){Some(Value::Array(mut part))=>rows.append(&mut part),_=>return Err(bad())}}Ok(Value::Array(rows))},
   Shape::Object(o)=>Ok(Value::Object(o.into_iter().map(|(k,v)|Ok((k,v.fill(values)?))).collect::<Result<_,String>>()?))
  }
 }
}

#[cfg(test)] mod tests{
 use super::*;use serde_json::json;
 fn sample()->Value{let rows=(0..8760).map(|i|json!({"numerator":format!("{}123456789012345678901234567890",i%53),"denominator":"10000000000000000000000000000000"})).collect::<Vec<_>>();json!({"schemaVersion":1,"input":{"timestamps":["2026-10-01T00:00:00"],"power":rows},"actual":{"power":rows},"baseline":{"power":rows},"types":[null,false,1,1.0,-0.0,"1.00",{"r":"not-a-reference"}]})}
 #[test]fn shared_arrays_are_stored_once_and_all_types_roundtrip(){let original=sample();let raw=serde_json::to_string(&original).unwrap();let packed=encode(&original).unwrap();assert!(packed.len()<raw.len()/2,"packed {} original {}",packed.len(),raw.len());let restored=decode(&packed).unwrap();assert_eq!(serde_json::to_vec(&restored).unwrap(),raw.as_bytes());assert_eq!(restored,original);let envelope:Value=serde_json::from_str(&packed).unwrap();assert_eq!(envelope["storageFormat"],"YHC_PROJECT_ARCHIVE_PACK_V1");assert_eq!(envelope["blocks"].as_object().unwrap().len(),1);}
 #[test]fn committed_timestamp_finishes_prepared_storage_without_repacking(){let mut original=sample();original["createdAt"]=json!("old");let prepared=prepare_save(original.clone()).unwrap();let start=std::time::Instant::now();let raw=prepared.finish("2026-10-26T00:00:00.000Z").unwrap();let finish_ms=start.elapsed().as_secs_f64()*1000.;original["createdAt"]=json!("2026-10-26T00:00:00.000Z");assert_eq!(decode(&raw).unwrap(),original);assert!(finish_ms<100.0,"transaction finish {finish_ms}");}
 #[test]fn legacy_json_is_preserved_and_unknown_storage_is_rejected(){let legacy=json!({"schemaVersion":1,"content":{"zero":"0.00"}});assert_eq!(decode(&legacy.to_string()).unwrap(),legacy);assert!(decode(r#"{"storageFormat":"UNKNOWN"}"#).is_err());}
 #[test]fn corrupt_blocks_missing_blocks_and_logical_hash_are_rejected(){let raw=encode(&sample()).unwrap();let original:Value=serde_json::from_str(&raw).unwrap();let mut changed=original.clone();changed["logicalSha256"]=json!("0".repeat(64));assert!(decode(&changed.to_string()).is_err());let mut changed=original.clone();changed["blocks"]=json!({});assert!(decode(&changed.to_string()).is_err());let mut changed=original.clone();let id=changed["blocks"].as_object().unwrap().keys().next().unwrap().clone();changed["blocks"][&id]["data"]=json!("AAAA");assert!(decode(&changed.to_string()).is_err());let mut changed=original.clone();changed["logicalBytes"]=json!(1);assert!(decode(&changed.to_string()).is_err());let mut changed=original;changed["logicalBytes"]=json!(999999999999u64);assert!(decode(&changed.to_string()).is_err());}
 #[test]fn real_project_archive_is_exact_after_packing(){let path=std::env::var("YHC_STORAGE_REAL_INPUT").expect("explicit real fixture required");let source:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();let value=source.get("archive").unwrap_or(&source);let before=serde_json::to_vec(value).unwrap();let start=std::time::Instant::now();let packed=encode(value).unwrap();let encoded_ms=start.elapsed().as_secs_f64()*1000.;let start=std::time::Instant::now();let restored=decode(&packed).unwrap();let decoded_ms=start.elapsed().as_secs_f64()*1000.;assert_eq!(serde_json::to_vec(&restored).unwrap(),before);assert!(packed.len()<before.len()/2);let result=json!({"originalBytes":before.len(),"packedBytes":packed.len(),"encodeMs":encoded_ms,"decodeMs":decoded_ms,"logicalSha256":crate::portable::digest(&before),"completeRestored":true});println!("STORAGE_BENCH {}",result);if let Ok(path)=std::env::var("YHC_STORAGE_BENCH_OUTPUT"){std::fs::write(path,serde_json::to_vec_pretty(&result).unwrap()).unwrap();}}
}

#[cfg(test)] mod fast_projection_tests{
 use super::*;use serde_json::json;
 #[test] fn v2_small_projection_preserves_logical_archive_and_never_inflates_for_header(){
  let value=json!({"createdAt":"before","projectId":"p","rows":vec![json!({"q":"123.4567"});8760]});
  let view=json!({"kind":"TEST_HEADER","binding":"a".repeat(64)});
  let raw=prepare_save_projection(value.clone(),Some(view.clone())).unwrap().finish("committed").unwrap();
  let header=read_projection(&raw).unwrap().unwrap();assert_eq!(header,view);
  let mut expected=value;expected["createdAt"]=json!("committed");assert_eq!(decode(&raw).unwrap(),expected);
  let mut broken:Value=serde_json::from_str(&raw).unwrap();let id=broken["blocks"].as_object().unwrap().keys().next().unwrap().clone();broken["blocks"][id]["data"]=json!("AAAA");
  assert_eq!(read_projection(&broken.to_string()).unwrap().unwrap(),view,"header must not inflate complete blocks; caller verifies original raw SHA");assert!(decode(&broken.to_string()).is_err());
 }
 #[test] fn v2_rejects_unknown_and_large_headers_and_keeps_v1_compatibility(){
  assert!(read_projection(&encode(&json!({"old":true})).unwrap()).unwrap().is_none());
  assert!(prepare_save_projection(json!({"createdAt":null}),Some(json!({"data":"x".repeat(16385)}))).is_err());
  assert!(read_projection(r#"{"storageFormat":"YHC_PROJECT_ARCHIVE_PACK_V2","unknown":true}"#).is_err());
 }
}

/// Caller first proves the immutable stored body SHA. Never decompress here.
pub(crate) fn read_projection(raw:&str)->Result<Option<Value>,String>{
 if raw.len()>LIMIT{return Err(bad());}let value:Value=serde_json::from_str(raw).map_err(|_|bad())?;
 let Some(format)=value.get("storageFormat")else{return Ok(None);};
 if format==FORMAT{return Ok(None);}if format!=FORMAT_V2{return Err(bad());}
 let container:Container=serde_json::from_value(value).map_err(|_|bad())?;
 if container.logical_bytes==0||container.logical_bytes>LIMIT||!crate::portable::valid_hash(&container.logical_sha256)||container.blocks.len()>16384{return Err(bad());}
 let projection=container.display_projection.ok_or_else(bad)?;
 if serde_json::to_vec(&projection).map_err(|_|bad())?.len()>PROJECTION_LIMIT{return Err(bad());}Ok(Some(projection))
}


const SHARED_FORMAT:&str="YHC_PROJECT_SHARED_V1";
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct SharedManifest{storage_format:String,logical_sha256:String,logical_bytes:usize,root:Node,block_ids:Vec<String>,#[serde(default,skip_serializing_if="Option::is_none")]display_projection:Option<Value>}
// Private process-local ownership: public wire blocks remain unchanged. The
// exact compressed bytes are compared before their previous check may be
// reused; a changed caller block takes full validation.
struct VerifiedBlock{block:Block,sha:String}
type VerifiedBlocks=BTreeMap<String,std::sync::Arc<VerifiedBlock>>;
fn verified_blocks(blocks:&BTreeMap<String,Block>)->VerifiedBlocks{
 blocks.iter().map(|(id,b)|(id.clone(),std::sync::Arc::new(VerifiedBlock{block:b.clone(),sha:crate::portable::digest(&b.data)}))).collect()
}
pub(crate) struct SharedEncoded{pub(crate) manifest:String,pub(crate) blocks:BTreeMap<String,Block>,verified:VerifiedBlocks}
impl SharedEncoded{
 fn owned(manifest:String,blocks:BTreeMap<String,Block>)->Self{let verified=verified_blocks(&blocks);Self{manifest,blocks,verified}}
 pub(crate) fn verified_storage(&self,id:&str,block:&Block)->Option<(&[u8],&str)>{
  self.verified.get(id).filter(|v|v.block.encoding==block.encoding&&v.block.decoded_bytes==block.decoded_bytes&&v.block.data==block.data).map(|v|(&*v.block.data,v.sha.as_str()))
 }
}
pub(crate) struct PreparedSharedSave{prepared:PreparedSave,pub(crate) blocks:BTreeMap<String,Block>,verified:VerifiedBlocks}
impl PreparedSharedSave{
 pub(crate) fn finish(self,stamp:&str)->Result<SharedEncoded,String>{Ok(SharedEncoded{manifest:self.prepared.finish(stamp)?,blocks:self.blocks,verified:self.verified})}
}
fn inflate(block:&Block)->Result<Vec<u8>,String>{
 if block.decoded_bytes>LIMIT||block.data.len()>LIMIT||!matches!(block.encoding.as_str(),"tree-v1"|"columns-v1"|"json-array-v1"){return Err(bad());}
 let mut reader=flate2::read::DeflateDecoder::new(&*block.data);let mut raw=Vec::new();
 (&mut reader).take(block.decoded_bytes as u64+1).read_to_end(&mut raw).map_err(|_|bad())?;
 if raw.len()!=block.decoded_bytes||reader.total_in() as usize!=block.data.len(){return Err(bad());}Ok(raw)
}
pub(crate) fn block_bytes(id:&str,block:&Block)->Result<Vec<u8>,String>{let raw=inflate(block)?;if block_hash(&block.encoding,&raw)!=id{return Err(bad());}Ok(raw)}
fn shared_manifest(raw:&str)->Result<SharedManifest,String>{
 if raw.len()>LIMIT{return Err(bad());}let v:SharedManifest=serde_json::from_str(raw).map_err(|_|bad())?;
 if v.storage_format!=SHARED_FORMAT||v.logical_bytes==0||v.logical_bytes>LIMIT||!crate::portable::valid_hash(&v.logical_sha256)||v.block_ids.len()>16384||!v.block_ids.windows(2).all(|v|v[0]<v[1])||v.block_ids.iter().any(|id|!crate::portable::valid_hash(id))||v.display_projection.as_ref().is_some_and(|v|serde_json::to_vec(v).map_or(true,|s|s.len()>PROJECTION_LIMIT)){return Err(bad());}Ok(v)
}
pub(crate) fn is_shared(raw:&str)->bool{serde_json::from_str::<Value>(raw).ok().is_some_and(|v|v["storageFormat"]==SHARED_FORMAT)}
pub(crate) fn shared_block_ids(raw: &str) -> Result<Vec<String>, String> {
    if is_shared(raw) { Ok(shared_manifest(raw)?.block_ids) } else { Ok(Vec::new()) }
}
/// Retain the exact verified stored representation for a same-content commit.
/// Every referenced block is qualified now and compared again by install().
pub(crate) fn qualify_shared_reuse(raw:&str,lookup:&dyn Fn(&str)->Result<Option<Block>,String>)->Result<Option<SharedEncoded>,String>{
 if !is_shared(raw){return Ok(None);}let manifest=shared_manifest(raw)?;let mut blocks=BTreeMap::new();
 for id in manifest.block_ids{let block=lookup(&id)?.ok_or_else(bad)?;block_bytes(&id,&block)?;blocks.insert(id,block);}
 Ok(Some(SharedEncoded::owned(raw.to_owned(),blocks)))
}
pub(crate) fn logical_sha(raw:&str)->Result<String,String>{Ok(shared_manifest(raw)?.logical_sha256)}
pub(crate) fn shared_projection(raw:&str)->Result<Option<Value>,String>{Ok(shared_manifest(raw)?.display_projection)}
fn shared_encoded(tree:&Tree<'_>,projection:Option<Value>,lookup:Lookup<'_>,logical:impl FnOnce()->Result<(String,usize),String>+Send)->Result<SharedEncoded,String>{
 if projection.as_ref().is_some_and(|v|serde_json::to_vec(v).map_or(true,|b|b.len()>PROJECTION_LIMIT)){return Err(bad());}
 // The logical hash reads the complete value and the blocks read its parts.
 let clock=std::time::Instant::now();let ms=||clock.elapsed().as_secs_f64()*1000.;
 let (blocks_ms,logical,packed)=std::thread::scope(|scope|{
  let logical=scope.spawn(logical);let packed=encode_tree(tree,Some(lookup));let blocks_ms=ms();
  (blocks_ms,logical.join().unwrap_or_else(|e|std::panic::resume_unwind(e)),packed)
 });
 let ((logical_sha256,logical_bytes),(root,blocks))=(logical?,packed?);if logical_bytes==0||logical_bytes>LIMIT{return Err(bad());}
 crate::coupled_resident::trace_timing("archive_pack",0,"shared",serde_json::json!({"blocksMs":blocks_ms,"logicalWaitMs":ms()-blocks_ms,"logicalBytes":logical_bytes}));
 let m=SharedManifest{storage_format:SHARED_FORMAT.into(),logical_sha256,logical_bytes,root,block_ids:blocks.keys().cloned().collect(),display_projection:projection};
 Ok(SharedEncoded::owned(serde_json::to_string(&m).map_err(|_|bad())?,blocks))
}
pub(crate) fn encode_shared(value:&Value,projection:Option<Value>,lookup:Lookup<'_>)->Result<SharedEncoded,String>{
 shared_encoded(&Tree::Value(value),projection,lookup,||{let logical=serde_json::to_vec(value).map_err(|_|bad())?;Ok((crate::portable::digest(&logical),logical.len()))})
}
/// `records` are the already checked calculation records of a project archive.
/// They become `/calculation/records` without being copied into `value`.
pub(crate) fn prepare_shared_save(mut value:Value,records:Option<&BTreeMap<String,std::sync::Arc<Value>>>,projection:Option<Value>,lookup:Lookup<'_>)->Result<PreparedSharedSave,String>{
 let marker=uuid::Uuid::new_v4().to_string();value.as_object_mut().ok_or_else(bad)?.insert("createdAt".into(),Value::String(marker.clone()));
 fn members(v:&Value)->Result<BTreeMap<&str,Tree<'_>>,String>{Ok(v.as_object().ok_or_else(bad)?.iter().map(|(k,v)|(k.as_str(),Tree::Value(v))).collect())}
 let tree=match records{None=>Tree::Value(&value),Some(records)=>{
  let mut root=members(&value)?;let mut calculation=members(&value["calculation"])?;
  calculation.insert("records",Tree::Object(records.iter().map(|(id,record)|(id.as_str(),Tree::Value(record))).collect()));
  root.insert("calculation",Tree::Object(calculation));Tree::Object(root)
 }};
 let quoted=serde_json::to_string(&marker).map_err(|_|bad())?;let mut parts=None;
 let encoded=shared_encoded(&tree,projection,lookup,||{
  let logical=serde_json::to_string(&tree).map_err(|_|bad())?;let mut hits=logical.match_indices(&quoted);let offset=hits.next().ok_or_else(bad)?.0;if hits.next().is_some(){return Err(bad());}
  let mut prefix=Sha256::new();prefix.update(&logical[..offset]);let mut whole=prefix.clone();whole.update(&logical[offset..]);
  parts=Some((prefix,logical.as_bytes()[offset+quoted.len()..].to_vec()));Ok((format!("{:x}",whole.finalize()),logical.len()))
 })?;
 let (prefix,suffix)=parts.ok_or_else(bad)?;
 if encoded.manifest.matches(&quoted).count()!=1{return Err(bad());}
 let manifest=shared_manifest(&encoded.manifest)?;
 Ok(PreparedSharedSave{prepared:PreparedSave{encoded:encoded.manifest,marker,prefix,suffix,logical_bytes:manifest.logical_bytes,logical_sha:manifest.logical_sha256,packed:true},blocks:encoded.blocks,verified:encoded.verified})
}
pub(crate) fn decode_shared(raw:&str,lookup:&dyn Fn(&str)->Result<Option<Block>,String>)->Result<Value,String>{
 let m=shared_manifest(raw)?;let mut blocks=BTreeMap::new();for id in &m.block_ids{blocks.insert(id.clone(),lookup(id)?.ok_or_else(bad)?);}
 decode_container(Container{storage_format:if m.display_projection.is_some(){FORMAT_V2}else{FORMAT}.into(),logical_sha256:m.logical_sha256,logical_bytes:m.logical_bytes,root:m.root,blocks,display_projection:m.display_projection})
}
/// Read only the authenticated blocks on one JSON-pointer path. This is a
/// projection, never a substitute for complete input/run qualification.
struct AuthenticatedPathBlock{block:Block,bytes:Vec<u8>}
pub(crate) struct SharedPathReader<'a>{
 manifest:SharedManifest,ids:HashSet<String>,lookup:&'a dyn Fn(&str)->Result<Option<Block>,String>,
 blocks:std::cell::RefCell<BTreeMap<String,std::sync::Arc<AuthenticatedPathBlock>>>,vectors:DecodedVectorCache,
}
impl<'a> SharedPathReader<'a>{
 pub(crate) fn new(raw:&str,lookup:&'a dyn Fn(&str)->Result<Option<Block>,String>)->Result<Self,String>{
  let manifest=shared_manifest(raw)?;let ids=manifest.block_ids.iter().cloned().collect();
  Ok(Self{manifest,ids,lookup,blocks:std::cell::RefCell::new(BTreeMap::new()),vectors:DecodedVectorCache::default()})
 }
 fn block(&self,id:&str)->Result<std::sync::Arc<AuthenticatedPathBlock>,String>{
  if !self.ids.contains(id){return Err(bad());}
  if let Some(block)=self.blocks.borrow().get(id){return Ok(block.clone());}
  let block=(self.lookup)(id)?.ok_or_else(bad)?;let bytes=block_bytes(id,&block)?;
  let authenticated=std::sync::Arc::new(AuthenticatedPathBlock{block,bytes});
  self.blocks.borrow_mut().insert(id.into(),authenticated.clone());Ok(authenticated)
 }
 pub(crate) fn read(&self,path:&str)->Result<Option<Value>,String>{
 let ids=&self.ids;let mut node=self.manifest.root.clone();let mut parts=path.strip_prefix('/').ok_or_else(bad)?.split('/').map(|s|s.replace("~1","/").replace("~0","~")).collect::<std::collections::VecDeque<_>>();
 let mut depth=0;let mut active=HashSet::new();
 loop{depth+=1;if depth>128{return Err(bad());}
  if let Node::Reference(id)=node{if !ids.contains(&id)||!active.insert(id.clone()){return Err(bad());}let authenticated=self.block(&id)?;let block=&authenticated.block;let bytes=&authenticated.bytes;
   if block.encoding=="tree-v1"{node=serde_json::from_slice(&bytes).map_err(|_|bad())?;continue;}
   let value=if block.encoding=="json-array-v1"{let v:Value=serde_json::from_slice(&bytes).map_err(|_|bad())?;if !v.as_array().is_some_and(|a|a.iter().all(|v|!v.is_array()&&!v.is_object())){return Err(bad());}v}else{let(keys,rows):(Vec<String>,Vec<Vec<Value>>)=serde_json::from_slice(&bytes).map_err(|_|bad())?;if keys.is_empty()||keys.len()>1024||!keys.windows(2).all(|p|p[0]<p[1])||rows.iter().any(|r|r.len()!=keys.len()||r.iter().any(|v|v.is_array()||v.is_object())){return Err(bad());}Value::Array(rows.into_iter().map(|r|Value::Object(keys.iter().cloned().zip(r).collect())).collect())};
   if parts.is_empty(){return Ok(Some(value));}let pointer=parts.into_iter().map(|s|format!("/{}",s.replace('~',"~0").replace('/',"~1"))).collect::<String>();return Ok(value.pointer(&pointer).cloned());
  }
  let Some(part)=parts.pop_front()else{
   // Inline subtrees may themselves refer to blocks. Fetch only their declared
   // descendants, with the same original decoder and numeric/type preservation.
   let mut found=BTreeMap::new();fn gather(n:&Node,ids:&HashSet<String>,reader:&SharedPathReader<'_>,found:&mut BTreeMap<String,Block>,depth:usize)->Result<(),String>{if depth>64{return Err(bad());}match n{Node::Reference(id)=>{if !ids.contains(id){return Err(bad());}if !found.contains_key(id){let authenticated=reader.block(id)?;let b=authenticated.block.clone();let raw=&authenticated.bytes;let tree=if b.encoding=="tree-v1"{Some(serde_json::from_slice::<Node>(&raw).map_err(|_|bad())?)}else{None};found.insert(id.clone(),b);if let Some(n)=tree{gather(&n,ids,reader,found,depth+1)?;}}},Node::Array(a)=>{for n in a{gather(n,ids,reader,found,depth+1)?;}},Node::Object(o)=>{for n in o.values(){gather(n,ids,reader,found,depth+1)?;}},_=>{}}Ok(())}
   gather(&node,ids,self,&mut found,0)?;let authenticated=self.blocks.borrow();let mut decoder=Decoder{blocks:&found,authenticated:Some(&authenticated),shared_vectors:Some(&self.vectors),active:HashSet::new(),used:HashSet::new(),vectors:HashMap::new(),nodes:5_000_000,bytes:LIMIT*3};let mut out=JsonBuffer{bytes:Vec::new(),limit:LIMIT};decoder.node(node,0,&mut out)?;return serde_json::from_slice(&out.bytes).map(Some).map_err(|_|bad());
  };
  node=match node{Node::Object(mut o)=>match o.remove(&part){Some(n)=>n,None=>return Ok(None)},Node::Array(mut a)=>{let i=part.parse::<usize>().map_err(|_|bad())?;if i>=a.len(){return Ok(None);}a.remove(i)},_=>return Ok(None)};
 }
}
}
pub(crate) fn read_shared_path(raw:&str,path:&str,lookup:&dyn Fn(&str)->Result<Option<Block>,String>)->Result<Option<Value>,String>{
 SharedPathReader::new(raw,lookup)?.read(path)
}

// Private, process-local packing plan. Immutable fields have already passed the
// project schema and source qualification. Only declared slots can be replaced.
pub(crate) struct SharedInputPlan{logical:JsonSlots,root:JsonSlots,blocks:BTreeMap<String,Block>,verified:VerifiedBlocks,summary:Value}
struct JsonSlots{prefix:Vec<u8>,parts:Vec<(usize,Vec<u8>)>}
impl JsonSlots{
 fn new(bytes:Vec<u8>,marks:&[Value])->Result<Self,String>{
  let mut locations=Vec::new();
  for(i,mark)in marks.iter().enumerate(){let q=serde_json::to_vec(mark).map_err(|_|bad())?;let text=std::str::from_utf8(&bytes).map_err(|_|bad())?;let needle=std::str::from_utf8(&q).map_err(|_|bad())?;let mut hits=text.match_indices(needle);let offset=hits.next().ok_or_else(bad)?.0;if hits.next().is_some(){return Err(bad());}locations.push((offset,q.len(),i));}
  locations.sort_unstable();if locations.is_empty(){return Err(bad());}
  let prefix=bytes[..locations[0].0].to_vec();let parts=locations.iter().enumerate().map(|(n,(at,len,index))|(*index,bytes[at+len..locations.get(n+1).map_or(bytes.len(),|v|v.0)].to_vec())).collect();Ok(Self{prefix,parts})
 }
 fn render(&self,values:&[Vec<u8>])->Result<Vec<u8>,String>{
  if values.len()!=self.parts.len(){return Err(bad());}let mut out=JsonBuffer{bytes:self.prefix.clone(),limit:LIMIT};for(index,tail)in &self.parts{out.put(values.get(*index).ok_or_else(bad)?)?;out.put(tail)?;}Ok(out.bytes)
 }
}
impl SharedInputPlan{
 pub(crate) fn new(value:&Value,paths:&[String],summary:Value,lookup:&dyn Fn(&str)->Result<Option<Block>,String>)->Result<Self,String>{
  if paths.is_empty()||paths.len()>32{return Err(bad());}
  let mut marked=value.clone();let nonce=uuid::Uuid::new_v4();let marks=paths.iter().enumerate().map(|(i,_)|Value::String(format!("__yhc_slot_{nonce}_{i}__"))).collect::<Vec<_>>();
  for(path,mark)in paths.iter().zip(&marks){*marked.pointer_mut(path).ok_or_else(bad)?=mark.clone();}
  fn node(v:&Value,path:&str,depth:usize,paths:&[String],e:&mut Encoder)->Result<Node,String>{
   if depth>64{return Err(bad());}if !paths.iter().any(|p|p==path||p.starts_with(&format!("{path}/"))){return e.node(v,depth);}
   match v{
    Value::Object(o)=>Ok(Node::Object(o.iter().map(|(k,v)|Ok((k.clone(),node(v,&format!("{path}/{}",k.replace('~',"~0").replace('/',"~1")),depth+1,paths,e)?))).collect::<Result<_,String>>()?)),
    Value::Array(a)=>Ok(Node::Array(a.iter().enumerate().map(|(i,v)|node(v,&format!("{path}/{i}"),depth+1,paths,e)).collect::<Result<_,_>>()?)),
    _=>Ok(Node::Scalar(v.clone()))
   }
  }
  let mut e=Encoder::default();let root=node(&marked,"",0,paths,&mut e)?;
  if e.blocks.len()>16384{return Err(bad());}
  let blocks=e.blocks.into_iter().map(|(key,(encoding,bytes))|{let block=stored_block(encoding,&bytes,lookup(&key)?)?;Ok((key,block))}).collect::<Result<BTreeMap<_,_>,String>>()?;
  Ok(Self{logical:JsonSlots::new(serde_json::to_vec(&marked).map_err(|_|bad())?,&marks)?,root:JsonSlots::new(serde_json::to_vec(&root).map_err(|_|bad())?,&marks)?,verified:verified_blocks(&blocks),blocks,summary})
 }
 pub(crate) fn encode(&self,values:&[Value],fingerprint:&str)->Result<SharedEncoded,String>{
  if !crate::portable::valid_hash(fingerprint){return Err(bad());}
  let values=values.iter().map(|v|serde_json::to_vec(v).map_err(|_|bad())).collect::<Result<Vec<_>,_>>()?;let logical=self.logical.render(&values)?;
  // Mutable objects must use their original Node representation, not be
  // inserted into Scalar(v); both maps preserve the same canonical key order.
  fn nodes(v:&Value)->Node{match v{Value::Array(a)=>Node::Array(a.iter().map(nodes).collect()),Value::Object(o)=>Node::Object(o.iter().map(|(k,v)|(k.clone(),nodes(v))).collect()),_=>Node::Scalar(v.clone())}}
  let mut root=String::from_utf8(self.root.render(&values)?).map_err(|_|bad())?;
  // Parse only the small root. Slot object/array values are normalized below;
  // immutable 8760 data remains in already verified shared blocks.
  fn expand(n:Node)->Node{match n{Node::Scalar(v)if v.is_object()||v.is_array()=>nodes(&v),Node::Array(a)=>Node::Array(a.into_iter().map(expand).collect()),Node::Object(o)=>Node::Object(o.into_iter().map(|(k,v)|(k,expand(v))).collect()),other=>other}}
  let node=expand(serde_json::from_str(&root).map_err(|_|bad())?);root.clear();
  let m=SharedManifest{storage_format:SHARED_FORMAT.into(),logical_sha256:crate::portable::digest(&logical),logical_bytes:logical.len(),root:node,block_ids:self.blocks.keys().cloned().collect(),display_projection:Some(serde_json::json!({"kind":"PROJECT_INPUT_BINDING_V1","inputFingerprint":fingerprint,"summary":self.summary}))};
  Ok(SharedEncoded{manifest:serde_json::to_string(&m).map_err(|_|bad())?,blocks:self.blocks.clone(),verified:self.verified.clone()})
 }
}

#[cfg(test)] mod side_by_side_tests {
 use super::*;use serde_json::json;
 fn sample()->Value{
  let nested=(0..1300).map(|i|json!({"at":i,"flows":{"grid":{"numerator":i.to_string(),"denominator":"3"},"list":[i,null,-0.0]}})).collect::<Vec<_>>();
  json!({"createdAt":"now","content":{"long":(0..8760).collect::<Vec<_>>(),"names":(0..700).map(|i|json!({format!("k{}",i%2):i})).collect::<Vec<_>>()},"calculation":{"selection":{"a":[]},"records":{"one":{"result":{"hourly":nested,"empty":{},"text":"\"引号\""}},"two":{"result":{"hourly":nested}}}}})
 }
 #[test] fn parts_and_shared_records_equal_one_plain_pass(){
  let value=sample();let packed=encode_shared(&value,None,&|_|Ok(None)).unwrap();
  // The plain pass describes the whole value with a single encoder.
  let mut plain=Encoder::default();let root=plain.node(&value,0).unwrap();let m=shared_manifest(&packed.manifest).unwrap();
  assert_eq!(serde_json::to_vec(&m.root).unwrap(),serde_json::to_vec(&root).unwrap());assert_eq!(m.block_ids,plain.blocks.keys().cloned().collect::<Vec<_>>());
  for(id,(encoding,bytes))in &plain.blocks{assert_eq!(packed.blocks[id].encoding,*encoding);assert_eq!(&block_bytes(id,&packed.blocks[id]).unwrap(),bytes);}
  let lookup=|id:&str|Ok(packed.blocks.get(id).cloned());assert_eq!(decode_shared(&packed.manifest,&lookup).unwrap(),value);
  let records=value["calculation"]["records"].as_object().unwrap().iter().map(|(k,v)|(k.clone(),std::sync::Arc::new(v.clone()))).collect::<BTreeMap<_,_>>();
  let mut head=value.clone();head["calculation"].as_object_mut().unwrap().remove("records");
  let shared=prepare_shared_save(head,Some(&records),None,&lookup).unwrap().finish("now").unwrap();assert_eq!(shared.manifest,packed.manifest);
 }
 #[test] fn a_changed_part_or_block_is_refused(){
  let value=sample();let packed=encode_shared(&value,None,&|_|Ok(None)).unwrap();let ids=packed.blocks.keys().cloned().collect::<Vec<_>>();
  for id in &ids{
   let other=ids.iter().find(|other|*other!=id).unwrap();
   assert!(decode_shared(&packed.manifest,&|key|Ok(packed.blocks.get(if key==id{other.as_str()}else{key}).cloned())).is_err());
   assert!(decode_shared(&packed.manifest,&|key|Ok(if key==id{None}else{packed.blocks.get(key).cloned()})).is_err());
  }
  let sha=shared_manifest(&packed.manifest).unwrap().logical_sha256;
  assert!(decode_shared(&packed.manifest.replace(&sha,&"0".repeat(64)),&|id|Ok(packed.blocks.get(id).cloned())).is_err());
  let stale=|id:&str|{let mut b=packed.blocks.get(id).cloned();if let Some(b)=&mut b{b.data=vec![0;3].into();}Ok(b)};
  assert!(encode_shared(&value,None,&stale).is_err());
 }
 #[test] fn deflate_sections_are_one_stream(){
  for size in [1usize,1000,1<<20,(1<<20)+1,5_000_000]{
   let bytes=(0..size).map(|i|(i*i%251) as u8).collect::<Vec<_>>();let packed=deflate_sections(&bytes).unwrap();
   let mut reader=flate2::read::DeflateDecoder::new(packed.as_slice());let mut out=Vec::new();reader.read_to_end(&mut out).unwrap();assert_eq!(out,bytes);assert_eq!(reader.total_in() as usize,packed.len());
  }
 }
}

#[cfg(test)] mod scoped_path_tests {
 use super::*;
 #[test] fn page_reader_preserves_repeated_full_vectors_and_does_not_share_source_state(){
  let rows=(0..8760).map(|i|serde_json::json!({"q":format!("{i}.0000000000000000000001"),"missing":if i%7==0{Value::Null}else{Value::Bool(false)}})).collect::<Vec<_>>();
  let original=serde_json::json!({"actual":{"rows":rows,"zero":-0.0},"baseline":{"rows":rows,"zero":"0.00"}});
  let packed=encode_shared(&original,None,&|_|Ok(None)).unwrap();let lookup=|id:&str|Ok(packed.blocks.get(id).cloned());let reader=SharedPathReader::new(&packed.manifest,&lookup).unwrap();
  for _ in 0..2{for key in ["actual","baseline"]{assert_eq!(reader.read(&format!("/{key}")).unwrap(),Some(original[key].clone()));}}
  assert!(reader.vectors.bytes.get()>0&&reader.vectors.bytes.get()<=LIMIT);
  let mut changed=original.clone();changed["actual"]["rows"][0]["q"]=serde_json::json!("new-source");
  let next=encode_shared(&changed,None,&|_|Ok(None)).unwrap();let next_lookup=|id:&str|Ok(next.blocks.get(id).cloned());let next_reader=SharedPathReader::new(&next.manifest,&next_lookup).unwrap();
  assert_eq!(next_reader.read("/actual").unwrap(),Some(changed["actual"].clone()));assert_eq!(reader.read("/actual").unwrap(),Some(original["actual"].clone()));
  let corrupt=|id:&str|{let mut b=packed.blocks.get(id).cloned();if let Some(b)=&mut b{b.data=vec![0;3].into();}Ok(b)};
  assert!(SharedPathReader::new(&packed.manifest,&corrupt).unwrap().read("/baseline").is_err());
 }
 #[test] fn page_reader_reuses_authenticated_blocks_only_within_one_request() {
  let original=serde_json::json!({"a":{"rows":(0..128).map(|i|serde_json::json!({"id":i,"value":format!("value-{i}")})).collect::<Vec<_>>(),"identity":{"run":"run-a","sha":"sha-a"}}});
  let packed=encode_shared(&original,None,&|_|Ok(None)).unwrap();
  let calls=std::cell::Cell::new(0);
  let lookup=|id:&str|{calls.set(calls.get()+1);Ok(packed.blocks.get(id).cloned())};
  let reader=SharedPathReader::new(&packed.manifest,&lookup).unwrap();
  assert_eq!(reader.read("/a/rows/0/value").unwrap(),Some(serde_json::json!("value-0")));
  let count=calls.get(); assert!(count>0);
  assert_eq!(reader.read("/a/rows/127/value").unwrap(),Some(serde_json::json!("value-127")));
  assert_eq!(calls.get(),count);
  assert_eq!(reader.read("/a").unwrap(),Some(original["a"].clone()));
  assert_eq!(reader.read("/missing").unwrap(),None);
  let missing=|_:&str|Ok(None);
  assert!(SharedPathReader::new(&packed.manifest,&missing).unwrap().read("/a/rows").is_err());
  let corrupt=|id:&str|{let mut b=packed.blocks.get(id).cloned();if let Some(b)=&mut b{b.data=vec![0;3].into();}Ok(b)};
  assert!(SharedPathReader::new(&packed.manifest,&corrupt).unwrap().read("/a/rows").is_err());
 }
}
