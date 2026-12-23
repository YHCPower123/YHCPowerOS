// Read on demand. Never persist business data or an identity on this phone.
const states={
 loading:'正在核对企业和采集状态',
 live:'采集中',stale:'采集延迟 · 上次记录',waiting:'等待连续采集',
 off:'同步已关闭',unlinked:'当前账号未关联测试企业',error:'暂时无法读取测试云'
};
const notes={
 waiting:'后台需要至少两次连续、完整的读数。这里会自动刷新。',
 off:'手机不再读取数据。电脑仍独立采集，重新开启后从新读数开始。',
 unlinked:'仅已关联的企业可以查看数据。请确认电脑和手机使用同一测试账号。',
 error:'未展示缓存或样例，请检查网络与登录状态。',
 loading:'正在连接测试云…'
};
function cancel(p){
 p.energyTicket=(p.energyTicket||0)+1;
 if(p.energyTimer)clearTimeout(p.energyTimer);
 if(p.expireTimer)clearTimeout(p.expireTimer);
 p.energyTimer=null;p.expireTimer=null;p.energyBusy=false;
 if(p.energyTask&&p.energyTask.abort)p.energyTask.abort();
 p.energyTask=null;
}
function leave(p,keep=false){
 cancel(p);
 p.energyRecord=null;
 p.energyRevision=0;
 p.liveMode=!!keep;
 p.setData({cloud:!!keep,syncState:'loading',syncLabel:states.loading,syncNote:notes.loading,
    model:null,selection:null,expanded:-1,syncing:false,canToggle:false});
}
function poll(p,show,action='energy'){
 if(!p.liveMode||!p.data.moduleKey||p.energyBusy)return;
 cancel(p);
 if(!getApp().trial||p.data.scanState!=='account'){leave(p);p.goHome();return}
 const ticket=p.energyTicket;
 const valid=()=>p.liveMode&&p.energyTicket===ticket&&p.data.moduleKey&&p.data.scanState==='account'&&getApp().trial;
 p.energyBusy=true;
 p.setData({syncing:true});
 function finish(response){
   if(!valid()||!p.energyBusy)return;
   p.energyBusy=false;p.energyTask=null;
   let d=response&&response.statusCode===200&&response.data||{};
   let state=d.state;
   let usable=['live','stale'].includes(state);
   if(!['live','stale','off','waiting','unlinked'].includes(state)||state!=='unlinked'&&!Number.isInteger(d.revision)){
     usable=false;state='error';
   }
   if(usable){
     try{
       const r=d.record;
       if(!Number.isFinite(d.now)||d.now-r.end>35||d.now<r.end-5)state='stale';
       if(!r||!r.end||!r.start||!Array.isArray(r.metrics)||r.metrics.length!==4||
            !r.products||!r.products.length||r.end<=r.start)throw Error('snapshot');

       p.energyRecord=r;
       show(p,p.data.moduleKey,{},true);
       if(state==='live'){
         const seconds=Math.min(35,36-(d.now-r.end));
         if(seconds>0)p.expireTimer=setTimeout(()=>{
            if(valid())p.setData({syncState:'stale',syncLabel:states.stale});
         },seconds*1000);
         else state='stale';
       }
     }catch(e){usable=false;state='error'}
   }
   if(!usable){p.energyRecord=null;p.setData({model:null,selection:null,expanded:-1})}
   p.energyRevision=state==='error'?0:d.revision||0;
   p.setData({syncState:state,syncLabel:states[state],syncNote:notes[state]||'',syncing:false,
      canToggle:!!p.energyRevision});
   if(['live','stale','waiting','error'].includes(state)){
     p.energyTimer=setTimeout(()=>poll(p,show),state==='error'?30000:12000);
   }
 }
 const fail=()=>finish(null);
 wx.login({timeout:6500,fail,success:({code})=>{
   if(!valid()||!code)return fail();
   const data={action,code};
   if(action!=='energy')data.revision=p.energyRevision;
   p.energyTask=wx.request({url:'https://staging.example.com/api/v2/account/web-login/mini/choice',
     method:'POST',timeout:8000,data,success:finish,fail});
 }});
}
function open(p,key,show){
 if(!p.liveMode){
    leave(p,true);
    p.setData({moduleKey:key});
    poll(p,show);
 }else if(p.energyRecord)show(p,key);
 else p.setData({moduleKey:key});
}
function toggle(p,show){
 if(!p.liveMode||!p.data.canToggle||p.energyBusy||!p.energyRevision)return;
 const enable=p.data.syncState==='off',revision=p.energyRevision;
 wx.showModal({
   title:enable?'开启仿真同步？':'关闭仿真同步？',
   content:enable?'将智造一厂的园区汇总、产品足迹与报告同步至测试云。仅本次联验，不开通付费权益。':
      '停止本次仿真数据同步并撤下云端快照。电脑仍继续采集，已存记录不受影响。',
   confirmText:enable?'开启同步':'关闭同步',
   success:res=>{
     if(!res.confirm||!p.liveMode||p.energyRevision!==revision)return;
     if(!p.energyBusy)poll(p,show,enable?'energy-on':'energy-off');
     else if(wx.showToast)wx.showToast({title:'正在刷新，请稍后操作',icon:'none'});
   }
 });
}
module.exports={open,poll,toggle,leave};
