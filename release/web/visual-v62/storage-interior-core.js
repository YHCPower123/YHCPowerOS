import * as T from './vendor/three.module.js';
import {buildStorageEnclosure,storageEnclosureExitPoints} from './storage-enclosure.js';
export const interiorReferences=[{title:'阳光电源 PowerTitan 系统手册 · 主直流与交流辅电功能参考',url:'https://info-support.sungrowpower.com/application/pdf/2022/11/10/E049-ST2752UX-SEN-Ver21-202204-IEC.pdf'},{title:'SUNGROW PowerStack 系统手册（功能分区参考）',url:'https://info-support.sungrowpower.com/product-materials/f4f423d0-946f-420a-80c9-f0dbc0125cab.pdf'}];
export function buildStorageInterior(asset='cabinet'){
 if(!['cabinet','container'].includes(asset))throw Error('未知储能设备');
 const container=asset==='container',root=new T.Group(),shell=new T.Group(),w=container?6.1:1.5,h=container?2.6:2.5,d=container?2.5:1.15;
 root.name=container?'电池舱 · 内部组成':'储能一体柜 · 内部组成';shell.name='设备外壳';root.add(shell);
 const parts=new Map(),connections=[],resources=new Set();let disposed=false,routeWasExploded=null,state={shell:'cutaway',selected:null,isolate:false,relationships:true,layers:{dc:true,ac:true,control:false,coolant:false}};
 function material(color){const m=new T.MeshStandardMaterial({color,roughness:.65,metalness:.15});resources.add(m);return m}
 const gray=material('#aebfc8'),dark=material('#263b4b'),silver=material('#d4dfe3'),blue=material('#29789c'),green=material('#1b7666'),copper=material('#be824c'),red=material('#b74a3a');
 function mesh(parent,name,geo,mat,p){resources.add(geo);const o=new T.Mesh(geo,mat);o.name=name;o.position.fromArray(p);parent.add(o);return o}
 const box=(parent,name,p,size,mat=silver)=>mesh(parent,name,new T.BoxGeometry(...size),mat,p);
 const cyl=(parent,name,p,r,height,mat=silver)=>mesh(parent,name,new T.CylinderGeometry(r,r,height,20),mat,p);
 function segment(parent,name,a,b,r,mat){const v=b.clone().sub(a),o=mesh(parent,name,new T.CylinderGeometry(r,r,v.length(),8),mat,a.clone().add(b).multiplyScalar(.5).toArray());o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());return o}
 const enclosure=buildStorageEnclosure({variant:asset,size:[w,h,d]});for(const child of [...enclosure.root.children])shell.add(child);
 const exitPoints=storageEnclosureExitPoints({variant:asset,size:[w,h,d]});
 function part(id,label,note,p,size,build){const group=new T.Group();group.name=label;group.userData.partId=id;group.position.fromArray(p);root.add(group);if(!container&&id!=='external')group.position.z-=.08;build(group,size);const entry={id,label,note,group,ports:new Map(),size,base:group.position.clone()};parts.set(id,entry);return entry}
 function battery(g,[bw,bh,bd]){
  for(const x of[-bw/2+.02,bw/2-.02])box(g,'电池架立柱',[x,0,0],[.04,bh,bd],dark);
  box(g,'电池架背板',[0,0,-bd/2+.012],[bw-.04,bh,.024],dark);
  const levels=container?7:6;for(let i=0;i<levels;i++){
   const y=-bh/2+(i+.5)*bh/levels;box(g,'封装电池模组',[0,y,0],[bw-.09,bh/levels-.035,bd-.035],silver);
   box(g,'模组前盖',[0,y,bd/2-.005],[bw-.10,bh/levels-.045,.025],gray);
   for(const x of[-bw*.28,bw*.28])box(g,'模组提手',[x,y,bd/2+.013],[.10,.025,.035],dark);
   for(const x of[-bw*.1,bw*.1])cyl(g,'模组接线柱',[x,y,bd/2+.035],.018,.035,x<0?red:dark).rotation.x=Math.PI/2;
   box(g,'模组采样板',[bw*.36,y,bd/2+.014],[.04,.055,.015],green);
  }
  box(g,'簇高压控制 / 接触器盒',[0,bh/2-.10,bd/2+.04],[bw*.45,.14,.06],dark);
  box(g,'高压盒状态窗',[0,bh/2-.10,bd/2+.075],[bw*.18,.035,.01],green);
 }
 function electrical(g,[bw,bh,bd],isPcs=false){box(g,isPcs?'PCS机箱':'配电箱',[0,0,0],[bw,bh,bd],gray);if(isPcs){
  for(let i=0;i<10;i++)box(g,'散热鳍片',[-bw*.42+i*bw*.084,0,bd/2+.01],[.018,bh*.75,.04],silver);
  for(const x of[-bw*.22,bw*.22]){const fan=cyl(g,'风扇格栅',[x,bh*.25,bd/2+.045],bw*.14,.02,dark);fan.rotation.x=Math.PI/2;}
 }else for(let i=0;i<3;i++){box(g,'断路/隔离模块',[(i-1)*bw*.25,0,bd/2+.025],[bw*.17,bh*.65,.05],silver);box(g,'开关手柄',[(i-1)*bw*.25,0,bd/2+.057],[bw*.07,bh*.23,.025],dark);}}
 function pcb(g,[bw,bh,bd]){box(g,'控制安装板',[0,0,0],[bw,bh,bd],green);for(let i=0;i<4;i++)box(g,'控制模块',[(i%2-.5)*bw*.45,(Math.floor(i/2)-.5)*bh*.45,bd/2+.02],[bw*.26,bh*.25,.04],dark);for(const y of[-bh*.40,bh*.4])box(g,'通信端子排',[0,y,bd/2+.025],[bw*.8,.025,.05],copper);}
 function cooling(g,[bw,bh,bd]){box(g,'液冷机组外壳',[0,0,0],[bw,bh,bd],gray);for(let i=0;i<8;i++)box(g,'换热器散热片',[0,-bh*.35+i*bh*.1,bd/2+.02],[bw*.85,.018,.04],silver);const fan=cyl(g,'换热风扇',[0,bh*.12,bd/2+.05],bw*.28,.035,dark);fan.rotation.x=Math.PI/2;}
 if(container){for(let i=0;i<4;i++)part('battery-'+i,'电池簇 '+(i+1),'多个封装模组组成电池簇；显示数量不代表串数或容量。',[-2.15+i*1.15,1.2,-.32],[.98,2.08,.88],battery);
  part('dc-panel','直流汇集 / 隔离箱','电池簇直流在此汇集，出舱接外置 PCS；不展示实际保护选型。',[2.5,1.96,-.20],[.70,.65,.70],electrical);
  part('cooling','液冷与换热单元','液冷供回路与动力电缆分开表示，未完成热管理设计。',[2.5,.52,-.20],[.70,.72,.70],cooling);
  part('bms','簇级 BMS / 主控','采样、状态与保护指令的功能示意；通信不是动力电路。',[2.5,1.24,-.15],[.60,.40,.20],pcb);
 }else{
  part('battery','电池架 / 封装模组','封装电池模组，不把实体数量换算为额定容量。',[-.32,1.15,-.05],[.69,1.58,.76],battery);
  part('dc-panel','直流保护 / 汇接','电池直流经保护汇接进入柜内 PCS。',[-.32,.235,-.02],[.65,.24,.50],electrical);
  part('pcs','柜内双向 PCS','内含双向变流器的教学一体柜，对外为交流；不推定任何厂家型号。',[.43,1.94,-.03],[.49,.66,.72],(g,s)=>electrical(g,s,true));
  part('cooling','液冷与换热单元','液冷机组示意，未确定冷量、冷媒或管路选型。',[.43,.76,-.03],[.49,.68,.68],cooling);
  part('bms','BMS / 本地控制','采集与控制仅用绿色虚线示意，非电能线路。',[.43,1.30,-.03],[.45,.30,.20],pcb);
  part('ac-panel','交流保护 / 输出','PCS 后的交流接口，省略接地和保护配置。',[.43,.23,-.02],[.48,.26,.42],electrical);
 }
 part('safety','消防 / 探测示意','仅功能位置示意，不规定灭火介质、消防方案或安全距离。',[container?0:-.32,h-.23,container?.35:0],[container?1.2:.55,.25,.28],(g,s)=>{for(const x of[-s[0]*.3,s[0]*.3])cyl(g,'消防功能容器',[x,0,0],.07,.23,red);box(g,'探测模块',[0,.05,.10],[.12,.10,.06],silver)});
 // The main power boundary is a real sleeve on the enclosure right wall.
 function exitPart(id,label,note,type,y,z){
  const ep=exitPoints.find(e=>e.id===(id==='aux-input'?'aux-ac':container?'dc+':'ac'));
  if(ep){y=ep.position[1];z=container&&id==='external'?(exitPoints.find(e=>e.id==='dc-').position[2]+ep.position[2])/2:ep.position[2];}
  const p=part(id,label,note,[w/2-.035,y,z],[.035,.12,.16],g=>{g.userData.boundary=true;g.userData.shellExit=true;});return p;
 }
 exitPart('external',container?'主 DC 出舱口 · 外置 PCS':'主 AC 出柜口',container?'此电池舱主回路仅直流输出，PCS在舱外；辅助交流不属于PCS主功率回路。':'柜内PCS经交流保护到右壁出线口；非厂家端序。',container?'dc':'ac',.35,container?.65:.40);
 if(container){
  exitPart('aux-input','独立辅助 AC 电源入口','外部辅助电源供给液冷/控制辅助配电，不与电池主直流或舱外PCS主交流混接。','ac',.85,.65);
  part('aux-panel','辅助交流小配电箱','独立辅助电源经辅助保护分配到液冷机组；未表示电压、线序、保护整定或实际供电方案。',[2.5,1.53,-.15],[.50,.13,.20],electrical);
 }
 // Low service tray and a clear front aisle remain separate from equipment bodies.
 const service=new T.Group();service.name='内部检修 / 分线服务区（示意）';root.add(service);
 box(service,'底部分线槽底板',[0,.115,container?.39:.34],[w-.20,.025,container?.32:.16],gray);
 for(const x of[-w/2+.10,w/2-.10])box(service,'分线槽端挡',[x,.14,container?.39:.34],[.025,.05,container?.32:.16],dark);
 for(const id of ['dc-panel','ac-panel','aux-panel'])if(parts.has(id)){
  const p=parts.get(id),[bw,bh,bd]=p.size;
  if(id==='dc-panel'){for(const sign of [-1,1])box(p.group,sign<0?'正极独立铜排（不与负极短接）':'负极独立铜排（不与正极短接）',[sign*bw*.23,-bh*.40,bd/2+.012],[bw*.30,.018,.018],copper);}
  else box(p.group,'交流连接铜排（非相序端子图）',[0,-bh*.40,bd/2+.012],[bw*.74,.018,.018],copper);
 }
 const external={type:container?'dc':'ac',auxiliaryAc:container};
 const padMaterials={dc:material('#b74a3a'),ac:material('#2185ad'),control:material('#57964e'),coolant:material('#32aaa4')};
 const recipes=[];
 function link(from,to,type){
  const channels=type==='dc'?['+','−']:type==='coolant'?['供','回']:[null];
  for(const pole of channels)recipes.push({from,to,type,pole});
 }
 const bats=[...parts.keys()].filter(id=>id.startsWith('battery'));for(const id of bats){link(id,'dc-panel','dc');link('bms',id,'control');link('cooling',id,'coolant');}
 if(container){link('dc-panel','external','dc');link('aux-input','aux-panel','ac');link('aux-panel','cooling','ac');}
 else{link('dc-panel','pcs','dc');link('pcs','ac-panel','ac');link('ac-panel','external','ac');link('bms','pcs','control');}
 function anchorFor(id,c,index){
  const p=parts.get(id),type=c.type,key=type+':'+index;
  const peers=recipes.filter(r=>r.type===type&&(r.from===id||r.to===id)),slot=peers.indexOf(c),[bw,bh,bd]=p.size;
  let x=peers.length===1?0:(slot/(peers.length-1)-.5)*bw*.78;
  let y=({dc:.22,ac:.36,control:-.10,coolant:-.32}[type])*bh;
  let back,front,pad,outlet=new T.Object3D();
  if(p.group.userData.shellExit){
   const z=id==='external'&&container?(c.pole==='+'?-.06:.06):0;
   pad=box(p.group,'壳侧真实出线套管接触端',[.0175,0,z],[.035,.028,.028],type==='dc'&&c.pole==='−'?dark:padMaterials[type]);
   outlet.position.set(0,0,z);
  }else{
   p.group.updateWorldMatrix(true,true);const ray=new T.Raycaster(p.group.localToWorld(new T.Vector3(x,y,bd+1)),new T.Vector3(0,0,-1),0,bd+2);
   const physical=p.group.children.filter(o=>o.isMesh&&!o.userData.family),hit=ray.intersectObjects(physical,true)[0];
   if(!hit)throw Error('未找到独立接口实体面：'+id+'/'+type);
   back=p.group.worldToLocal(hit.point.clone()).z;front=back+.023;
   pad=box(p.group,'独立 '+type+' '+(c.pole??'束')+' 接口垫片',[x,y,(back+front)/2],[.024,.024,.023],type==='dc'&&c.pole==='−'?dark:padMaterials[type]);
   outlet.position.set(x,y,front);
  }
  pad.userData.family=type;outlet.name=id+':'+key;outlet.userData={family:type,pole:c.pole,pad,label:type==='dc'?'DC '+c.pole:type==='ac'?(container?'辅助 AC':'主 AC 束'):type==='coolant'?'冷却 '+c.pole:'通信'};p.group.add(outlet);p.ports.set(key,outlet);return outlet;
 }
 for(const [i,c]of recipes.entries()){
  const group=new T.Group();group.name=c.type+' '+(c.pole??'交流束/通信')+' 内部路径';root.add(group);
  connections.push({...c,fromPort:anchorFor(c.from,c,i),toPort:anchorFor(c.to,c,i),group,ends:[],points:[],auxiliary:container&&c.type==='ac'});
 }
 const wireMats={dc:material('#be493b'),negative:material('#24323e'),ac:material('#2185ad'),auxAc:material('#65aad4'),coolant:material('#32aaa4'),returnCoolant:material('#467cac'),control:material('#57964e')};
 function wire(){root.updateMatrixWorld(true);for(const [index,c]of connections.entries()){
  for(const child of [...c.group.children]){child.geometry.dispose();resources.delete(child.geometry);c.group.remove(child)}
  const a=c.fromPort.getWorldPosition(new T.Vector3()),b=c.toPort.getWorldPosition(new T.Vector3());c.ends=[a,b];
  const front=container?.39+index*.014:.355+index*.011;
  const aExit=parts.get(c.from).group.userData.shellExit,bExit=parts.get(c.to).group.userData.shellExit;
  const aa=aExit?a.clone().add(new T.Vector3(container?-.18:-.07,0,0)):new T.Vector3(a.x,a.y,front),bb=bExit?b.clone().add(new T.Vector3(container?-.18:-.07,0,0)):new T.Vector3(b.x,b.y,front);
  const points=[a,aa,new T.Vector3(aa.x,aa.y,front),new T.Vector3(bb.x,aa.y,front),new T.Vector3(bb.x,bb.y,front),bb,b].filter((p,i,q)=>!i||p.distanceTo(q[i-1])>1e-8);c.points=points;
  const mat=c.type==='dc'?(c.pole==='−'?wireMats.negative:wireMats.dc):c.type==='coolant'?(c.pole==='回'?wireMats.returnCoolant:wireMats.coolant):c.auxiliary?wireMats.auxAc:wireMats[c.type];
  for(let j=1;j<points.length;j++){
   if(c.type==='control'){const delta=points[j].clone().sub(points[j-1]),len=delta.length();for(let t=0;t<len;t+=.09)segment(c.group,'绿色虚线 · 通信',points[j-1].clone().addScaledVector(delta,t/len),points[j-1].clone().addScaledVector(delta,Math.min(len,t+.045)/len),.0035,mat);}
   else segment(c.group,c.type==='coolant'?'内部冷却 '+c.pole+' 管':c.type==='dc'?'内部 DC '+c.pole:c.auxiliary?'独立辅助 AC 束':'主 AC 束',points[j-1],points[j],c.type==='coolant'?.006:.004,mat);
  }
  }}
 function syncWireVisibility(){for(const c of connections)c.group.visible=state.relationships&&state.layers[c.type]!==false&&!state.isolate&&!['solid','exploded'].includes(state.shell);}
 function applyState(next={}){state={...state,...next,layers:{...state.layers,...next.layers}};shell.visible=!['hidden','exploded'].includes(state.shell);service.visible=!state.isolate&&state.shell!=='exploded';shell.traverse(o=>{if(o.isMesh){o.visible=state.shell!=='cutaway'||!['front','right','top'].includes(o.userData.face);o.material.transparent=state.shell==='transparent';o.material.opacity=state.shell==='transparent'?.17:1;o.material.depthWrite=state.shell!=='transparent';}});for(const [id,p]of parts){p.group.visible=!state.isolate||!state.selected||id===state.selected;p.group.position.copy(p.base);if(state.shell==='exploded'){const i=[...parts.keys()].indexOf(id);p.group.position.x+=(p.base.x>=0?1:-1)*(.25+i*.06);p.group.position.z+=(i%3)*.27;p.group.position.y+=i*.035;}}const exploded=state.shell==='exploded';
  if(routeWasExploded!==exploded){wire();routeWasExploded=exploded;}
  syncWireVisibility();return state;
 }
 applyState();return {root,shell,enclosure,parts,connections,external,asset,state:()=>({...state}),applyState,dispose(){if(disposed)return;disposed=true;enclosure.dispose();resources.forEach(r=>r.dispose());root.removeFromParent()}};
}
