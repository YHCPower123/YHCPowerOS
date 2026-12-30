// Pays for one article with WeChat's virtual payment: WeChat Pay on Android, Apple on iOS.
// The server prices the order and confirms the payment. Nothing here decides that something was paid.
const path='/api/v2/account/web-login/mini/payment';
const refused={
  '-4':'微信暂时拦截了这笔付款，请稍后再试。',
  '-15008':'付款功能还没有开通完成，请稍后再试。',
  '-15010':'这个商品还没有在微信上架，请联系客服。',
  '-15013':'这个商品的价格正在更新，请稍后再试。',
  '-15014':'这个商品刚刚更新，请十分钟后再试。',
  '-15020':'操作太快，请稍等再试。'
};
Page({
  data:{title:'',amount:'',state:'loading',message:''},
  onLoad(options={}){
    this.sku=/^[A-Za-z0-9_-]{1,48}$/.test(options.sku||'')?options.sku:'';
    if(!getApp().miniEntryEnabled||!this.sku)return this.stop('请从“用户管理”的账户与充值进入。');
    if(typeof wx.requestVirtualPayment!=='function')return this.stop('当前微信版本不支持付款，请更新微信后再试。');
    this.prepare();
  },
  onUnload(){this.closed=true;clearTimeout(this.timer)},
  stop(message){if(!this.closed)this.setData({state:'failed',message})},
  send(address,body,done,fail){
    wx.login({timeout:8000,fail,success:({code})=>{
      if(!code)return fail();
      wx.request({url:getApp().origin+address,method:'POST',timeout:15000,data:{code,...body},fail,
        success:({statusCode,data})=>{
          if(this.closed)return;
          if(statusCode!==200||!data||!data.id)return fail(data&&data.detail);
          done(data);
        }});
    }});
  },
  prepare(then){
    this.payment=null;
    this.setData({state:'loading',message:''});
    this.send(path,{sku:this.sku},order=>{
      this.orderId=order.id;
      this.setData({title:order.title,amount:(order.amountFen/100).toFixed(2)});
      if(order.state==='FULFILLED')return this.paid();
      if(!order.payment)return this.stop('暂时无法付款，请稍后再试。');
      this.payment=order.payment;
      this.sandbox=!!order.sandbox;
      this.setData({state:'ready'});
      if(then)this.pay();
    },detail=>this.stop(detail==='OEM_EDITION_ALREADY_OWNED'?'你已经开通这个版本，不需要再次购买。':
      detail==='PAYMENT_SWITCH_PENDING'?'你在电脑上还有一笔未完成的付款，请先完成，或 15 分钟后再试。':'暂时无法付款，请稍后再试。'));
  },
  again(){this.prepare()},
  pay(){
    if(this.data.state!=='ready')return;
    // WeChat accepts an order number once, so another attempt needs a new order.
    if(!this.payment)return this.prepare(true);
    const payment=this.payment;
    this.payment=null;
    this.setData({state:'paying',message:''});
    wx.requestVirtualPayment({...payment,
      success:()=>this.confirm(0),
      fail:error=>{
        if(this.closed)return;
        const code=error&&error.errCode;
        if(code===-2)return this.setData({state:'ready',message:'付款已取消。'});
        this.setData({state:'ready',message:refused[code]||(this.sandbox?'测试付款没有完成。苹果手机只能在正式版付款，请用安卓手机测试。':'付款没有完成，请重试。')+(code?'（'+code+'）':'')});
      }});
  },
  confirm(attempt){
    if(this.closed)return;
    this.setData({state:'checking'});
    const later=()=>{
      if(this.closed)return;
      if(attempt>=4)return this.setData({state:'pending'});
      this.timer=setTimeout(()=>this.confirm(attempt+1),2000);
    };
    this.send(path+'/check',{orderId:this.orderId},order=>order.state==='FULFILLED'?this.paid():later(),later);
  },
  paid(){this.setData({state:'paid',message:''})},
  back(){wx.navigateBack({delta:1,fail:()=>wx.reLaunch({url:'/pages/workspace/index'})})}
});
