// Requests of 工程记录. The one-time code of WeChat is changed for a ticket that serves some minutes;
// when the server no longer knows the ticket, one more code is asked for and the request is sent again.
const base='/api/v2/account/web-login/mini/build';
let ticket='';
const texts={
  BUILD_SITE_STORAGE_FULL:'网站存放文件的空间用完了，请联系管理员。',
  BUILD_STORAGE_FULL:'文件空间用完了，请让项目负责人在电脑上购买空间。',
  BUILD_FILE_TOO_LARGE:'照片太大，请重新拍一张。',
  BUILD_FILE_NOT_KEPT:'网站现在存不了照片，请稍后再传。',
  BUILD_FILE_UNREADABLE:'这个文件现在读不出来，请稍后再试。',
  BUILD_FILE_NOT_ON_SERVER:'这个文件已从云端清理，请在保存过它的电脑上打开。',
  BUILD_STEP_CONFIRMED:'这个环节已经确认，不能再修改。',
  BUILD_NOT_ALLOWED:'只能作废自己上传的照片。',
  BUILD_STEP_UNKNOWN:'没有找到这个环节，请返回后再看。',
  PROJECT_UNKNOWN:'没有找到这个项目，可能已不再共享给你。'
};
const offline='暂时连不上，请检查网络后重试。';
function detailOf(data){
  if(data instanceof ArrayBuffer){
    try{data=JSON.parse(String.fromCharCode(...new Uint8Array(data).slice(0,500)))}catch(e){return ''}
  }
  return String(data&&data.detail||'');
}
function sign(done,failed){
  wx.login({timeout:8000,fail:()=>failed(offline),success:({code})=>{
    if(!code)return failed(offline);
    wx.request({url:getApp().origin+base,method:'POST',timeout:15000,data:{code},fail:()=>failed(offline),success:({statusCode,data})=>{
      if(statusCode===200&&data&&data.ticket){ticket=data.ticket;return done()}
      failed([401,403,404].includes(statusCode)?'':offline);   // An empty reason: sign in first.
    }});
  }});
}
function ask(options,done,failed,again){
  if(!ticket)return sign(()=>ask(options,done,failed,true),failed);
  const {path='',header={},...rest}=options;
  wx.request({timeout:60000,...rest,url:getApp().origin+base+path,header:{...header,'X-Mini-Ticket':ticket},fail:()=>failed(offline),success:({statusCode,data})=>{
    if(statusCode===200)return done(data);
    if(statusCode===401){
      ticket='';
      return again?failed(''):ask(options,done,failed,true);
    }
    failed(texts[detailOf(data)]||(statusCode===413?texts.BUILD_FILE_TOO_LARGE:offline));
  }});
}
module.exports={ask:(options,done,failed)=>ask(options,done,failed,false),forget(){ticket=''}};
