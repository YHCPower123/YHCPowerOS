// 工程记录 and 运维工单 for the worker on the site. One page, three levels: the work orders and projects, the steps of one, and one step.
// Each level is opened as a page of its own, so WeChat's own way back works.
const {ask}=require('../../lib/build.js');
const states={TODO:'未开始',DOING:'进行中',DONE:'已完成'};
const orderKinds={INSPECT:'巡检',CLEAN:'清洗',REPAIR:'维修',OTHER:'其他'},orderStates={TODO:'待处理',DOING:'处理中'};
const longest=2000,most=9;
const two=n=>String(n).padStart(2,'0');
function day(value){
  const at=new Date(Date.parse(value)+8*3600000);
  return at.getUTCFullYear()+'-'+two(at.getUTCMonth()+1)+'-'+two(at.getUTCDate());
}
function fileView(row,now){
  const left=row.keepUntil?Math.max(0,Math.ceil((Date.parse(row.keepUntil)-now)/86400000)):null;
  return {id:row.id,name:row.name,mime:row.mime,by:row.by,day:day(row.uploadedAt),mark:row.kind==='SIGNED'?'签署件':'',
    left:left===null?'云端长期保存':'云端还保存 '+left+' 天',soon:left!==null&&left<=3};
}
Page({
  data:{level:'projects',state:'loading',message:'',busy:'',projects:[],orders:[],title:'',steps:[],step:null,answers:{},note:'',place:false,keepDays:null},
  onLoad(options={}){
    const id=/^[0-9a-f-]{36}$/;
    this.project=id.test(options.project||'')?options.project:'';
    this.step=this.project&&id.test(options.step||'')?options.step:'';
    this.order=this.project&&id.test(options.order||'')?options.order:'';
    this.setData({level:this.step?'step':this.project?'steps':'projects'});
    if(!getApp().miniEntryEnabled)return this.setData({state:'failed',message:'请从“用户管理”进入。'});
    this.ready=true;
  },
  onShow(){
    // Coming back from a step shows what changed. Coming back from the camera keeps what is being typed.
    if(this.ready&&!this.data.busy&&!this.dirty)this.read();
  },
  onUnload(){this.closed=true},
  failed(message){
    if(this.closed)return;
    this.setData({busy:'',state:message?(this.loaded?'ready':'failed'):'signin',message});
  },
  read(){
    if(!this.loaded)this.setData({state:'loading',message:''});
    ask({path:!this.project?'':'/'+this.project+(this.order?'/orders/'+this.order:'/build')},data=>this.show(data),message=>this.failed(message));
  },
  again(){this.read()},
  show(data,message='',keep=false){
    if(this.closed)return;
    this.loaded=true;
    if(!this.project)return this.setData({state:'ready',busy:'',message,projects:(data.projects||[]).map(row=>({...row,progress:row.done+' / '+row.steps+' 个环节已完成'})),
      orders:(data.orders||[]).map(row=>({id:row.id,project:row.project,step:row.onlyStep||'',title:row.title,where:row.projectName,key:row.state,state:orderStates[row.state]||'',mine:row.mine,
        about:(orderKinds[row.kind]||'')+(row.plannedOn?'，计划 '+row.plannedOn:'')+(row.mine||!row.person?'':'，交给 '+row.person)}))});
    const rows=data.steps||[];
    if(!this.step)return this.setData({state:'ready',busy:'',message,title:data.order?data.order.title:'',
      steps:rows.map(row=>({id:row.id,position:row.position,name:row.name,state:row.confirmedAt?'已确认':states[row.state],key:row.confirmedAt?'SURE':row.state,files:row.files.filter(file=>!file.void).length}))});
    const row=rows.find(item=>item.id===this.step);
    if(!row)return this.setData({state:'failed',busy:'',message:'没有找到这个环节，请返回后再看。'});
    this.row=row;
    const now=Date.now();
    this.setData({state:'ready',busy:'',message,title:data.order?data.order.title:'',keepDays:data.keepDays,
      step:{name:row.name,hint:row.hint,sign:row.mark==='SIGN',state:row.confirmedAt?'已确认':states[row.state],done:row.state==='DONE',locked:!!row.confirmedAt,fields:row.fields,
        files:row.files.filter(file=>file.onServer&&!file.void).map(file=>fileView(file,now)),gone:row.files.filter(file=>!file.onServer&&!file.void).length},
      ...(keep?{}:{answers:{...row.answers},note:row.note})});
    if(!keep)this.typed(false);
  },
  openProject(e){wx.navigateTo({url:'/pages/build/index?project='+e.currentTarget.dataset.id})},
  openOrder(e){   // With one step only, that step is opened at once.
    const row=this.data.orders.find(item=>item.id===e.currentTarget.dataset.id);
    if(row)wx.navigateTo({url:'/pages/build/index?project='+row.project+'&order='+row.id+(row.step?'&step='+row.step:'')});
  },
  openStep(e){wx.navigateTo({url:'/pages/build/index?project='+this.project+(this.order?'&order='+this.order:'')+'&step='+e.currentTarget.dataset.id})},
  typed(dirty){
    if(this.dirty===dirty)return;
    this.dirty=dirty;
    if(dirty&&wx.enableAlertBeforeUnload)wx.enableAlertBeforeUnload({message:'填写的内容还没有保存，确定离开吗？'});
    if(!dirty&&wx.disableAlertBeforeUnload)wx.disableAlertBeforeUnload();
  },
  answer(e){this.setData({answers:{...this.data.answers,[e.currentTarget.dataset.label]:e.detail.value}});this.typed(true)},
  write(e){this.setData({note:e.detail.value});this.typed(true)},
  save(){this.store(this.row.state==='TODO'?'DOING':this.row.state,'已保存。')},
  finish(){this.store('DONE','已标为完成。')},
  reopen(){this.store('DOING','已改回进行中。')},
  store(state,said){
    if(this.data.busy)return;
    const answers={};
    for(const {label} of this.row.fields){const value=String(this.data.answers[label]||'').trim();if(value)answers[label]=value}
    this.setData({busy:'正在保存…',message:''});
    ask({path:'/'+this.project+'/build/steps/'+this.step,method:'PUT',data:{answers,note:this.data.note.trim(),state}},data=>this.show(data,said),message=>this.failed(message));
  },
  // Photos. Those from the camera carry the time and, if the user wants it, the place; of an older picture neither is known.
  placeOn(e){this.setData({place:!!e.detail.value})},
  camera(){this.choose('camera')},
  album(){this.choose('album')},
  choose(source){
    if(this.data.busy)return;
    this.setData({busy:'正在选照片…',message:''});   // While the camera is open the app counts as busy and stays on this page.
    wx.chooseMedia({count:most,mediaType:['image'],sourceType:[source],sizeType:['compressed'],
      fail:()=>{if(!this.closed)this.setData({busy:''})},
      success:({tempFiles})=>{
        const taken=source==='camera'?new Date().toISOString():'';
        const go=place=>this.upload(tempFiles.map(file=>file.tempFilePath),{taken,place});
        if(!taken||!this.data.place)return go(null);
        wx.getLocation({type:'wgs84',success:({longitude,latitude})=>go({longitude,latitude}),
          fail:()=>{this.noPlace=true;go(null)}});
      }});
  },
  upload(paths,{taken,place}){
    const total=paths.length;
    let sent=0,latest=null;
    const end=reason=>{
      if(this.closed)return;
      const said=(sent?'已上传 '+sent+' 张。':'')+(reason?'还有 '+(total-sent)+' 张没有上传：'+reason:'')+(this.noPlace?'没有取得位置，照片里没有记下地点。':'');
      this.noPlace=false;
      if(latest)this.show(latest,said,true);else this.setData({busy:'',message:said});
    };
    const next=()=>{
      if(this.closed)return;
      if(sent===total)return end('');
      this.setData({busy:'正在上传 '+(sent+1)+' / '+total+'…'});
      const send=path=>wx.getFileSystemManager().readFile({filePath:path,fail:()=>end('照片打不开。'),success:({data})=>{
        const jpeg=new Uint8Array(data,0,3),png=jpeg[0]===0x89;
        const query=['name='+encodeURIComponent((taken?'现场照片':'照片')+day(taken||new Date().toISOString()).replace(/-/g,'')+'-'+(this.row.files.length+sent+1)+(png?'.png':'.jpg')),'signed='+(this.row.mark==='SIGN')];
        if(taken)query.push('takenAt='+encodeURIComponent(taken));
        if(place)query.push('longitude='+place.longitude.toFixed(6),'latitude='+place.latitude.toFixed(6));
        ask({path:'/'+this.project+'/build/steps/'+this.step+'/files?'+query.join('&'),method:'POST',data,header:{'content-type':png?'image/png':'image/jpeg'}},
          answer=>{latest=answer;sent++;next()},reason=>reason?end(reason):this.failed(''));
      }});
      wx.compressImage({src:paths[sent],quality:80,compressedWidth:longest,success:({tempFilePath})=>send(tempFilePath),fail:()=>send(paths[sent])});
    };
    next();
  },
  view(e){
    const file=this.data.step.files.find(row=>row.id===e.currentTarget.dataset.id);
    if(!file||this.data.busy)return;
    this.setData({busy:'正在打开…',message:''});
    ask({path:'/'+this.project+'/build/files/'+file.id,responseType:'arraybuffer'},data=>{
      const filePath=wx.env.USER_DATA_PATH+'/build-'+(file.mime.startsWith('image/')?'photo':'file')+'.'+file.name.split('.').pop();   // One file each, written again every time.
      wx.getFileSystemManager().writeFile({filePath,data,fail:()=>this.failed('没有打开，请稍后再试。'),success:()=>{
        if(this.closed)return;
        this.setData({busy:''});
        if(file.mime.startsWith('image/'))wx.previewImage({urls:[filePath]});
        else wx.openDocument({filePath,showMenu:true,fail:()=>this.failed('这个文件请在电脑上打开。')});
      }});
    },message=>this.failed(message));
  },
  drop(e){
    if(this.data.busy)return;
    const id=e.currentTarget.dataset.id;
    wx.showModal({title:'标为作废',content:'照片会标为作废，记录仍然保留，不能恢复。',confirmText:'作废',success:({confirm})=>{
      if(!confirm||this.closed||this.data.busy)return;
      this.setData({busy:'正在保存…',message:''});
      ask({path:'/'+this.project+'/build/files/'+id,method:'DELETE'},data=>this.show(data,'已标为作废。',true),message=>this.failed(message));
    }});
  },
  home(){wx.reLaunch({url:'/pages/workspace/index'})}
});
