import {buildStorageEnclosure} from './storage-enclosure.js';
/** Physical-signature teaching props, not named vendor parts. Origin at grade. */
export function buildLocalModel(T,kind){
 const g=new T.Group(),colors={metal:0x9aafb4,case:0xd9e5e7,dark:0x334d5d,concrete:0x9daab0,blue:0x236987,glass:0x173e51,red:0xb7473d,copper:0xa46643,ceramic:0x6d5141,green:0x578c62,yellow:0xd7a935};
 const mats=new Map(),made=(name,shape,c,p)=>{
  if(!mats.has(c))mats.set(c,new T.MeshStandardMaterial({color:colors[c]??c,roughness:.68,metalness:0.10}));
  const o=new T.Mesh(shape,mats.get(c));o.name=name;o.position.set(...p);o.castShadow=true;o.receiveShadow=true;g.add(o);return o;
 };
 const box=(name,p,s,c)=>made(name,new T.BoxGeometry(...s),c,p);
 const tube=(name,p,r,h,c,r2=r)=>made(name,new T.CylinderGeometry(r,r2,h,20),c,p);
 function stride(name,a,b,r,c){const av=new T.Vector3(...a),bv=new T.Vector3(...b),dv=bv.clone().sub(av);
  const o=tube(name,av.clone().addScaledVector(dv,.5).toArray(),r,dv.length(),c);
  o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dv.normalize());return o;
 }
 const vent=(x,y,z,w,n)=>{box('百叶底板',[x,y,z],[w,n*.086,.035],'dark');for(let i=0;i<n;i++)box('风道百叶',[x,y+(i-(n-1)/2)*.086,z+.031],[w*.9,.031,.05],'metal');};
 const bushing=(x,y,z,h=.4)=>{tube('绝缘瓷柱',[x,y+h*.5,z],.055,h,'ceramic');for(let i=0;i<5;i++)tube('绝缘裙',[x,y+(i+.5)*h/5,z],.094,.026,'ceramic');tube('线端夹头',[x,y+h+.036,z],.052,.072,'copper');};
 const plate=(w,d)=>box('混凝土台基',[0,.06,0],[w,.12,d],'concrete');
 if(kind==='pv'){
  for(const z of [-.95,.95])for(const x of[-1.55,0,1.55]){
   for(const j of [-.46,.46]){stride('斜撑立柱',[x+j,.05,z+.29],[x+j,.81,z-.29],.033,'dark');stride('斜撑联结',[x+j,.08,z-.32],[x+j,.49,z+.43],.025,'metal');}
   const board=new T.Group();board.position.set(x,.66,z);board.rotation.x=.34;g.add(board);
   const add=(name,s,p,m)=>{const o=new T.Mesh(new T.BoxGeometry(...s),m);o.name=name;o.position.set(...p);board.add(o);};
   const aluminum=new T.MeshStandardMaterial({color:0xb9c9d0,metalness:.35,roughness:.58}),cell=new T.MeshStandardMaterial({color:0x175473,roughness:.45}),gridMat=new T.MeshStandardMaterial({color:0x5b85a0});
   add('组件铝框',[1.43,.06,1.19],[0,0,0],aluminum);
   add('光伏电池面',[1.37,.02,1.13],[0,.04,0],cell);
   for(let i=1;i<6;i++)add('电池网格',[.008,.003,1.13],[-.685+i*1.37/6,.052,0],gridMat);
   for(let i=1;i<4;i++)add('电池网格',[1.37,.003,.008],[0,.052,-.565+i*1.13/4],gridMat);
  }
 }else if(kind==='storage'){
  const model=buildStorageEnclosure({variant:'cabinet',size:[1.5,2.5,1.15],sideExits:false});
  model.root.position.y=.12;g.add(model.root);plate(1.85,1.48);
 }else if(kind==='inverter'||kind==='pcs'){
  const multi=kind==='pcs',w=multi?1.48:1.0,h=multi?2.12:1.12,d=multi?.88:.49;
  plate(w+.35,d+.3);
  box(multi?'PCS 深机箱':'组串式逆变器压铸体',[0,.18+h*.5,0],[w,h,d],'case');
  if(multi){box('PCS 抽屉面板',[0,h*.31,d*.53],[w*.90,h*.34,.07],'dark');vent(0,h*.72,d*.54,w*.80,8);}
  else for(let i=0;i<9;i++)box('散热鳍片',[(i-4)*w*.103,.78,-d*.59],[w*.045,.58,.12],'metal');
  box('状态屏',[0,h*.96,d*.53],[w*.46,.16,.05],'glass');
  for(const x of [-.32,-.2,.12,.24])tube('分区出线接头',[x,.22,d*.53],.047,.17,x<0?'red':'blue');
 }else if(kind==='diesel'){
  plate(3.8,1.85);
  box('集成底盘油箱',[0,.22,0],[3.35,.24,1.42],'dark');
  box('隔声罩机组',[0,1.09,0],[3.33,1.46,1.42],0xdadbd3);
  for(const x of [-.88,.30]){
   box('检修门密封线',[x,1.08,.73],[1.02,1.20,.025],'dark');
   box('检修门',[x,1.08,.75],[.97,1.16,.035],'case');
   box('金属门扣',[x+.33,.99,.79],[.052,.16,.05],'dark');
  }
  vent(1.25,1.14,.74,.56,10);box('控制屏嵌板',[.19,1.37,.81],[.37,.22,.055],'glass');
  tube('顶部排气隔热帽',[.9,1.92,-.23],.1,.21,'metal');
 }else if(kind==='switch'||kind==='bus'){
  plate(1.8,1.3);
  for(const s of [-1,1])box('支座',[s*.44,.35,0],[.20,.58,.58],'metal');
  if(kind==='bus'){
   for(const x of [-.54,0,.54])for(const z of[-.29,.29])bushing(x,.54,z,.34);
   for(const z of[-.30,0,.30])stride('分相导体',[-.8,1.02,z],[.8,1.02,z],.055,'copper');
  }else{
   box('断路器机构箱',[0,.69,0],[1.28,.67,.62],'case');
   for(const x of[-.43,0,.43])bushing(x,1.025,0);
   box('操作观察窗',[0,.72,.34],[.35,.19,.035],'glass');box('隔离器位置面板',[.36,.64,.35],[.13,.13,.06],'yellow');
  }
 }else if(kind==='transformer'){
  plate(2.45,1.68);box('变压器油箱',[0,.81,0],[1.62,1.30,1.09],'blue');
  for(const x of [-.89,.89])for(let i=0;i<7;i++)box('散热片',[x,.84,(i-3)*.134],[.345,1.00,.065],'metal');
  for(const x of[-.48,0,.48])bushing(x,1.46,-.07,.42);
  const tank=tube('油枕',[0,1.52,.41],.13,1.42,'metal');tank.rotation.z=Math.PI/2;
 }else if(kind==='grid'){
  for(const x of [-.57,.57])stride('电杆',[x,0,0],[x,3.0,0],.095,'concrete');
  for(const y of [1.85,2.5,2.87]){
   stride('横担',[-.86,y,0],[.86,y,0],.054,'metal');
   for(const x of[-.7,0,.7])bushing(x,y,0,.17);
  }
 }else if(kind==='load'){
  plate(3.35,2.3);
  box('负荷设备房',[0,1.05,0],[2.95,1.87,1.94],'case');
  box('屋面压顶',[0,2.01,0],[3.08,.15,2.07],'blue');
  for(const x of[-.95,0,.95]){
   box('负荷房玻璃窗',[x,1.31,1.01],[.60,.43,.055],'glass');box('窗下饰板',[x,.95,1.015],[.60,.22,.05],'metal');
  }
  box('进线柜',[.98,.45,1.12],[.46,.68,.28],'dark');
 }else return null;
 g.name='代表性设备:'+kind;return g;
}
