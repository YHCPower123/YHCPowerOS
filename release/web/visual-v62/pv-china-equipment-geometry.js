import * as T from './vendor/three.module.js';
// Original low-poly teaching exterior bodies. Shared frame uses metres; not manufacturer geometry.
export function makeChinaEquipment(g,n,{box,stick,mats}){
 const [w,h,d]=n.size,form=n.presentation;
 const B=(name,x,y,z,a,b,c,mat=mats.body)=>box(g,name,[x*w,y*h,z*d],[a*w,b*h,c*d],mat);
 const S=(name,a,b,r,mat=mats.metal)=>stick(g,name,a.map((x,i)=>x*n.size[i]),b.map((x,i)=>x*n.size[i]),Math.min(w,d)*r,mat);
 const panel=()=>B('教学外接端子基座',0,-.22,.435,.77,.10,.13,mats.dark);
 const foot=()=>B('基础底座',0,-.475,0,.95,.05,.92,mats.roof);
 const posts=(top=.35,z=0)=>{for(const x of [-.28,0,.28]){
  S('支柱绝缘子',[x,top-.19,z],[x,top,z],.024,mats.pale);
  for(let i=0;i<4;i++)B('绝缘子伞裙',x,top-i*.038,z,.075,.012,.10,mats.pale);
 }};
 if(form==='room-open'){
  B('配电房地坪（剖开示意）',0,-.49,0,1,.02,1,mats.roof);B('配电房背墙低边',0,-.45,-.48,1,.10,.04,mats.pale);
  return true;
 }
 if(form==='grid-lv'||form==='grid-mv'){
  foot();S('配电杆',[0,-.45,-.10],[0,.48,-.10],.055,mats.roof);
  for(const y of [.25,.38])B('配电横担',0,y,-.10,.87,.028,.14,mats.dark);
  posts(.48,-.1);
  for(const x of [-.30,0,.30])S('街道架空配电线端段',[x,.475,-.46],[x,.465,.25],.011,mats.dark);
  B('入户或入厂接口箱',0,-.08,.15,.50,.30,.38,mats.pale);panel();return true;
 }
 if(form==='grid-hv'){
  foot();for(const side of [-1,1])for(const z of [-.25,.25])S('输电塔主材',[side*.33,-.45,z],[side*.06,.48,z*.18],.023);
  for(const y of [-.27,-.08,.12,.28,.39]){
   const a=.33-(y+.45)*.29;S('塔架横撑',[-a,y,0],[a,y,0],.020);
   if(y>.10){B('输电横担',0,y,0,.96,.023,.13,mats.dark);for(const side of [-1,1])S('悬垂绝缘子',[side*.40,y,0],[side*.40,y-.082,0],.026,mats.pale)}
   S('塔架斜撑',[-a,y,-.08],[Math.max(.03,a-.045),y+.13,-.06],.016);
  }
  panel();return true;
 }
 if(form==='metering-interval'||form==='hv-switchyard'){
  foot();panel();
  B('计量或开关二次箱',.30,-.24,.17,.26,.42,.22,mats.pale);
  for(const x of [-.28,0,.28]){
   S(form==='metering-interval'?'一次互感器支座':'断路器支架',[x,-.45,-.12],[x,-.10,-.12],.027);
   S('一次设备绝缘柱',[x,-.10,-.12],[x,.35,-.12],.046,mats.pale);
   for(let i=0;i<6;i++)B('绝缘伞裙',x,-.06+i*.058,-.12,.13,.018,.20,mats.pale);
   B('一次接线座',x,.36,-.12,.11,.035,.12,mats.dark);
  }
  return true;
 }
 if(form==='dry-transformer'||form==='oil-transformer'){
  foot();panel();
  // Teaching cutaway, not a certified manufacturer model. Envelope and external terminal base stay fixed.
  const steel=mats.metal.clone();steel.color.setHex(0x5c6465);
  const copper=mats.metal.clone();copper.color.setHex(0xad7848);
  const C=(name,x,y,z,rx,ry,rz,mat)=>{
   const o=new T.Mesh(new T.CylinderGeometry(1,1,1,32),mat);o.name=name;
   o.position.set(x*w,y*h,z*d);o.scale.set(rx*w,ry*h,rz*d);o.castShadow=true;o.receiveShadow=true;g.add(o);return o;
  };
  if(form==='dry-transformer'){
   const resin=mats.body.clone();resin.color.setHex(0xa54c32);resin.roughness=.66;
   // Three distinct cast-resin phase coils; exposed top/bottom core and clamp channels.
   B('铁芯上轭',0,.29,-.10,.83,.12,.30,steel);B('铁芯下轭',0,-.36,-.10,.83,.10,.30,steel);
   for(let i=0;i<10;i++)B('铁芯叠片层',0,.241+i*.011,-.259,.80,.003,.012,mats.dark);
   for(const y of [-.39,.36])for(const z of [-.29,.13])B('钢制夹件横梁',0,y,z,.88,.06,.055,steel);
   for(const x of [-.28,0,.28]){
    B('铁芯柱',x,-.02,-.10,.105,.62,.16,steel);
    C('三相浇注绕组主体',x,-.035,-.10,.119,.49,.213,resin);
    for(const y of [-.292,.222])C('绕组端部绝缘环',x,y,-.10,.124,.025,.221,resin);
    for(const y of [-.18,-.06,.06])C('绕组分段散热纹',x,y,-.10,.120,.009,.214,copper);
    B('高压分接连接板',x,-.015,.125,.043,.34,.022,resin);
    for(let i=0;i<5;i++)C('分接螺柱',x,-.14+i*.06,.148,.012,.018,.015,copper);
    B('绕组低压引出铜排',x,.29,.10,.06,.17,.027,copper);
    for(const z of [-.29,.13])C('上夹件紧固螺栓',x,.408,z,.018,.034,.024,mats.dark);
   }
   // Open front makes physical internals visible; sparse rear/side ventilated protection, no solid blue box.
   for(const side of [-1,1]){
    B('护罩边柱',side*.45,-.015,-.32,.025,.85,.035,steel);
    B('侧护罩底边',side*.45,-.41,-.05,.025,.03,.58,steel);
    B('侧护罩顶边',side*.45,.42,-.05,.025,.025,.58,steel);
    for(let i=0;i<9;i++)B('侧护板通风百叶',side*.45,-.33+i*.083,-.08,.025,.016,.50,mats.pale);
    B('底架槽钢',side*.30,-.425,-.05,.08,.055,.73,steel);
   }
  }else{
   B('油浸变压器油箱',0,-.13,-.04,.66,.58,.60,steel);
   B('油箱上盖法兰',0,.175,-.04,.72,.04,.66,mats.metal);
   for(const side of [-1,1])for(let i=0;i<9;i++)B('侧片式散热器',side*.405,-.14,-.30+i*.067,.13,.48,.019,mats.metal);
   for(const side of [-1,1])for(const y of [-.34,.07])B('散热器集油管',side*.38,y,-.04,.065,.035,.59,steel);
   for(const x of [-.25,0,.25]){
    C('高压瓷套管',x,.30,-.13,.025,.22,.035,mats.pale);
    for(let i=0;i<5;i++)C('高压套管伞裙',x,.225+i*.038,-.13,.047,.013,.063,mats.pale);
    C('高压套管接线帽',x,.433,-.13,.022,.045,.030,copper);
    C('低压套管',x,.25,.19,.027,.12,.036,mats.pale);
    B('低压接线铜掌',x,.326,.19,.045,.027,.045,copper);
   }
   S('储油柜示意',[-.23,.32,-.34],[.23,.32,-.34],.065,steel);
   for(const x of [-.18,.18])B('储油柜支架',x,.23,-.34,.03,.15,.03,steel);
  }return true;
 }
 if(form==='capacitor-bank'||form==='grid-cabinet'){
  foot();B('独立封闭柜体',0,0,-.025,.96,.90,.91,mats.pale);panel();
  B(form==='capacitor-bank'?'电容柜面板':'并网柜面板',0,.28,.435,.65,.18,.05,mats.dark);
  for(const x of [-.18,0,.18])B('状态显示',x,.28,.467,.085,.045,.02,mats.glass);
  B('柜门把手',.32,-.03,.466,.04,.18,.03,mats.dark);return true;
 }
 return false;
}
