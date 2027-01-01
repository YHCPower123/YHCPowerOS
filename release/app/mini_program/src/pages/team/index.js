// The team of the team edition in the mini program: who is in it, inviting a colleague by sending a card into WeChat,
// and joining from such a card. The server decides everything; the card only carries the invitation code.
const path='/api/v2/account/web-login/mini/team';
const roles={OWNER:'负责人',ADMIN:'管理员',MEMBER:'成员'};
const refused={
  TEAM_ALREADY_IN_ONE:'你已经在一个团队里了。一个账号只能加入一个团队。',
  TEAM_INVITE_UNKNOWN:'这个邀请已过期或被收回，请让同事重新发一次。',
  TEAM_FULL:'这个团队的名额已满，请联系团队负责人。',
  TEAM_NOT_ALLOWED:'邀请同事由团队负责人或管理员操作。',
  TEAM_TOO_MANY_INVITES:'有效的邀请太多了，请先在电脑上收回不用的。',
  TEAM_NONE:'你现在不在团队里。'
};
Page({
  data:{state:'loading',message:'',team:null,points:null,members:[],manages:false,invitedTo:'',share:null,canCreate:false},
  onLoad(options={}){
    this.invite=/^[A-Za-z0-9-]{8,20}$/.test(options.invite||'')?options.invite:'';
    if(!getApp().miniEntryEnabled)return this.stop('请从“用户管理”进入。');
    this.read();
  },
  onUnload(){this.closed=true},
  stop(message){if(!this.closed)this.setData({state:'failed',message})},
  send(body,done){
    const offline=()=>this.stop('暂时连不上，请检查网络后重试。');
    wx.login({timeout:8000,fail:offline,success:({code})=>{
      if(!code)return offline();
      wx.request({url:getApp().origin+path,method:'POST',timeout:15000,data:{code,...body},fail:offline,
        success:({statusCode,data})=>{
          if(this.closed)return;
          if(statusCode===200&&data)return done(data);
          const detail=data&&data.detail;
          if(refused[detail])return this.setData({state:this.data.team||this.data.invitedTo?'ready':'failed',message:refused[detail]});
          // Whoever opens a card without an account signs in first; the card works again afterwards.
          if([401,403,404].includes(statusCode))return this.setData({state:'signin',message:''});
          offline();
        }});
    }});
  },
  show(data,message=''){
    const team=data.team;
    this.setData({state:'ready',message,canCreate:!!data.canCreate,
      team:team?{name:team.name,role:roles[team.role]||'成员',count:team.members.length+' / '+team.seats,active:!!team.active}:null,
      // The wallet of the team, and what is left of the own monthly limit; no limit is null.
      points:team&&data.points?{balance:data.points.balance,left:data.points.left===null?'不限':Math.min(data.points.left,data.points.balance)+' 点'}:null,
      members:team?team.members.map(row=>({id:row.id,name:row.name+(row.me?'（我）':''),role:roles[row.role]||'成员'})):[],
      manages:!!team&&(team.role==='OWNER'||team.role==='ADMIN'),
      invitedTo:!team&&this.invite?(data.invitedTo||''):'',
      ...(!team&&this.invite&&data.invitedTo===null?{message:refused.TEAM_INVITE_UNKNOWN}:{})});
  },
  read(){
    this.setData({state:'loading',message:''});
    this.send({action:'read',...(this.invite?{invite:this.invite}:{})},data=>this.show(data));
  },
  again(){this.read()},
  join(){
    if(this.data.state!=='ready'||!this.invite)return;
    this.setData({state:'working'});
    this.send({action:'join',invite:this.invite},data=>{this.invite='';this.show(data,'已加入团队。')});
  },
  // The card needs its code before WeChat asks for it, so the code is fetched first and the send button appears after.
  prepare(){
    if(this.data.state!=='ready'||!this.data.manages)return;
    this.setData({state:'working'});
    this.send({action:'invite'},data=>{
      this.show(data);
      if(data.invite)this.setData({share:{code:data.invite.code,until:String(data.invite.expiresAt).slice(0,10)}});
    });
  },
  onShareAppMessage(){
    const share=this.data.share,team=this.data.team;
    if(!share||!team)return {title:'源和储',path:'/pages/workspace/index'};
    return {title:'邀请你加入团队「'+team.name+'」',path:'/pages/team/index?invite='+share.code};
  },
  home(){wx.reLaunch({url:'/pages/workspace/index'})}
});
