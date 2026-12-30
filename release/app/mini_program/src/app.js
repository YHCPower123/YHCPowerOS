const site=require('./site.js');
const linkCode=require('./lib/link.js');
const homePath='pages/workspace/index';
const scanScenes=[1011,1012,1013,1017,1047,1048,1049];
const businessKeys=['scene','login','open','article','verifyPhone','alarmTrial','browse','action',
  'pair','message','topic','receipt','subscribe','return','code','state'];
function ordinary(options){
  if(!options)return false;
  const query=options.query||{};
  return linkCode(query.q)===null&&!businessKeys.some(key=>Object.prototype.hasOwnProperty.call(query,key));
}
function route(path){
  return String(path||'').replace(/^\/+/,'').replace(/\.html$/,'');
}
function directHome(options){
  return ordinary(options)&&(!options.path||route(options.path)===homePath);
}
function protectedFlow(p){
  if(!p)return false;
  const d=p.data||{};
  return !!(p.scene||d.busy||d.verifying||
     d.guide||['new','checking','register','known'].includes(d.scanState)||
     (!d.url&&!ordinary({query:p.options})));
}
function topPage(){
  if(typeof getCurrentPages!=='function')return null;
  const pages=getCurrentPages();
  return pages[pages.length-1];
}
App({
  // The released version works with the production site; trial and development with the test site, if there is one.
  origin:site.testOrigin||site.origin,
  released:false,
  energyAlarmEnabled:false,
  miniEntryEnabled:false,
  onLaunch(options){
    try {
      const mini=wx.getAccountInfoSync().miniProgram;
      const own=mini.appId===site.appId,testing=!!site.testOrigin&&['trial','develop'].includes(mini.envVersion);
      this.released=own&&!testing&&!!site.origin&&['release','trial','develop'].includes(mini.envVersion);
      this.origin=this.released?site.origin:site.testOrigin||site.origin;
      this.energyAlarmEnabled=own&&testing;
      this.miniEntryEnabled=this.released||this.energyAlarmEnabled;
      this.trial=this.energyAlarmEnabled&&mini.envVersion==='trial';
    }catch(e){this.released=this.miniEntryEnabled=this.energyAlarmEnabled=this.trial=false}
    this.cancelHomeCheck();
    this.returning=false;
    this.recovered=false;
    this.pendingHome=this.miniEntryEnabled&&directHome(options);
    this.away=false;
  },
  onShow(options){
    const fresh=this.away;
    this.away=false;
    const cold=this.pendingHome;
    const scanned=directHome(options)&&scanScenes.includes(Number(options.scene));
    if(!this.miniEntryEnabled||!directHome(options)){
      this.cancelHomeCheck();
      return;
    }
    if(!cold&&!scanned)return;
    if(fresh&&scanned){this.recovered=false;this.returning=false}
    if(this.returning||this.recovered)return;
    this.cancelHomeCheck();
    if(!cold&&scanned){
      const top=topPage();
      if(protectedFlow(top))return;
      if(top&&top.ordinaryEntry&&top.hasPainted&&route(top.route)===homePath&&typeof top.resumeHome==='function'){
        top.resumeHome();return;
      }
      if(top&&(route(top.route)!==homePath||top.data&&top.data.url)){
        this.recoverHome();return;
      }
    }
    // The app, an allocated page, and its first visible layout are three separate milestones.
    // Do not recycle an existing consent flow or treat a QR's transport metadata as navigation.
    this.homeCheck=setTimeout(()=>{
      this.homeCheck=null;
      const top=topPage();
      if(this.away||protectedFlow(top))return;
      const waiting=top&&(route(top.route)===homePath||(scanned&&!top.route))&&!top.hasPainted&&!(top.data&&top.data.url);
      if(!top||waiting)this.recoverHome();
    },scanned?1400:2500);
  },
  onPageNotFound(options){
    if(this.miniEntryEnabled&&ordinary(options))this.recoverHome();
    else wx.showToast({icon:'none',title:'入口已失效，请重新打开'});
  },
  recoverHome(){
    if(this.recovered||this.returning||this.away||!this.miniEntryEnabled||protectedFlow(topPage()))return;
    this.recovered=true;
    this.cancelHomeCheck();
    this.returning=true;
    const generation=this.homeGeneration;
    // Native feedback still works before a page is mounted. Never block touch
    // or leave it visible when WeChat suspends the view.
    if(typeof wx.showLoading==='function'&&typeof wx.hideLoading==='function'){
      this.homeProgress=setTimeout(()=>this.stopHomeProgress(),12000);
      wx.showLoading({title:'正在打开首页',mask:false});
    }
    const failure=()=>{
      if(generation!==this.homeGeneration||this.away)return;
      const top=topPage();
      if(protectedFlow(top)||top&&(top.hasPainted||top.route&&route(top.route)!==homePath))return;
      if(typeof wx.showModal!=='function')return wx.showToast({icon:'none',title:'首页暂时无法显示'});
      wx.showModal({title:'首页暂时无法显示',content:'可以重新打开首页，无需重新扫码。',confirmText:'打开首页',
        success:r=>{
          if(!r.confirm||this.away||generation!==this.homeGeneration||protectedFlow(topPage()))return;
          wx.reLaunch({url:'/'+homePath});
        }});
    };
    // Never copy QR parameters, authorizations or a subscription action into a retry.
    // Routing and rendering can complete out of order on a slow cold start.
    // Silence is not a route failure. Only an explicit platform rejection can
    // offer a manual retry, and a late first layout cancels it.
    wx.reLaunch({url:'/'+homePath,complete:()=>{this.returning=false},fail:()=>{
      this.returning=false;
      if(generation!==this.homeGeneration)return;
      this.stopHomeProgress();
      this.homeCheck=setTimeout(failure,3000);
    }});
  },
  stopHomeProgress(){
    if(this.homeProgress==null)return;
    clearTimeout(this.homeProgress);
    this.homeProgress=null;
    wx.hideLoading();
  },
  cancelHomeCheck(){
    this.stopHomeProgress();
    this.pendingHome=false;
    this.homeGeneration=(this.homeGeneration||0)+1;
    if(this.homeCheck!=null)clearTimeout(this.homeCheck);
    this.homeCheck=null;
  },
  onHide(){this.away=true;this.cancelHomeCheck()}
});
