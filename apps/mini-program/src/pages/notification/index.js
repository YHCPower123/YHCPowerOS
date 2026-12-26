const site=require('../../site.js');
const base=()=>getApp().origin+'/api/v2/account/web-login/mini/';
const provider='https://open.weixin.qq.com/connect/oauth2/authorize?';
function matches(url){
  if(typeof url!=='string'||!url.startsWith(provider)||!url.endsWith('#wechat_redirect'))return false;
  try{
    const chunks=url.slice(provider.length,-'#wechat_redirect'.length).split('&');
    const values={};
    for(const entry of chunks){
      const [key,val]=entry.split('=');
      if(!['appid','redirect_uri','response_type','scope','state'].includes(key)||!val||values[key])return false;
      values[key]=decodeURIComponent(val);
    }
    return chunks.length===5&&values.appid===site.officialAppId&&values.redirect_uri===base()+'notice-callback'&&
      values.scope==='snsapi_base'&&values.response_type==='code'&&/^[a-f0-9]{48}$/.test(values.state);
  }catch(_){return false}
}
Page({
  data:{url:'',failed:false,message:'正在连接源和储…'},
  onLoad(options={}){
    this.active=true;
    this.arm();
    if(!getApp().miniEntryEnabled)return this.fail('请从源和储小程序进入。');
    if(options.action!=='follow')return this.fail('请从消息设置进入。');
    // Start the proof on this page. Do not put OAuth URL or state into navigation parameters.
    wx.login({timeout:8000,fail:()=>this.fail('微信未完成身份核验，接收设置没有改变。'),success:r=>{
      if(!this.active||this.data.failed)return;
      if(!r||!r.code)return this.fail('未获得微信登录凭证，接收设置没有改变。');
      wx.request({url:base()+'choice',method:'POST',data:{action:'bind',code:r.code},timeout:10000,
        fail:()=>this.fail('暂时无法连接，原设置已保留。'),
        success:({statusCode,data})=>{
          if(!this.active||this.data.failed)return;
          if(statusCode!==200||!data||!matches(data.url)){
            return this.fail(data&&data.detail==='MINI_SAME_WECHAT_UNAVAILABLE'?
              '暂时无法确认两个入口属于同一微信，公众号消息没有开启。':'暂时无法取得核验页面，原设置已保留。');
          }
          this.show(data.url);
        }
      });
    }});
  },
  arm(){
    clearTimeout(this.deadline);
    this.deadline=setTimeout(()=>this.fail('连接超时。请返回后重试。'),20000);
  },
  show(url){this.arm();this.setData({url,message:'正在打开微信公众号页面…'})},
  loaded(){clearTimeout(this.deadline)},
  fail(message){
    clearTimeout(this.deadline);
    if(this.active)this.setData({url:'',failed:true,message:typeof message==='string'?message:'微信页面未能打开，请返回后重试。'});
  },
  back(){wx.navigateBack({delta:1})},
  onUnload(){this.active=false;clearTimeout(this.deadline)}
});
