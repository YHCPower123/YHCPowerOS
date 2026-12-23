//! Bounded, credential-free stdio protocol. No database, network or calculation access.
use serde_json::{json, Value};
use std::io::{self, BufRead};

pub const VERSION: &str = "2025-11-25";
pub const MAX_FRAME: usize = 16 * 1024;
pub enum Action {
    Reply(Value),
    Invoke { id: Value, name: String, args: Value },
    Cancel(Value),
    None,
}
#[derive(Default)]
pub struct Session { negotiated: bool, ready: bool, pub client_name: String }

pub fn error(id: Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}
pub fn result(id: Value, result: Value) -> Value { json!({"jsonrpc":"2.0","id":id,"result":result}) }
pub fn tool_result(id: Value, payload: Value) -> Value {
    let ok=matches!(payload["status"].as_str(),Some("ACTIVE"|"AWAITING_DESKTOP_CONFIRMATION"|"CURRENT_SAVED_RESULT"));
    result(id,json!({"content":[{"type":"text","text":payload.to_string()}],"structuredContent":payload,"isError":!ok}))
}
pub fn request_id(value: &Value) -> bool {
    value.as_str().is_some_and(|s|s.len()<=256) || value.is_i64() || value.is_u64()
}
fn context(value: &Value) -> bool {
    let Some(row)=value.as_object() else{return false;};
    row.len()==5 && ["accountEpoch","catalogEpoch","revision"].iter().all(|key|row.get(*key).and_then(Value::as_u64).is_some_and(|n|n<=9_007_199_254_740_991)) &&
        ["projectId","meterScope"].iter().all(|key|row.get(*key).and_then(Value::as_str).is_some_and(|s|!s.is_empty()&&s.len()<=640))
}
pub fn valid_args(name: &str, args: &Value) -> bool {
    let Some(row)=args.as_object() else{return false;};
    if name=="yhcpower_read_active" { return row.is_empty(); }
    matches!(name,"yhcpower_request_calculation"|"yhcpower_read_saved_result") && row.len()==1 && row.get("expected").is_some_and(context)
}
fn tools() -> Value {
    let expected=json!({"type":"object","additionalProperties":false,"properties":{
        "accountEpoch":{"type":"integer","minimum":0},"catalogEpoch":{"type":"integer","minimum":0},
        "projectId":{"type":"string","minLength":1,"maxLength":160},"meterScope":{"type":"string","minLength":1,"maxLength":160},
        "revision":{"type":"integer","minimum":0}},"required":["accountEpoch","catalogEpoch","projectId","meterScope","revision"]});
    let scoped=json!({"type":"object","additionalProperties":false,"properties":{"expected":expected},"required":["expected"]});
    json!({"tools":[
        {"name":"yhcpower_read_active","title":"读取本机当前项目进度","description":"仅当前已登录桌面的活动项目，不枚举项目、不返回凭据。先在该桌面窗口打开光储项目的AI入口并选择计量点。",
         "inputSchema":{"type":"object","properties":{},"additionalProperties":false},"annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}},
        {"name":"yhcpower_request_calculation","title":"请求桌面核对并确认光储测算","description":"只打开现有确认卡。必须由用户在桌面核对完整容量选项；此响应不代表已测算或保存。复用同一光储计算链，不进行服务器计算。",
         "inputSchema":scoped,"annotations":{"readOnlyHint":false,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}},
        {"name":"yhcpower_read_saved_result","title":"读取当前已保存结果","description":"只读复核当前版本、归档SHA、输入指纹及原指标。CURRENT_SAVED_RESULT 不代表前次请求已完成；须与请求返回的 baselineProjectVersionId 比较。忙碌、中间结果、历史输入或保存失败均不能报完成。",
         "inputSchema":scoped,"annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}}
    ]})
}
impl Session {
    pub fn is_ready(&self) -> bool { self.ready }
    pub fn handle(&mut self, frame: &str) -> Action {
        if frame.len()>MAX_FRAME {return Action::Reply(error(Value::Null,-32600,"Request too large"));}
        let Ok(value)=serde_json::from_str::<Value>(frame) else{return Action::Reply(error(Value::Null,-32700,"Parse error"));};
        let Some(row)=value.as_object() else{return Action::Reply(error(Value::Null,-32600,"Invalid request"));};
        let id=row.get("id").cloned();
        if value["jsonrpc"]!="2.0" || !value["method"].is_string() || id.as_ref().is_some_and(|v|!request_id(v)) || row.keys().any(|k|!matches!(k.as_str(),"jsonrpc"|"id"|"method"|"params")) {
            return Action::Reply(error(Value::Null,-32600,"Invalid request"));
        }
        let method=value["method"].as_str().unwrap();
        let params=row.get("params").cloned().unwrap_or_else(||json!({}));
        if method=="notifications/initialized" && id.is_none() {if self.negotiated {self.ready=true;}return Action::None;}
        if method=="notifications/cancelled" && id.is_none() {
            return if params.get("requestId").is_some_and(request_id) {Action::Cancel(params["requestId"].clone())} else {Action::None};
        }
        let Some(id)=id else{return Action::None;};
        if method=="ping" {return Action::Reply(result(id,json!({})));}
        if method=="initialize" {
            if self.negotiated {return Action::Reply(error(id,-32600,"Already initialized"));}
            let valid=params["protocolVersion"].as_str().is_some_and(|s|!s.is_empty()&&s.len()<=32)&&params["capabilities"].is_object()&&
                params["clientInfo"]["name"].as_str().is_some_and(|s|!s.is_empty()&&s.len()<=128)&&params["clientInfo"]["version"].as_str().is_some_and(|s|s.len()<=128);
            if !valid {return Action::Reply(error(id,-32602,"Invalid initialize parameters"));}
            self.negotiated=true;self.client_name=params["clientInfo"]["name"].as_str().unwrap().to_owned();
            return Action::Reply(result(id,json!({"protocolVersion":VERSION,"capabilities":{"tools":{}},
                "serverInfo":{"name":"yhcpower-local-workflow","version":"1.0.0"},
                "instructions":"仅当前桌面窗口的已登录光储项目。先打开项目AI入口和计量点。测算需桌面确认，完成以保存版本和归档SHA为准。不给服务器测算、任意命令、目录或运行令牌。"})));
        }
        // Modern clients may probe this and fall back to the pinned legacy handshake.
        if method=="server/discover" {return Action::Reply(error(id,-32601,"Supported legacy protocol: 2025-11-25; use initialize"));}
        if !self.ready {return Action::Reply(error(id,-32002,"Initialize first"));}
        if method=="tools/list" {return Action::Reply(result(id,tools()));}
        if method!="tools/call" {return Action::Reply(error(id,-32601,"Method not found"));}
        if !params.is_object() || params.as_object().unwrap().keys().any(|k|!matches!(k.as_str(),"name"|"arguments"|"_meta")) {return Action::Reply(error(id,-32602,"Invalid tool parameters"));}
        let Some(name)=params["name"].as_str() else{return Action::Reply(error(id,-32602,"Invalid tool name"));};
        let args=params.get("arguments").cloned().unwrap_or_else(||json!({}));
        if !valid_args(name,&args) {return Action::Reply(error(id,-32602,"Unsupported tool or invalid arguments"));}
        Action::Invoke {id,name:name.into(),args}
    }
}

pub fn read_frame<R: BufRead>(reader: &mut R) -> io::Result<Option<String>> {
    let mut bytes=Vec::new();
    loop {
        let next=reader.fill_buf()?;
        if next.is_empty() {return if bytes.is_empty(){Ok(None)}else{Err(io::Error::new(io::ErrorKind::UnexpectedEof,"MCP frame incomplete"))};}
        let end=next.iter().position(|byte|*byte==b'\n');
        let take=end.map_or(next.len(),|i|i+1);
        if bytes.len()+take>MAX_FRAME {return Err(io::Error::new(io::ErrorKind::InvalidData,"MCP frame too large"));}
        bytes.extend_from_slice(&next[..take]);reader.consume(take);
        if end.is_some() {bytes.pop();if bytes.last()==Some(&b'\r'){bytes.pop();}return String::from_utf8(bytes).map(Some).map_err(|_|io::Error::new(io::ErrorKind::InvalidData,"MCP frame must be UTF-8"));}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ready() -> Session {let mut s=Session::default();s.handle(r#"{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"synthetic-client","version":"1"}}}"#);s.handle(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);s}
    #[test] fn handshake_and_zero_id_are_preserved(){let mut s=Session::default();let Action::Reply(v)=s.handle(r#"{"jsonrpc":"2.0","id":0,"method":"ping"}"#)else{panic!()};assert_eq!(v["id"],0);let Action::Reply(v)=s.handle(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#)else{panic!()};assert_eq!(v["error"]["code"],-32002);let mut s=ready();let Action::Reply(v)=s.handle(r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#)else{panic!()};assert_eq!(v["result"]["tools"].as_array().unwrap().len(),3);}
    #[test] fn no_arbitrary_invoke_or_confirm_argument(){let mut s=ready();for name in ["arbitrary_invoke","yhcpower_request_calculation"]{let Action::Reply(v)=s.handle(&json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":name,"arguments":{"confirm":true,"command":"read_db"}}}).to_string())else{panic!()};assert_eq!(v["error"]["code"],-32602);}}
    #[test] fn calls_and_cancellation_are_only_transport_messages(){let mut s=ready();let Action::Invoke{id,name,args}=s.handle(r#"{"jsonrpc":"2.0","id":"read","method":"tools/call","params":{"name":"yhcpower_read_active","arguments":{}}}"#)else{panic!()};assert_eq!(id,"read");assert_eq!(name,"yhcpower_read_active");assert_eq!(args,json!({}));assert!(matches!(s.handle(r#"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"read"}}"#),Action::Cancel(_)));}
    #[test] fn malformed_and_oversized_frames_are_bounded(){for input in [b"{}\n{}\r\n".to_vec(),vec![b'x';MAX_FRAME+1]]{let mut r=io::Cursor::new(input.clone());if input.len()>MAX_FRAME {assert!(read_frame(&mut r).is_err());}else{assert_eq!(read_frame(&mut r).unwrap(),Some("{}".into()));assert_eq!(read_frame(&mut r).unwrap(),Some("{}".into()));assert_eq!(read_frame(&mut r).unwrap(),None);}}let mut s=ready();for input in ["[]","{bad",r#"{"jsonrpc":"2.0","id":null,"method":"ping"}"#]{assert!(matches!(s.handle(input),Action::Reply(_)));}}
    #[test] fn output_is_only_serializable_json_and_preserves_zero_missing(){let v=tool_result(json!(0),json!({"status":"CURRENT_SAVED_RESULT","metrics":[["zero","0.00"],["missing",null]]}));assert_eq!(v["id"],0);assert_eq!(v["result"]["isError"],false);let text=serde_json::to_string(&v).unwrap();assert!(!text.contains('\n'));assert_eq!(v["result"]["structuredContent"]["metrics"][0][1],"0.00");}
}
