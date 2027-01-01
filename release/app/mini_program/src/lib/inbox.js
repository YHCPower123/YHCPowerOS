const endpoint='/api/v2/account/web-login/mini/messages';
const kinds=[
  {key:'account',name:'充值与套餐',short:'账户',icon:'profile',text:'充值到账、源力点到账、套餐开通'},
  {key:'project',name:'项目到期',short:'项目',icon:'box',text:'云端临时项目，以及项目的证照、保险、质保快到期时'},
  {key:'article',name:'文章与公告',short:'文章',icon:'article',text:'新文章和平台通知'},
  {key:'alarm',name:'设备告警',short:'告警',icon:'alarm',text:'能碳监测里的告警'}
];
const kind=key=>kinds.find(k=>k.key===key);
const problems={
  MINI_SAME_WECHAT_UNAVAILABLE:'未能确认是同一个微信，公众号消息没有开启。',
  MINI_SERVICE_UNAVAILABLE:'暂时无法向微信核对关注状态，原设置未改变。',
  MINI_FOLLOW_REQUIRED:'请先关注公众号并完成核验。'
};
function stamp(s) {
  if (!Number.isSafeInteger(s)||s<1)return '';
  const t=new Date(s*1000), pad=n=>String(n).padStart(2,'0');
  return [t.getFullYear(),pad(t.getMonth()+1),pad(t.getDate())].join('-')+' '+pad(t.getHours())+':'+pad(t.getMinutes());
}
const word=v=>typeof v==='string'?v:'';
// One WeChat request takes three templates at most. The kinds with the fewest permissions left come first.
function wanted(accounts){
  const open=accounts.filter(a=>a.via==='mini'&&a.template).sort((a,b)=>a.allowed-b.allowed);
  return [...new Set(open.map(a=>a.template))].slice(0,3);
}
function status(a){
  if(a.via==='off')return '不接收微信通知';
  if(a.via==='service')return a.service?'通过公众号通知':'公众号通知暂未开通，消息会留在小程序里';
  if(!a.template)return '消息会留在小程序里';
  return a.allowed?'还可以收到 '+a.allowed+' 条微信通知':'消息会留在小程序里，允许后才有微信通知';
}
module.exports={
  kinds,
  data:{accounts:[],canAllow:false,notice:'',bound:false,rows:[],busy:false,hint:'',filter:'all',
        tabs:[{key:'all',name:'全部'},...kinds.map(k=>({key:k.key,name:k.short}))]},
  onShow(){
    this.visible=true;
    this.load();
  },
  allow(){
    const templates=wanted(this.data.accounts);
    if(!this.visible||this.data.busy||!templates.length)return;
    const declined=r=>this.setData({busy:false,notice:r&&r.errCode===20004?'微信里关闭了本小程序的通知，请在右上角“设置”里打开。'
      :'没有允许微信通知，消息会留在小程序里。'});
    if(typeof wx.requestSubscribeMessage!=='function')return declined();
    this.setData({busy:true,notice:''});
    wx.requestSubscribeMessage({tmplIds:templates,fail:declined,success:r=>{
      const accepted=templates.filter(t=>r[t]==='accept');
      if(!accepted.length)return declined();
      const args={action:'consent',templates:accepted};
      // WeChat has the permission now, so it is recorded even when the page is gone.
      if(!this.visible)return this.send(args,()=>{},()=>{});
      this.setData({busy:false});
      this.chooseRoute(args);
    }});
  },
  select(e) {
    if(this.data.busy)return;
    const {topic,via}=e.currentTarget.dataset;
    const row=this.data.accounts.find(a=>a.topic===topic);
    if(!row||!row.choices.some(c=>c.id===via)||row.via===via)return;
    if(via==='service'&&!this.data.bound){
      this.setData({notice:'要用公众号接收，请先点下方的“核验关注”。当前设置未变。'});
      return;
    }
    this.chooseRoute({action:'channel',via,topic});
  },
  bindService(){
    if(this.data.busy||this.data.bound||!getApp().miniEntryEnabled)return;
    wx.navigateTo({url:'/pages/notification/index?action=follow',fail:()=>this.setData({notice:'核验页没有打开，原设置未变。'})});
  },
  unbindService(){wx.showModal({title:'不再使用公众号接收？',content:'原来用公众号接收的消息会改用小程序。',success:r=>{if(r.confirm)this.chooseRoute({action:'unbind'})}})},
  send(args,done,fail){
    wx.login({timeout:8000,fail:()=>fail(),success:({code})=>{
      if(!code)return fail();
      wx.request({url:getApp().origin+endpoint.replace('/messages','/choice'),method:'POST',timeout:10000,data:{code,...args},fail:()=>fail(),
        success:({statusCode,data})=>statusCode===200&&data?done(data):fail(data&&data.detail)});
    }});
  },
  chooseRoute(args){
    if(this.data.busy||!getApp().miniEntryEnabled)return;
    const seq=this.seq=(this.seq||0)+1;
    this.setData({busy:true,notice:''});
    const current=run=>value=>{if(seq===this.seq)run(value)};
    this.send(args,current(()=>{
      this.setData({notice:{consent:'已允许微信通知。',unbind:'已改用小程序接收。'}[args.action]||'已保存。'});
      if(this.visible)this.load();
    }),current(reason=>this.setData({busy:false,notice:problems[reason]||'没有保存成功，请刷新后重试。'})));
  },
  clearLoad(){
    if(this.readTimer!=null)clearTimeout(this.readTimer);
    this.readTimer=null;
  },
  backHome(){
    wx.reLaunch({url:'/pages/workspace/index'});
  },
  refreshInbox(){
    if(!this.data.busy)this.load();
  },
  load(){
    this.clearLoad();
    const seq=this.seq=(this.seq||0)+1;
    // Keep the position of the setting being edited until its refresh completes.
    // onHide always empties the page before a different account can be shown.
    this.setData({busy:true,hint:''});
    const fail=(hint)=>{
      if(this.seq!==seq)return;
      this.clearLoad();
      this.seq++;
      this.rows=[];
      this.setData({rows:[],accounts:[],canAllow:false,bound:false,busy:false,hint:typeof hint==='string'?hint:'暂时无法读取消息，请检查网络和登录状态后刷新。'});
    };
    this.rows=[];
    if(!getApp().miniEntryEnabled)return fail();
    this.readTimer=setTimeout(()=>fail('读取超时，请刷新消息。'),20000);
    wx.login({timeout:8000,fail:()=>fail(),success:({code})=>{
      if(!code||seq!==this.seq)return fail();
      wx.request({url:getApp().origin+endpoint,method:'POST',timeout:10000,data:{code},fail:()=>fail(),success:({statusCode,data})=>{
        if(seq!==this.seq)return;
        if(statusCode!==200||!data||!Array.isArray(data.rows))return fail();
        this.clearLoad();
        this.rows=data.rows.filter(r=>r&&kind(r.kind)).map((r,i)=>({
          rowKey:r.kind+String(i),
          kind:r.kind,name:kind(r.kind).name,icon:kind(r.kind).icon,title:word(r.title),detail:word(r.detail),time:stamp(r.at),
          article:word(r.article),message:r.message==null?'':String(r.message),
          projects:r.kind==='project'&&word(r.title).startsWith('云端')&&!getApp().released,   // The others are in 项目档案, on the computer.
          status:r.kind==='alarm'?({ack:'已确认',ended:'已结束',new:'待确认'}[r.state]||''):''
        }));
        const accounts=kinds.filter(k=>!data.topics||!data.topics[k.key]||data.topics[k.key].enabled!==false).map(k=>{
          const more=(data.topics||{})[k.key]||{};
          const row={topic:k.key,name:k.name,icon:k.icon,text:k.text,via:(data.channels||{})[k.key]||'mini',
            template:word(more.template),allowed:Number(more.allowed)||0,service:more.service===true,
            // WeChat lets official accounts send no articles this way.
            choices:[{id:'mini',text:'小程序'},...(k.key==='article'?[]:[{id:'service',text:'公众号'}]),{id:'off',text:'不接收'}]};
          return {...row,status:status(row)};
        });
        this.setData({accounts,canAllow:wanted(accounts).length>0,bound:data.serviceBound===true,busy:false});
        this.display(this.data.filter);
      }});
    }});
  },
  onHide(){
    this.clearLoad();
    this.visible=false;
    this.seq=(this.seq||0)+1;
    this.rows=[];
    this.setData({rows:[],accounts:[],canAllow:false,bound:false});
  },
  onUnload(){
    this.clearLoad();
    this.seq=(this.seq||0)+1;
    this.visible=false;
    this.rows=[];
  },
  display(filter){
    const rows=(this.rows||[]).filter(r=>filter==='all'||r.kind===filter);
    this.setData({filter,rows,hint:rows.length?'':'暂时没有可查看的消息。'});
  },
  choose(e){if(!this.data.busy && this.data.accounts.length)this.display(e.currentTarget.dataset.type)},
  open(e){
    const row=this.data.rows[e.currentTarget.dataset.index];
    if(!row||this.data.busy)return;
    if(row.kind==='alarm'&&/^[1-9][0-9]{14,15}$/.test(row.message||'')){
      wx.navigateTo({url:'/pages/alarm/index?message='+row.message});
    }
    if(row.projects)wx.navigateTo({url:'/pages/workspace/index?open=projects'});
    if(row.kind==='article'&&/^[a-zA-Z0-9_-]{1,100}$/.test(row.article||'')){
      wx.navigateTo({url:'/pages/workspace/index?article='+encodeURIComponent(row.article)});
    }
  }
};
