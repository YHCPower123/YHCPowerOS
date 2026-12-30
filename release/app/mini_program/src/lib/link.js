// 登录二维码可以是普通网址：<本站网址>/auth/wechat/go/<小程序代号>/<登录码>。
// 微信按网址开头打开小程序，并把整个网址编码后放在参数 q 里。
const login=/^https:\/\/[^/]+\/auth\/wechat\/go\//;
const form=/^\/auth\/wechat\/go\/[a-z0-9-]{1,32}\/([a-f0-9]{32}|test)$/;

// 不是登录网址返回 null，按普通打开处理。是登录网址时返回登录码，总后台的试扫码是 test；不属于 origin 或不完整时为空。
module.exports=(q,origin)=>{
  let link='';
  try{link=decodeURIComponent(String(q||''))}catch(e){return null}
  if(!login.test(link))return null;
  const found=origin&&link.indexOf(origin+'/')===0&&form.exec(link.slice(origin.length));
  return found?found[1]:'';
};
