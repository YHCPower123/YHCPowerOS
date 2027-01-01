const endpoint = '/api/v2/account/web-login/mini/start';
// Parts of the web workspace that open inside the mini program. Articles need no sign-in.
const webViews=['tariff','products','knowledge','account'];

// The native account and inbox share a page. A notification opens
// the standalone inbox, using the same view, handlers and server checks.
const projects=require('../../lib/projects.js');
const carbon=require('../../lib/carbon.js');
const stream=require('../../lib/live-carbon.js');
const inbox = require('../../lib/inbox.js');
const linkCode=require('../../lib/link.js');
const {data: inboxData, kinds, onShow: inboxShow, onHide: inboxHide, onUnload: inboxUnload, ...actions} = inbox;

Page({
  ...actions,...projects.actions,
  data: { ...projects.defaults,...inboxData, inboxOpen:false, modules:carbon.menus, moduleKey:'', selection:null, model:null,cloud:false,syncing:false,syncState:'',canToggle:false,
          navigation:[{key:'home',name:'首页'},{key:'messages',name:'消息'},{key:'profile',name:'用户管理'}],
          tools:[{view:'tariff',icon:'bolt',name:'电价查询',text:'分时电价与时段'},{view:'products',icon:'box',name:'产品库',text:'设备型号与参数'},
                 {view:'knowledge',icon:'book',name:'知识库',text:'行业知识与指南'}],
          topics:kinds,
          tab:'home', guide:false, settings:false, phoneOpen:false, today:'', scanState: 'home', admin:false, released:false, invited:false, nickname:'', profile:false, url: '', busy: false, message: '', verifying: false, verified: false, linkRequired: false },

  onLoad(options) {
    const app=getApp();
    // An ordinary link that WeChat opened here can carry the same sign-in code as a mini program code.
    const code=linkCode(options&&options.q,app.origin);
    if(code!==null){
      if(app.miniEntryEnabled&&code==='test'){
        this.setData({scanState:'error',message:'设置正确，可以在总后台换成平台二维码了。'});
        return;
      }
      options={scene:code};
    }
    // Render ordinary entry from the initial native page data, without waiting for login.
    // Explicit flows supersede it before any user interaction.
    if(!app.miniEntryEnabled||options&&(options.login==='1'||['projects','work'].includes(options.open)||options.verifyPhone==='1'||
        options.alarmTrial==='1'||options.browse||options.article||Object.prototype.hasOwnProperty.call(options,'scene'))){
      this.setData({scanState:''});
    }
    const date=new Date();
    this.setData({trialCloud:!!app.trial,released:!!app.released,today:(date.getMonth()+1)+'月'+date.getDate()+'日  星期'+'日一二三四五六'[date.getDay()]});
    if (app.miniEntryEnabled && options && /^i\.[A-Za-z0-9_-]{22}$/.test(options.scene || '')) {
      // A promotion code. It only accompanies a first registration made from this page.
      this.invite=options.scene;
      this.setData({tab:'profile',scanState:'home',invited:true});
      this.openAccount();
      return;
    }
    if (options && Object.prototype.hasOwnProperty.call(options,'scene')) {
      if (!getApp().miniEntryEnabled || !/^[a-f0-9]{32}$/.test(options.scene || '')) {
        this.setData({scanState:'error', message:'登录码无效，请从原设备重新获取。'});
        return;
      }
      this.scene=options.scene;
      this.authorizeScan('identify');
      return;
    }
    if (getApp().energyAlarmEnabled && options && options.alarmTrial === '1') {
      wx.redirectTo({ url: '/pages/alarm/index?pair=1' });
      return;
    }
    if (getApp().miniEntryEnabled && options && /^[a-zA-Z0-9_-]{1,100}$/.test(options.article||'')) {
      this.setData({url:getApp().origin+'/workspace?entry=mini&view=knowledge&article='+encodeURIComponent(options.article)});
      return;
    }
    if (options && options.verifyPhone === '1') {
      this.setData({ verifying: true });
      return;
    }
    if (app.miniEntryEnabled && options && webViews.includes(options.browse)) {
      this.setData({scanState:''});
      if(options.browse==='knowledge'&&options.member!=='1')this.openArticles();
      else{
        this.webView=options.browse;
        this.signIn();
      }
      return;
    }
    if (app.miniEntryEnabled && options && ['projects','work'].includes(options.open)){
      if(wx.setNavigationBarTitle)wx.setNavigationBarTitle({title:'项目库'});
      this.setData({libOpen:true,scanState:'library'});
      return;
    }
    if (options && options.login === '1') {
      this.returnToWorkspace = options.return === '1';
      if (getApp().miniEntryEnabled) {
        this.setData({tab:'profile',scanState:'home'});
        this.openAccount();
      }
      else this.signIn();
    } else if(app.miniEntryEnabled) {
      this.ordinaryEntry=true;
      this.setData({scanState:'home'});
    }
    else this.setData({ url: getApp().origin + '/workspace?entry=mini' });
  },

  onReady(){
    if(this.hasPainted)return;
    if(!this.ordinaryEntry){this.hasPainted=true;return}
    this.checkFirstLayout();
  },
  checkFirstLayout(){
    if(this.hasPainted||this.closed||this.hidden||!this.ordinaryEntry)return;
    const current=this.layoutId=(this.layoutId||0)+1;
    const visible=()=>{
      if(this.closed||this.hidden||current!==this.layoutId||this.hasPainted)return;
      this.hasPainted=true;
      this.homeReady();
    };
    if(typeof wx.createSelectorQuery!=='function')return visible();
    // A page can reach onReady while a QR launch still has an empty view.
    // Check only geometry; never collect launch parameters or view text.
    let retried=false;
    const read=()=>{
      if(this.closed||this.hidden||current!==this.layoutId)return;
      const measure=rect=>{
        if(this.closed||this.hidden||current!==this.layoutId||this.hasPainted)return;
        if(rect&&rect.width>0&&rect.height>0)return visible();
        if(!retried){retried=true;setTimeout(read,160)}
      };
      try{wx.createSelectorQuery().select('#native-home').boundingClientRect(measure).exec()}
      catch(e){measure(null)}
    };
    if(typeof wx.nextTick==='function')wx.nextTick(read);
    else read();
  },
  homeReady(){
    const app=getApp();
    if(typeof app.cancelHomeCheck==='function')app.cancelHomeCheck();
    // Guest content is local. Only a registered identity, verified afresh by
    // this WeChat, can open the account. No local login or subscription flag.
    if((app.trial||app.released)&&this.data.scanState==='home'&&!this.data.busy)this.checkAccount(true);
  },
  resumeHome(){
    if(!this.ordinaryEntry||this.data.busy||this.data.guide||this.data.scanState==='new')return;
    this.goHome();
  },
  nicknameInput(e){this.setData({nickname:e.detail.value||''})},
  openAccount(){
    if(this.data.busy||!getApp().miniEntryEnabled)return;
    if(this.data.scanState==='home'&&this.guest)return this.setData({scanState:'new',message:''});
    this.checkAccount(false);
  },
  checkAccount(passive){
    if(this.data.busy||!getApp().miniEntryEnabled)return;
    const registering=!passive&&this.data.scanState==='new';
    const nickname=this.data.nickname.trim();
    if(registering&&!nickname)return this.setData({message:'请填写用户名，或选择微信昵称。'});
    this.setData({busy:true,message:''});
    const ticket=this.lookupId=(this.lookupId||0)+1;
    const fail=()=>{
      if(ticket!==this.lookupId)return;
      this.lookupId++;
      if(this.data.cloud&&this.data.moduleKey&&!this.liveMode)this.goHome();
      this.setData({busy:false,message:passive?'暂时无法识别账号，仍可浏览公开内容。':'暂时无法核实账号，请稍后再试。'});
      this.followTap();
    };
    wx.login({timeout:7000,fail,success:({code})=>{
      if(!code||ticket!==this.lookupId)return fail();
      wx.request({url:getApp().origin+'/api/v2/account/web-login/mini/choice',method:'POST',timeout:8000,
        data:registering?{code,action:'register',nickname,...(this.invite?{invite:this.invite}:{})}:{code,action:'lookup'},fail,
        success:({statusCode,data})=>{
          if(ticket!==this.lookupId)return;
          if(statusCode!==200||!data)return fail();
          if(!registering&&data.state==='register'){
            this.endEnergyLookup();
            this.guest=true;
            this.setData({busy:false,scanState:passive?'home':'new'});
            return passive?this.followTap():undefined;
          }
          if(data.state!==(registering?'registered':'known'))return fail();
          this.guest=false;
          const known=!!this.invite&&!registering;
          this.invite=null;
          this.setData({busy:false,invited:false,message:known?'你已注册过源和储，推荐只对首次注册有效。':'',scanState:'account',nickname:data.nickname||nickname,guide:registering});
          if(this.data.moduleKey&&!this.liveMode&&getApp().trial)stream.open(this,this.data.moduleKey,carbon.show);
          if(this.returnToWorkspace)return this.signIn();
          if(!registering&&this.data.tab==='messages')this.toMessages();
          this.followTap();
        }});
    }});
  },
  endEnergyLookup(){
    if(this.data.moduleKey&&!this.liveMode&&this.data.cloud){
      this.setData({cloud:false,syncing:false,selection:null});
      carbon.show(this,this.data.moduleKey);
    }
  },
  dismissGuide(){this.goHome()},
  goHome(){
    if(this.liveMode)stream.leave(this);
    if(this.data.libOpen){
      this.setData({moduleKey:'',model:null,cloud:false});
      this.up();projects.load(this);return;
    }
    if(this.data.inboxOpen)this.exitInbox();
    this.scene=null;
    this.setData({tab:'home',cloud:false,moduleKey:'',guide:false,phoneOpen:false,settings:false,message:'',
      nickname:this.data.scanState==='new'?'':this.data.nickname,
      scanState:['confirmed','account'].includes(this.data.scanState)?'account':'home'});
    this.up();
  },
  up(){if(wx.pageScrollTo)wx.pageScrollTo({scrollTop:0,duration:0})},
  switchTab(e){
    const tab=e.currentTarget.dataset.tab;
    if(!['home','messages','profile'].includes(tab)||this.data.guide)return;
    if(this.liveMode)stream.leave(this);
    if(tab==='messages' && this.data.scanState==='account')return this.toMessages();
    if(this.data.inboxOpen)this.exitInbox();
    this.setData({tab,cloud:false,moduleKey:'',settings:false,phoneOpen:false,message:''});
    this.up();
  },
  manage(){
    if(this.data.scanState==='home')return this.openAccount();
    if(!['account','confirmed'].includes(this.data.scanState)||this.data.busy)return;
    this.openInbox(true,'all');
  },
  cloudSettings(){
    if(!getApp().trial||this.data.scanState!=='account'||this.data.guide)return;
    this.setData({tab:'home'});
    stream.open(this,'park',carbon.show);
    this.up();
  },
  openModule(e){
    if(this.data.libOpen&&(!getApp().trial||this.data.scanState!=='account'))return;
    const key=e.currentTarget.dataset.key;
    if(!this.data.guide && this.data.tab==='home' && getApp().miniEntryEnabled){
      if(!carbon.menus.some(m=>m.key===key))return;
      if(getApp().trial&&this.data.scanState==='home'&&this.data.busy){
        this.setData({moduleKey:key,cloud:true,model:null,syncState:'loading',syncLabel:'正在识别账号',syncNote:'正在连接测试云…',syncing:true});
        return;
      }
      if(getApp().trial&&this.data.scanState==='account')stream.open(this,key,carbon.show);
      else carbon.show(this,key);
      this.up();
    }
  },
  refreshEnergy(){stream.poll(this,carbon.show)},
  toggleEnergy(){stream.toggle(this,carbon.show)},
  pickDay(e){carbon.show(this,this.data.moduleKey,{period:Number(e.detail.value)})},
  pickMetric(e){carbon.show(this,'park',{metric:Number(e.currentTarget.dataset.index)})},
  pickHour(e){carbon.show(this,'park',{hour:Number(e.currentTarget.dataset.index)})},
  pickProduct(e){carbon.show(this,this.data.moduleKey,{product:Number(e.currentTarget.dataset.index)})},
  toggleStage(e){
    const i=Number(e.currentTarget.dataset.index);
    this.setData({expanded:this.data.expanded===i?-1:i});
  },
  togglePhone(){this.setData({phoneOpen:!this.data.phoneOpen,message:''})},
  openWeb(e){
    const view=e.currentTarget.dataset.view;
    if(!webViews.includes(view))return;
    // The account is still being recognised: remember the tap instead of ignoring it.
    if(this.data.busy){this.tapped=view;return}
    const known=this.data.scanState==='account';
    if(view!=='knowledge'&&!known)return this.openAccount();
    this.navigate('browse='+view+(view==='knowledge'&&known?'&member=1':''));
  },
  openBuild(){wx.navigateTo({url:'/pages/build/index',fail:()=>this.setData({message:'暂时打不开，请返回后重试。'})})},
  openTeam(){wx.navigateTo({url:'/pages/team/index',fail:()=>this.setData({message:'暂时打不开，请返回后重试。'})})},
  followTap(){
    const view=this.tapped;
    this.tapped='';
    if(view&&!this.hidden&&!this.closed&&this.data.tab==='home')this.openWeb({currentTarget:{dataset:{view}}});
  },
  // Free articles, without an account.
  openArticles(){this.setData({busy:false,url:getApp().origin+'/workspace?entry=mini&view=knowledge'})},
  navigate(query){
    wx.navigateTo({url:'/pages/workspace/index?'+query,fail:()=>this.setData({message:'暂时打不开，请返回后重试。'})});
  },
  enterWorkspace(){
    if(!['account','confirmed'].includes(this.data.scanState))return this.openAccount();
    // The released version opens the signed-in web workspace; the native project list is on trial.
    if(this.data.released){this.webView='projects';return this.signIn()}
    this.navigate('open=projects');
  },
  privacy(){
    const fail=()=>this.setData({message:'暂时无法打开微信隐私保护指引，请稍后再试。'});
    if(typeof wx.openPrivacyContract!=='function')return fail();
    wx.openPrivacyContract({fail});
  },
  authorizeScan(action) {
    if (!getApp().miniEntryEnabled || !this.scene || this.data.busy) return;
    const scene=this.scene;
    this.setData({busy:true,scanState:'checking',message:''});
    const fail=()=>this.setData({busy:false,scanState:'error',message:'登录码已失效或身份核验未完成，请回原设备刷新。'});
    wx.login({fail, success:({code})=>{
      if(!code)return fail();
      wx.request({url:getApp().origin+'/api/v2/account/web-login/mini/authorize',method:'POST',
        data:{code,scene,action,...(action==='register'&&this.data.nickname.trim()?{nickname:this.data.nickname.trim()}:{})},fail,success:({statusCode,data})=>{
          const state=data&&data.state;
          if (statusCode!==200 || this.scene!==scene ||
              !(action==='identify'? ['known','register'].includes(state):state==='confirmed'))return fail();
          this.setData({busy:false,scanState:state,admin:data.target==='admin',
            guide:state==='confirmed'&&action==='register'});
        }});
    }});
  },

  approve() {
    if(this.data.scanState==='known')this.authorizeScan('confirm');
    else if(this.data.scanState==='register'){
      if(!this.data.nickname.trim())return this.setData({message:'请填写用户名，或选择微信昵称。'});
      this.authorizeScan('register');
    }
  },

  toMessages(e) {
    const filter=e&&e.currentTarget&&e.currentTarget.dataset.filter;
    if(filter && this.data.scanState==='home'){
      this.setData({tab:'messages'});
      this.up();
      return;
    }
    this.openInbox(false,kinds.some(k=>k.key===filter)?filter:'all');
  },
  openInbox(settings,filter){
    if(this.data.inboxOpen || this.data.busy || !getApp().miniEntryEnabled ||
        !['confirmed','account'].includes(this.data.scanState)) return;
    // Change the view and selected tab together. Never show the guest form
    // between two renders of a registered user's message list.
    if(this.liveMode)stream.leave(this);
    this.setData({...inboxData,inboxOpen:true,moduleKey:'',settings,filter,guide:false,phoneOpen:false,message:'',
      scanState:settings?'account':this.data.scanState,tab:settings?'profile':'messages'});
    this.up();
    inboxShow.call(this);
  },
  exitInbox() {
    if(!this.data.inboxOpen)return;
    inboxUnload.call(this);
    this.setData({...inboxData,inboxOpen:false,settings:false,tab:'profile'});
    wx.pageScrollTo && wx.pageScrollTo({scrollTop:0,duration:0});
  },
  onShow(){
    const returning=this.hidden;
    this.hidden=false;
    if(this.data.libOpen&&!this.liveMode)return projects.load(this);
    if(returning&&this.ordinaryEntry&&!this.hasPainted)this.checkFirstLayout();
    if(this.liveMode)stream.poll(this,carbon.show);if(this.data.inboxOpen)inboxShow.call(this) },
  onHide(){ this.hidden=true;if(this.data.libOpen)projects.hide(this);if(this.liveMode)stream.leave(this,true);if(this.data.inboxOpen)inboxHide.call(this) },
  onUnload(){ this.closed=true;if(this.data.libOpen)projects.hide(this);if(this.liveMode)stream.leave(this);this.lookupId=(this.lookupId||0)+1;this.scene=null;if(this.data.inboxOpen)inboxUnload.call(this) },

  signIn() {
    if (this.data.busy) return;
    this.setData({ url: '', busy: true, message: '' });
    const fail = () => this.webView === 'knowledge' ? this.openArticles()
      : this.setData({ busy: false, message: '微信登录未完成。请重新登录。' });
    wx.login({
      success: ({ code }) => {
        if (!code) return fail();
        wx.request({
          url: getApp().origin + endpoint,
          method: 'POST',
          header: { 'content-type': 'application/json' },
          data: { code },
          success: ({ statusCode, data }) => {
            const url = data && data.url;
            if (statusCode !== 200 || typeof url !== 'string' || !url.startsWith(getApp().origin + '/mini-login#') ||
                !/^[A-Za-z0-9_-]{43}$/.test(url.slice((getApp().origin + '/mini-login#').length))) return fail();
            this.setData({ url: this.returnToWorkspace ? url + '.return' : this.webView ? url + '.' + this.webView : url, busy: false });
          },
          fail,
        });
      },
      fail,
    });
  },

  verifyPhone({ detail }) {
    if (this.data.busy || this.data.verified) return;
    const phoneCode = detail && detail.code;
    if (!phoneCode) {
      this.setData({ message: '没有完成授权，可以重新验证。' });
      return;
    }
    this.setData({ busy: true, linkRequired: false, message: '正在绑定…' });
    const fail = (message = '手机号验证暂未完成，请重试。') => this.setData({ busy: false, message });
    wx.login({
      success: ({ code }) => {
        if (!code) return fail();
        wx.request({
          url: getApp().origin + '/api/v2/account/web-login/mini/verify-phone',
          method: 'POST',
          header: { 'content-type': 'application/json' },
          data: { code, phoneCode },
          success: ({ statusCode, data }) => {
            if (statusCode === 200 && data && data.verified === true) {
              return this.setData({ busy: false, verified: true, message: '手机号已验证。' });
            }
            if (data && data.detail === 'MINI_PHONE_LINK_REQUIRED') {
              this.setData({ linkRequired: true });
              return fail('请先登录源和储小程序，再回来验证手机号。');
            }
            if (data && data.detail === 'MINI_PHONE_CONFLICT') return fail('手机号与现有绑定不一致，请联系平台处理。');
            if (data && data.detail === 'MINI_PHONE_UNAVAILABLE') return fail('微信手机号服务暂不可用，请稍后重试。');
            fail();
          },
          fail: () => fail(),
        });
      },
      fail: () => fail(),
    });
  },

  linkAccount() {
    wx.navigateTo({
      url: '/pages/workspace/index?login=1&return=1',
      fail: () => this.setData({ message: '暂时无法打开登录，请重试。' }),
    });
  },

  backFromVerification() {
    wx.navigateBack({ fail: () => wx.redirectTo({ url: '/pages/workspace/index' }) });
  },

  webError() {
    this.setData({ url: '', message: '页面暂时打不开，请返回后重试。' });
  },
});
