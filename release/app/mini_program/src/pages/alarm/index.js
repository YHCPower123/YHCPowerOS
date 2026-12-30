// Existing test mini-program only. No network unless its host enables the matched service.
const api='/api/v2/energy/alarms/mini';
Page({
  data:{pairing:false,paired:false,pin:'',requested:false,notice:null,template:'',asking:false,busy:false,hint:''},
  onLoad(args){
    args=args||{};
    this.message=/^[1-9][0-9]{0,15}$/.test(args.message||'')?String(args.message):'';
    this.setData({notice:null,asking:false,template:'',pin:'',paired:false,requested:false,
      pairing:getApp().energyAlarmEnabled===true&&args.pair==='1'&&!args.message});
  },
  input(e){this.setData({pin:String(e.detail.value).replace(/[^0-9]/g,'').slice(0,8)})},
  pair(){
    const pin=this.data.pin;
    if(!this.data.pairing||this.data.paired||this.data.busy||getApp().energyAlarmEnabled!==true||!/^[0-9]{8}$/.test(pin))return;
    this.setData({busy:true,pin:'',hint:''});
    const fail=()=>this.setData({busy:false,hint:'配对不可用，请检查当前联验窗口、配对码和账号绑定。'});
    wx.login({fail,success:({code})=>{
      if(!code){fail();return}
      wx.request({url:getApp().origin+api,method:'POST',data:{code,pin,op:'pair'},fail,success:({statusCode,data})=>{
        if(statusCode===403&&data&&data.detail==='BINDING_REQUIRED'){
          this.setData({busy:false,hint:'本微信未绑定原测试账号，请先核对源和储登录绑定。'});return
        }
        if(statusCode!==200||!data||data.stage!=='paired'||!data.template||!/^[1-9][0-9]{14,15}$/.test(data.message)){fail();return}
        this.message=String(data.message);
        this.setData({busy:false,paired:true,template:data.template,hint:'已配对。请点下方按钮，允许接收一次故障告警通知。'});
      }});
    }});
  },
  workspace(){
    wx.reLaunch({url:'/pages/workspace/index'});
  },
  onShow(){if(!this.data.pairing)this.sync('read')},
  sync(op){
    if(this.data.busy)return;
    if(!this.message||getApp().energyAlarmEnabled!==true){
      this.setData({hint:'当前环境未接入微信告警，或消息已无效。',notice:null,template:''});
      return;
    }
    const message=this.message;
    this.setData({busy:true,asking:false,hint:''});
    const fail=()=>this.setData({busy:false,notice:null,template:'',hint:
      op==='subscribe'?'未能确认通知发送结果，不自动重发。':op==='confirm'?'尚未核实确认结果，请重新读取。':'消息不可用，请核对微信绑定和云同步权限。'});
    // Never accept a recipient, site or operator from the card's query string.
    wx.login({fail,success:({code})=>{
      if(!code){fail();return}
      wx.request({url:getApp().origin+api,method:'POST',data:{code,message,op},fail,success:({statusCode,data})=>{
        if(statusCode!==200||!data||!data.notice||message!==this.message){fail();return}
        if(this.data.pairing&&op==='subscribe'){
          this.setData({busy:false,requested:true,template:'',hint:'微信已受理。请从微信「服务通知」点开本条告警，再确认。'});return
        }
        this.setData({busy:false,notice:data.notice,template:data.template||'',
          hint:op==='subscribe'?'已记录一次通知授权。':op==='confirm'&&data.notice.state==='ack'?'已确认，桌面同步后停止本条重复提醒。':''});
      }});
    }});
  },
  confirm(){if(this.data.notice&&this.data.notice.state==='new'&&!this.data.busy)this.setData({asking:true})},
  cancel(){this.setData({asking:false})},
  submit(){if(this.data.asking&&this.data.notice&&this.data.notice.state==='new')this.sync('confirm')},
  subscribe(){
    const template=this.data.template;
    if(!template||this.data.busy||getApp().energyAlarmEnabled!==true||(!this.data.notice&&!this.data.paired))return;
    const declined=()=>this.setData({busy:false,hint:'没有新增订阅，当前告警状态不变。'});
    this.setData({busy:true});
    wx.requestSubscribeMessage({tmplIds:[template],fail:declined,success:r=>{
      if(r[template]!=='accept'){declined();return}
      this.setData({busy:false});this.sync('subscribe');
    }});
  }
});
