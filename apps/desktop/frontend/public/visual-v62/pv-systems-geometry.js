import * as T from './vendor/three.module.js';
import {tileArrayOutletPose} from './pv-systems-core.js';
import {makeChinaEquipment} from './pv-china-equipment-geometry.js';
import {buildStorageEnclosure} from './storage-enclosure.js';
const material=(color,metalness=0,roughness=.55)=>new T.MeshStandardMaterial({color,metalness,roughness});
export function makeSystemGeometry(compiled,assetRoots=new Map()){
 const root=new T.Group(),devices=new Map(),routes=[],portObjects=new Map();
 root.name='pv-system:'+compiled.id;
 const mats={pale:material(0xdce7eb,.12),body:material(0xbecfd6,.24),metal:material(0x839ba8,.45),dark:material(0x315269,.18),cell:material(0x123d60,0,.72),glass:material(0x87adbf,.12,.43),edge:material(0xb6c6cd,.35),roof:material(0x8a9eaa,.1)};
 const unit=new T.BoxGeometry(1,1,1),rod=new T.CylinderGeometry(1,1,1,6),seal=new T.SphereGeometry(1,10,7),roofFoot=new T.CylinderGeometry(1,1,1,12);
 const cellGrid=new T.LineBasicMaterial({color:0x6e90a4,transparent:true,opacity:.7,depthWrite:false});
 const lineMaterials=new Map(),surfaceRay=new T.Raycaster(),down=new T.Vector3(0,-1,0);
 const mesh=(parent,name,geometry,mat,position,size)=>{
  const o=new T.Mesh(geometry,mat);
  o.name=name;o.position.fromArray(position);o.scale.fromArray(size);o.castShadow=true;o.receiveShadow=true;parent.add(o);return o;
 };
 const box=(p,n,position,size,m)=>mesh(p,n,unit,m,position,size);
 const stick=(p,n,a,b,r,m)=>{
  const start=new T.Vector3(...a),end=new T.Vector3(...b),d=end.clone().sub(start),len=d.length();
  if(len<1e-6)return null;
  const o=mesh(p,n,rod,m,start.lerp(end,.5).toArray(),[r,len,r]);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),d.divideScalar(len));return o;
 };
 function makeMetalArray(g,n){
  const [w,,d]=n.size,rows=n.rows??1,cols=n.cols??3,cellW=w/cols,cellD=d/rows;
  if(n.yaw)g.rotation.y=T.MathUtils.degToRad(n.yaw);
  const roof=devices.get(n.roofPose.host)?.group;
  if(!roof)throw Error('缺少金属屋面宿主：'+n.id);
  roof.updateWorldMatrix(true,true);g.updateWorldMatrix(true,false);
  function sample(x,z,skin=false){
   const p=g.localToWorld(new T.Vector3(x,0,z));
   surfaceRay.near=0;surfaceRay.far=100;surfaceRay.set(new T.Vector3(p.x,40,p.z),down);
   const hits=surfaceRay.intersectObject(roof,true),hit=skin?hits.find(h=>h.object.name.startsWith('Color_steel_roof')):hits[0];
   if(!hit)throw Error('缺少实际彩钢屋面采样：'+n.id);
   return hit;
  }
  for(let row=0;row<rows;row++){
   const z=-d/2+(row+.5)*cellD,hit=sample(0,z,true);
   const worldNormal=hit.face.normal.clone().applyMatrix3(new T.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
   const localNormal=worldNormal.clone().applyQuaternion(g.getWorldQuaternion(new T.Quaternion()).invert());
   const assembly=new T.Group();assembly.name='沿实际彩钢坡面的组件排';
   assembly.position.set(0,hit.point.y-n.position[1]+.20,z);
   assembly.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),localNormal);g.add(assembly);
   const boardW=cellW-.045,boardD=(cellD-.10)/Math.max(.5,localNormal.y);
   for(let col=0;col<cols;col++){
    const x=-w/2+(col+.5)*cellW;
    box(assembly,'组件铝边框',[x,0,0],[boardW,.036,boardD],mats.edge);
    box(assembly,'连续电池片板面',[x,.022,0],[boardW*.94,.009,boardD*.93],mats.cell);
    const lines=[];for(let k=1;k<4;k++){const xx=x+(k/4-.5)*boardW*.94;lines.push(xx,.033,-boardD*.46,xx,.033,boardD*.46)}
    for(let k=1;k<6;k++){const zz=(k/6-.5)*boardD*.93;lines.push(x-boardW*.47,.033,zz,x+boardW*.47,.033,zz)}
    const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(lines,3));assembly.add(new T.LineSegments(geometry,cellGrid));
   }
   for(const side of [-1,1]){
    const az=side*boardD*.30;box(assembly,'贴屋面短支承导轨',[0,-.060,az],[w,.045,.060],mats.metal);
    // A real contact layer spans rail top (-.0375) to frame underside (-.018).
    // Two pads per panel/rail sit under the aluminium edge, not under unsupported cells.
    for(let col=0;col<cols;col++)for(const edge of [-1,1]){
     const x=-w/2+(col+.5)*cellW+edge*(boardW/2-.018);
     box(assembly,'导轨框底接触垫块',[x,-.02775,az],[.032,.0195,.060],mats.metal);
    }
    assembly.updateWorldMatrix(true,false);
    for(const sx of [-1,1]){
     const upper=assembly.localToWorld(new T.Vector3(sx*w*.34,-.0825,az)),local=g.worldToLocal(upper.clone());
     const roofPoint=sample(local.x,local.z).point,clear=upper.y-roofPoint.y;
     if(clear<.025||clear>.20)throw Error('低位屋面夹具高度不匹配：'+n.id);
     const bottom=roofPoint.y-n.position[1],footH=.025;
     box(g,'实际屋面接触脚',[local.x,bottom+footH/2,local.z],[.12,footH,.10],mats.body);
     const clamp=box(g,'彩钢瓦低位夹具示意',[local.x,bottom+(clear+footH)/2,local.z],[.045,clear-footH,.045],mats.metal);
     clamp.userData.clearance=clear;
    }
   }
  }
  const terminalY=n.roofPose.terminalY-n.position[1];
  box(g,'组串引出端子站',[0,terminalY,d/2-.033],[Math.min(w*.72,1.25),.093,.066],mats.dark);
  const foot=sample(0,d/2-.064).point.y-n.position[1],height=terminalY-.0465-foot;
  if(height<0||height>.20)throw Error('组串端子未贴合金属屋面：'+n.id);
  box(g,'端子站低位连接片',[0,foot+height/2,d/2-.064],[.045,height,.045],mats.metal);
 }
 function makeArray(g,n){
  if(n.roofPose?.kind==='metal')return makeMetalArray(g,n);
  const [w,h,d]=n.size,r=n.rows??1,c=n.cols??3,cellW=w/c,cellD=d/r,angle=T.MathUtils.degToRad(n.pitch??12),isTile=n.support==='tile';
  const supportH=Math.max(.10,h*.34),mid=Math.max(.20,h*.65),isFloating=n.support==='floating';
  if(n.yaw)g.rotation.y=T.MathUtils.degToRad(n.yaw);
  const host=n.roofPose?.host??(compiled.id.startsWith('commercial-')?'factory-building':null);
  const roof=host?devices.get(host)?.group:null;
  function surface(x,z){
   if(!roof)return isFloating?0:-n.position[1];
   const p=g.localToWorld(new T.Vector3(x,0,z));
   roof.updateWorldMatrix(true,true);surfaceRay.near=0;surfaceRay.far=100;
   surfaceRay.set(new T.Vector3(p.x,n.position[1]+12,p.z),down);
   const point=surfaceRay.intersectObject(roof,true)[0]?.point;
   if(!point)throw Error('阵列基础不在屋面：'+n.id);
   return point.y-n.position[1];
  }
  function support(name,x,z,top){
   const bottom=surface(x,z),clearance=top-bottom;
   if(clearance<-.015)throw Error('支承与屋面穿插：'+n.id);
   if(isFloating){
    box(g,'浮筒承载接触座',[x,.03,z],[.16,.06,.15],mats.body);
    if(clearance>.06)box(g,name,[x,(clearance+.06)/2,z],[.055,clearance-.06,.055],mats.metal);
   }else if(roof){
    const footH=Math.min(.055,Math.max(.018,clearance*.45));
    box(g,'实际屋面接触脚',[x,bottom+footH/2,z],[.16,footH,.15],mats.body);
    if(clearance>footH)box(g,name,[x,bottom+(clearance+footH)/2,z],[.056,clearance-footH,.055],mats.metal);
   }else{
    mesh(g,'柱脚基础',roofFoot,mats.body,[x,bottom+.032,z],[.11,.064,.11]);
    if(clearance>.060)box(g,name,[x,bottom+(clearance+.06)/2,z],[.055,clearance-.06,.055],mats.metal);
   }
  }
  const smallH=Math.max(.16,cellD*.46*Math.sin(angle)+.105);
  // Array root is anchored to the installation plane. It is not the centre of the panels.
  for(let row=0;row<r;row++){
   const z=-d/2+(row+.5)*cellD,deckY=isTile?Math.max(.08,mid):Math.max(smallH,mid);
   const assembly=new T.Group();
   assembly.position.set(0,deckY,z);assembly.rotation.x=angle;g.add(assembly);
   const boardW=cellW-Math.min(cellW*.13,.045),boardD=cellD-Math.min(cellD*.17,isTile?.06:.23);
   for(let col=0;col<c;col++){
    const x=-w/2+(col+.5)*cellW;
    box(assembly,'组件铝边框',[x,0,0],[boardW,.036,boardD],mats.edge);
    box(assembly,'连续电池片板面',[x,.022,0],[boardW*.94,.009,boardD*.93],mats.cell);
    const lines=[];
    for(let k=1;k<4;k++){const xx=x+(k/4-.5)*boardW*.94;lines.push(xx,.033,-boardD*.46,xx,.033,boardD*.46)}
    for(let k=1;k<6;k++){const zz=(k/6-.5)*boardD*.93;lines.push(x-boardW*.47,.033,zz,x+boardW*.47,.033,zz)}
    const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(lines,3));
    assembly.add(new T.LineSegments(geometry,cellGrid));
   }
   for(const side of [-1,1]){
    const az=side*boardD*.30,hw=-Math.sin(angle)*az;
    if(isFloating)box(g,'承载浮筒',[0,-.16,z+Math.cos(angle)*az],[w+.30,.32,.55],mats.pale);
    box(assembly,isTile?'瓦钩系统短导轨':'连续导轨',[0,-.071,az],[w,.065,.065],mats.metal);
    if(isFloating)for(let col=0;col<c;col++)for(const edge of [-1,1]){
     const x=-w/2+(col+.5)*cellW+edge*(boardW/2-.018);
     box(assembly,'浮体导轨框底接触垫块',[x,-.02825,az],[.032,.0205,.065],mats.metal);
    }

    for(const sx of [-1,1]){
     const x=sx*w*.34,worldZ=z+Math.cos(angle)*az-(isFloating?Math.sin(angle)*.1035:0);
     support(isTile?'瓦钩示意，不表示防水结构':'支撑柱',x,worldZ,deckY+hw-(isFloating?Math.cos(angle)*.1035:.082));
    }
   }
  }
  // The displayed DC terminals are on this conceptual string outlet, not floating on the laminate.
  if(isFloating)box(g,'承载浮筒',[0,-.16,d/2-.064],[Math.min(w*.72,1.5),.32,.55],mats.pale);
  if(isTile){
   const pose=tileArrayOutletPose(n),station=box(g,'组串引出端子站',pose.center,pose.size,mats.dark);station.rotation.x=pose.angle;
  }else{
   box(g,'组串引出端子站',[0,supportH,d/2-.033],[Math.min(w*.72,1.25),.093,.066],mats.dark);
   support('组串端子支座',0,d/2-.064,supportH-.041);
  }
  if(isFloating)for(const side of [-1,1]){
   const anchor=box(g,'非电气锚块示意',[side*(w/2+1),compiled.floatingSite.visualFloorY-n.position[1]+.08,-d/2-1.3],[.35,.16,.35],mats.body);anchor.userData.nonElectrical=true;
   const pontoon=g.children.filter(o=>o.name==='承载浮筒').sort((a,b)=>a.position.z-b.position.z)[0];
   g.updateWorldMatrix(true,true);
   const anchorCenter=anchor.getWorldPosition(new T.Vector3());
   const attachment=g.localToWorld(new T.Vector3(side*(w/2+.10),pontoon.position.y,pontoon.position.z));
   // Shoot at the actual float shell and anchor face; centreline stops at surfaces.
   surfaceRay.near=0;surfaceRay.far=anchorCenter.distanceTo(attachment)+1;
   surfaceRay.set(anchorCenter,attachment.clone().sub(anchorCenter).normalize());
   const floatHit=surfaceRay.intersectObject(pontoon,false)[0];
   if(!floatHit)throw Error('锚泊未接触实际浮筒');
   surfaceRay.set(floatHit.point,anchorCenter.clone().sub(floatHit.point).normalize());
   const anchorHit=surfaceRay.intersectObject(anchor,false)[0];
   if(!anchorHit)throw Error('锚泊未接触实际锚块');
   const start=g.worldToLocal(floatHit.point.clone()).toArray(),end=g.worldToLocal(anchorHit.point.clone()).toArray();
   const rope=stick(g,'非电气锚泊绳示意',start,end,.025,mats.dark);rope.userData.nonElectrical=true;
  }

 }
 function primitiveBody(g,n){
  const [w,h,d]=n.size;
  if(n.kind==='grid'){
   const hi=h*.48,lo=-h*.5+w*.035,a=w*.4;
   for(const x of [-a,a])stick(g,'电网边界塔架',[x,lo,0],[0,hi,0],w*.035,mats.metal);
   for(const k of [-.25,.05,.36]){
    const y=h*k;box(g,'界碑塔横担',[0,y,0],[w*(.64-k*.7),h*.045,d*.12],mats.metal);
   }
   box(g,'电网边界端子',[0,-.22*h,d*.25],[w*.68,h*.12,d*.50],mats.dark);
  }else if(n.kind==='building'){
   box(g,n.label,[0,-.06,0],[w,h-.12,d],mats.body);
   box(g,'屋面边缘',[0,h/2-.06,0],[w,.12,d],mats.roof);
   for(const x of [-.30,0,.30])box(g,'外墙窗',[x*w,h*.10,d/2+.009],[w*.19,h*.19,.02],mats.glass);
   box(g,'建筑入口',[0,-h*.32,d/2+.012],[w*.105,h*.33,.025],mats.dark);
  }else if(n.kind==='station'||n.kind==='transformer'){
   box(g,'站内主变封闭式示意',[0,-h*.08,0],[w,h*.84,d],mats.body);
   for(const x of [-.31,-.13,.05,.23])box(g,'主变外观散热器',[w*x,-h*.08,d*.45],[w*.075,h*.63,d*.08],mats.metal);
   for(const x of [-.27,0,.27]){
    box(g,'三相主变套管示意',[w*x,h*.42,-d*.06],[w*.06,h*.16,d*.11],mats.dark);
   }
  }else if(n.kind==='ess'||(n.kind==='battery'&&n.formFactor==='container')){
   // Storage-only replacement. Preserve definition envelopes and compiled ports;
   // right-wall interior exits are not extra external scene power terminals.
   const enclosure=buildStorageEnclosure({variant:n.kind==='ess'?'cabinet':'container',size:n.size,sideExits:false});
   enclosure.root.position.y=-h/2;g.add(enclosure.root);
  }else{
   // Adjacent shell/plinth volumes, not a smaller box embedded in coplanar outer walls.
   if(n.kind==='load')box(g,n.label,[0,0,0],[w,h,d*.95],mats.roof);
   else box(g,n.label,[0,h*.05,0],[w,h*.90,d],mats.pale);
   box(g,'概念铭牌/面板',[0,h*.18,d/2+.009],[w*.52,h*.19,.018],mats.dark);
   if(n.kind==='load')for(const x of [-.28,0,.28])box(g,'用电负荷设备',[w*x,-h*.14,d/2-.018],[w*.16,h*.27,.035],mats.glass);
   else box(g,'箱体底部',[0,-h*.45,0],[w,h*.10,d],mats.metal);
  }
 }
 let closed=false;
 for(const n of [...compiled.nodes.filter(x=>x.kind!=='array'),...compiled.nodes.filter(x=>x.kind==='array')]){
  const g=new T.Group();g.name=n.label;g.userData.deviceId=n.id;g.position.fromArray(n.position);root.add(g);
  if(n.kind==='array')makeArray(g,n);
  else if(makeChinaEquipment(g,n,{box,stick,mats})){}
  else if(n.asset&&assetRoots.has(n.asset)){
   const body=assetRoots.get(n.asset).clone(true),b=new T.Box3().setFromObject(body,true),dim=b.getSize(new T.Vector3()),center=b.getCenter(new T.Vector3());
   const fit=new T.Group();fit.add(body);body.position.sub(center);
   fit.scale.set(...n.size.map((v,i)=>v/Math.max(.001,dim.getComponent(i))));g.add(fit);
   g.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true}});
  }else primitiveBody(g,n);
  const anchor=new T.Object3D();
  anchor.position.set(0,n.kind==='array'?Math.max(n.size[1],.52*n.size[2]*Math.sin(T.MathUtils.degToRad(n.pitch??12))):n.size[1]/2+.12,0);g.add(anchor);
  devices.set(n.id,{def:n,group:g,anchor});
 }
 root.updateMatrixWorld(true);
 // Snapshot original body surfaces before adding ports, so sockets cannot hit their own collars.
 const shellSurfaces=new Map();for(const[id,d]of devices)if(!['array','building'].includes(d.def.kind)){const surfaces=[];d.group.traverse(o=>{if(o.isMesh)surfaces.push(o)});shellSurfaces.set(id,surfaces);}
 const cable=new T.Group();cable.name='教学线路';root.add(cable);
 for(const e of compiled.edges)for(const c of e.conductors){
  if(!lineMaterials.has(c.color))lineMaterials.set(c.color,new T.MeshBasicMaterial({color:c.color}));
  const m=lineMaterials.get(c.color);
  for(const term of [c.a,c.b]){
   const d=devices.get(term.node),rp=d.def.kind==='array'?.029:Math.max(.011,Math.min(.036,d.def.size[0]*.043));
   const at=d.group.worldToLocal(new T.Vector3(...term.position));
   if(shellSurfaces.has(term.node)){
    const origin=new T.Vector3(...term.position).add(new T.Vector3(0,0,.003));surfaceRay.set(origin,new T.Vector3(0,0,-1));surfaceRay.near=0;surfaceRay.far=d.def.size[2]+.5;
    const hit=surfaceRay.intersectObjects(shellSurfaces.get(term.node),false)[0],strict=['battery','pcs','ess'].includes(d.def.kind);
    if(!hit&&strict)throw Error('储能概念端口未命中实际外壳：'+term.id);
    if(hit){
     const shell=d.group.worldToLocal(hit.point.clone()),depth=at.z-shell.z;
     if(strict&&(depth<=0||depth>d.def.size[2]+.2))throw Error('储能概念接口深度无效：'+term.id);
     if(depth>.001&&depth<=d.def.size[2]+.2){
      const collar=box(d.group,'概念接口连接垫片（非厂家）',[at.x,at.y,(at.z+shell.z)/2],[rp*2.4,rp*2.4,depth],mats.dark);
      collar.userData.terminalId=term.id;collar.userData.notManufacturer=true;
     }
    }
   }

   const o=mesh(d.group,term.id,seal,m,at.toArray(),[rp,rp,rp]);
   o.castShadow=false;o.receiveShadow=false;portObjects.set(term.id,o);
  }
  const group=new T.Group();group.name=e.id+(c.pole??'');cable.add(group);
  const radius=e.type==='dc'?.009:e.type==='hv3'?.029:e.type==='mv3'?.019:.014;
  for(let i=1;i<c.points.length;i++)stick(group,e.id,c.points[i-1],c.points[i],radius,m);
  const curve=new T.CurvePath();
  for(let i=1;i<c.points.length;i++)curve.add(new T.LineCurve3(new T.Vector3(...c.points[i-1]),new T.Vector3(...c.points[i])));
  const dot=mesh(group,'能流方向示意（非电子运动）',seal,new T.MeshBasicMaterial({color:c.pole==='−'?0xa6b5c5:c.color}),c.points[0],[radius*2.6,radius*2.6,radius*2.6]);
  dot.visible=false;routes.push({edge:e,def:c,group,dot,curve});
 }
 const bounds=new T.Box3().setFromObject(root);
 const center=bounds.getCenter(new T.Vector3()),extent=bounds.getSize(new T.Vector3());
 if(compiled.floatingSite){
  const site=compiled.floatingSite,a=site.waterBounds,b=site.shoreBounds,floor=site.visualFloorY;
  const waterMaterial=new T.MeshStandardMaterial({color:0x3287a0,roughness:.65,metalness:0,transparent:true,opacity:.60,depthWrite:false});
  const water=box(root,'水域示意（非实测水深）',[(a.x1+a.x2)/2,(site.waterLevel+floor)/2,(a.z1+a.z2)/2],[a.x2-a.x1,site.waterLevel-floor,a.z2-a.z1],waterMaterial);water.castShadow=false;water.receiveShadow=false;
  box(root,'可达岸基平台',[(b.x1+b.x2)/2,(site.shoreTop+floor)/2,(b.z1+b.z2)/2],[b.x2-b.x1,site.shoreTop-floor,b.z2-b.z1],mats.roof);
  box(root,'水底示意（非实测）',[(a.x1+a.x2)/2,floor-.05,(a.z1+a.z2)/2],[a.x2-a.x1,.10,a.z2-a.z1],mats.body);
  bounds.setFromObject(root);bounds.getCenter(center);bounds.getSize(extent);
 }else box(root,'教学台基',[center.x,-.15,center.z],[Math.max(10,extent.x+3),.28,Math.max(10,extent.z+3)],mats.pale);
 return {root,devices,routes,portObjects,center,extent,dispose(){
  if(closed)return;closed=true;
  const shared=new Set();
  for(const asset of assetRoots.values())asset.traverse(o=>{if(o.isMesh){shared.add(o.geometry);for(const m of [].concat(o.material))shared.add(m)}});
  const dispose=new Set();
  root.traverse(o=>{if(o.geometry&&!shared.has(o.geometry))dispose.add(o.geometry);for(const m of [].concat(o.material||[]))if(!shared.has(m))dispose.add(m)});
  dispose.forEach(o=>o.dispose());
 }};
}
