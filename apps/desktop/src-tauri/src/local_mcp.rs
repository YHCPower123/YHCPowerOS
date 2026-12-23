//! Opt-in stdio delivery to the mounted desktop. No project store or calculator here.
use crate::local_mcp_protocol::{self as protocol, Action, Session};
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::{HashMap,VecDeque},io::{self,Write},sync::{Arc,Mutex,atomic::{AtomicBool,AtomicU64,Ordering},mpsc},time::Duration};
use tauri::{Emitter,Manager};

const REQUEST_EVENT:&str="yhcpower:local-mcp-request";
const STATE_EVENT:&str="yhcpower:local-mcp-state";
const MAX_PENDING:usize=4;
const MAX_REPLY:usize=512*1024;
#[derive(Clone,Serialize)]
pub struct Delivery {pub serial:u64,pub name:String,pub args:Value}
struct Pending {id:Value,delivery:Delivery,claimed:bool,send:mpsc::Sender<Value>,cancelled:Arc<AtomicBool>}
#[derive(Default)]
struct Queue {requests:HashMap<u64,Pending>,order:VecDeque<u64>,client_name:String}
pub struct Broker {enabled:bool,started:AtomicBool,connected:AtomicBool,next:AtomicU64,queue:Mutex<Queue>}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct Status {enabled:bool,connected:bool,client_name:String}
impl Default for Broker {fn default()->Self{
    // Normal launches expose nothing. The client must explicitly start the app;
    // login, a per-connection desktop grant and workflow confirmation still apply.
    Self::new(crate::local_mcp_activation::explicit_stdio(&std::env::args_os().skip(1).collect::<Vec<_>>()))
}}
impl Broker {
    fn new(enabled:bool)->Self{Self{enabled,started:AtomicBool::new(false),connected:AtomicBool::new(false),next:AtomicU64::new(1),queue:Mutex::new(Queue::default())}}
    fn status(&self)->Result<Status,String>{let q=self.queue.lock().map_err(|_|"LOCAL_MCP_UNAVAILABLE")?;Ok(Status{enabled:self.enabled,connected:self.connected.load(Ordering::SeqCst),client_name:q.client_name.clone()})}
    fn begin(&self,id:Value,name:String,args:Value)->Result<(u64,mpsc::Receiver<Value>,Arc<AtomicBool>),Value>{
        let Ok(mut q)=self.queue.lock()else{return Err(protocol::error(id,-32603,"Local transport unavailable"));};
        if q.requests.values().any(|p|p.id==id){return Err(protocol::error(id,-32600,"Duplicate in-flight request id"));}
        if q.requests.len()>=MAX_PENDING{return Err(protocol::tool_result(id,json!({"status":"BUSY"})));}
        let serial=self.next.fetch_add(1,Ordering::SeqCst);let(send,receive)=mpsc::channel();let cancelled=Arc::new(AtomicBool::new(false));
        q.order.push_back(serial);q.requests.insert(serial,Pending{id,delivery:Delivery{serial,name,args},claimed:false,send,cancelled:cancelled.clone()});
        Ok((serial,receive,cancelled))
    }
    fn take(&self)->Result<Option<Delivery>,String>{
        let mut q=self.queue.lock().map_err(|_|"LOCAL_MCP_UNAVAILABLE")?;
        while let Some(serial)=q.order.pop_front(){if let Some(p)=q.requests.get_mut(&serial){if !p.cancelled.load(Ordering::SeqCst){p.claimed=true;return Ok(Some(p.delivery.clone()));}}}Ok(None)
    }
    fn complete(&self,serial:u64,result:Value)->Result<(),String>{
        if !result.is_object()||!result["status"].as_str().is_some_and(|s|!s.is_empty()&&s.len()<=80)||result.to_string().len()>MAX_REPLY{return Err("LOCAL_MCP_RESPONSE_INVALID".into());}
        let mut q=self.queue.lock().map_err(|_|"LOCAL_MCP_UNAVAILABLE")?;
        if !q.requests.get(&serial).is_some_and(|p|p.claimed){return Err("LOCAL_MCP_REQUEST_RETIRED".into());}
        let p=q.requests.remove(&serial).unwrap();let _=p.send.send(result);Ok(())
    }
    fn retire(&self,serial:u64){if let Ok(mut q)=self.queue.lock(){q.requests.remove(&serial);q.order.retain(|value|*value!=serial);}}
    fn cancel(&self,id:&Value){if let Ok(mut q)=self.queue.lock(){if let Some(serial)=q.requests.iter().find(|(_,p)|&p.id==id).map(|(serial,_)|*serial){if let Some(p)=q.requests.remove(&serial){p.cancelled.store(true,Ordering::SeqCst);let _=p.send.send(json!({"status":"CANCELLED"}));}q.order.retain(|value|*value!=serial);}}}
    fn disconnect(&self){self.connected.store(false,Ordering::SeqCst);if let Ok(mut q)=self.queue.lock(){for(_,p)in q.requests.drain(){p.cancelled.store(true,Ordering::SeqCst);let _=p.send.send(json!({"status":"TRANSPORT_CLOSED"}));}q.order.clear();}}
}
fn write_reply(output:&Mutex<io::Stdout>,value:&Value)->bool{
    let Ok(mut output)=output.lock()else{return false;};
    let Ok(mut bytes)=serde_json::to_vec(value)else{return false;};bytes.push(b'\n');output.write_all(&bytes).and_then(|_|output.flush()).is_ok()
}
pub fn start(app:&tauri::AppHandle){
    let state=app.state::<Arc<Broker>>().inner().clone();
    if !state.enabled||state.started.swap(true,Ordering::SeqCst){return;}
    let app=app.clone();
    std::thread::spawn(move||{
        let mut session=Session::default();let input=io::stdin();let mut input=input.lock();let output=Arc::new(Mutex::new(io::stdout()));
        loop{
            let frame=match protocol::read_frame(&mut input){Ok(Some(frame))=>frame,Ok(None)=>break,Err(_)=>{eprintln!("LOCAL_MCP_FRAME_REFUSED");break;}};
            let action=session.handle(&frame);
            let was_connected=state.connected.swap(session.is_ready(),Ordering::SeqCst);
            if let Ok(mut q)=state.queue.lock(){q.client_name=session.client_name.clone();}
            if was_connected!=session.is_ready(){let _=app.emit_to("main",STATE_EVENT,());}
            match action{
                Action::Reply(value)=>if !write_reply(&output,&value){break;},
                Action::Cancel(id)=>state.cancel(&id),
                Action::None=>{},
                Action::Invoke{id,name,args}=>{
                    match state.begin(id.clone(),name,args){
                        Err(reply)=>{if !write_reply(&output,&reply){break;}},
                        Ok((serial,receive,cancelled))=>{
                            let _=app.emit_to("main",REQUEST_EVENT,serial);
                            let state=state.clone();let output=output.clone();
                            std::thread::spawn(move||{
                                let value=receive.recv_timeout(Duration::from_secs(30)).unwrap_or_else(|_|json!({"status":"DESKTOP_REQUEST_TIMEOUT"}));
                                state.retire(serial);
                                if !cancelled.load(Ordering::SeqCst)&&state.connected.load(Ordering::SeqCst){let _=write_reply(&output,&protocol::tool_result(id,value));}
                            });
                        }
                    }
                }
            }
        }
        state.disconnect();let _=app.emit_to("main",STATE_EVENT,());
        // Retire only transport work. A human-confirmed calculation/save may still
        // be running; closing this window would cancel that existing workflow.
    });
}
fn scope(window:&tauri::WebviewWindow,state:&Broker)->Result<(),String>{if window.label()!="main"||!state.enabled{return Err("LOCAL_MCP_DISABLED".into());}Ok(())}
#[tauri::command]
pub fn local_mcp_status(window:tauri::WebviewWindow,state:tauri::State<'_,Arc<Broker>>)->Result<Status,String>{
    if window.label()!="main"{return Err("LOCAL_MCP_DISABLED".into());}state.status()
}
#[tauri::command]
pub fn take_local_mcp_request(window:tauri::WebviewWindow,state:tauri::State<'_,Arc<Broker>>)->Result<Option<Delivery>,String>{scope(&window,&state)?;state.take()}
#[tauri::command]
pub fn complete_local_mcp_request(window:tauri::WebviewWindow,state:tauri::State<'_,Arc<Broker>>,serial:u64,result:Value)->Result<(),String>{scope(&window,&state)?;state.complete(serial,result)}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn cancel_before_delivery_never_reaches_desktop(){let b=Broker::new(true);let(_,receive,cancelled)=b.begin(json!(1),"yhcpower_read_active".into(),json!({})).unwrap();b.cancel(&json!(1));assert!(b.take().unwrap().is_none());assert!(cancelled.load(Ordering::SeqCst));assert_eq!(receive.recv().unwrap()["status"],"CANCELLED");}
    #[test]fn queue_is_bounded_and_requires_claim_before_completion(){let b=Broker::new(true);let(mut serial,mut receive,_) = b.begin(json!(0),"yhcpower_read_active".into(),json!({})).unwrap();assert!(b.complete(serial,json!({"status":"ACTIVE"})).is_err());for n in 1..4{let next=b.begin(json!(n),"yhcpower_read_active".into(),json!({})).unwrap();serial=next.0;receive=next.1;}assert!(b.begin(json!(4),"yhcpower_read_active".into(),json!({})).is_err());while let Some(item)=b.take().unwrap(){if item.serial==serial{b.complete(item.serial,json!({"status":"ACTIVE"})).unwrap();}}assert_eq!(receive.recv().unwrap()["status"],"ACTIVE");}
    #[test]fn disconnect_retires_only_transport_work(){let b=Broker::new(true);let(_,receive,cancelled)=b.begin(json!(1),"yhcpower_read_active".into(),json!({})).unwrap();b.disconnect();assert!(cancelled.load(Ordering::SeqCst));assert_eq!(receive.recv().unwrap()["status"],"TRANSPORT_CLOSED");assert!(b.take().unwrap().is_none());}
}
