import {models,colors} from './campusModels';

// The public site editor ships Three as an ES module. Keep the runtime import local
// and lazy, including its own loader, so other dashboards do not allocate a GL context.
type XYZ=[number,number,number];
type Placement={p:XYZ;size:XYZ;rotation:number;id:number};
// Coordinates in metres. The layout and equipment counts are illustrative only.
export const pins:XYZ[]=[
 [-34,5,12],[-33,9,-14],[-7,10,-15],[29,3,13],[0,3,15],[37,31,-16],
 [-46,6,-13],[46,5,11],[47,5,-3],[12,7,-20],[15,5,12],[22,7,-17]
];
export function campusScene(T:any,buildLocalModel:(T:any,kind:string)=>any){
 const scene=new T.Scene(),objects=new T.Group(),rotors:any[]=[],tracks:any[]=[];
 const sun=new T.DirectionalLight(0xfff4e5,2.45);
 sun.position.set(24,68,42);
 const rim=new T.DirectionalLight(0x79d6ff,1.6);rim.position.set(-25,16,-40);
 scene.add(objects,new T.HemisphereLight(0xd6f3ff,0x687c9d,1.79),sun,rim);
 const shapes:Record<string,any>={box:new T.BoxGeometry(),tank:new T.CylinderGeometry(.5,.5,1,20),pine:new T.ConeGeometry(.5,1,7)};
 const batches=new Map<string,Placement[]>(), ids=new Map<any,number[]>();
 function part(id:number,color:string,p:XYZ,size:XYZ,shape='box',rotation=0){
  const key=shape+':'+color;
  if(!batches.has(key))batches.set(key,[]);
  batches.get(key)!.push({id,p,size,rotation});
 }
 const box=(id:number,c:string,x:number,y:number,z:number,w:number,h:number,d:number)=>part(id,c,[x,y,z],[w,h,d]);
 const light='#d3e4e9',glass='#1a587e',navy='#1b324b',steel='#849cb0';
 box(-1,'#0d253e',0,-2,0,106,2.8,56);
 box(-1,'!#227389',0,-.7,0,105.6,.22,55.6);
 box(-1,'#355267',0,-.34,0,105,.64,55);
 box(-1,'#203248',0,0,1,105,.05,8);
 for(let i=-50;i<=50;i+=4)box(-1,steel,i,.05,2.7,2,.03,.13);
 for(const z of [-3,5,-25,25])box(-1,'#86acbc',0,.06,z,104,.1,.2);
 for(const x of [-50,-23,8,25,41]){
  box(-1,'#203248',x,.01,0,3,.05,50);
  for(let j=-24;j<=24;j+=4)box(-1,steel,x,.05,j,.08,.04,1.3);
 }
 for(let i=-49;i<=49;i+=3.3){
  for(const z of [-26,26]){
   if(z>0&&Math.abs(i)<24)continue;
   const h=2.5+Math.cos(i)*.7;
   box(-1,'#554e44',i,.6,z,.23,1.2,.23);
   part(-1,'#217f78',[i,1.3+h/2,z],[2,h,2],'pine');
   part(-1,'#40ad8c',[i,1.8+h/2,z],[1.55,h*.85,1.55],'pine');
  }
 }
 for(let i=-49;i<=50;i+=12){
  box(-1,steel,i,1.6,4.8,.1,3.2,.1);
  box(-1,'!#ffe9bb',i,3.25,4.6,.26,.15,.8);
 }
 function hall(id:number,x:number,z:number,w:number,d:number,h:number){
  box(id,navy,x,.3,z,w+.7,.6,d+.7);
  box(id,'#89a6ba',x,h/2,z,w,h,d);
  for(let j=1;j<h;j+=2.55){
   box(id,glass,x,j+.32,z,w+.17,.99,d+.15);
   for(let offset=-w/2+.65;offset<w/2;offset+=1.43)
    box(id,(Math.round(offset+j)%4===0)?'!#ffd99c':light,x+offset,j+.32,z+d/2+.09,.13,1,.08);
  }
  box(id,light,x,h,z,w+.58,.45,d+.58);
  box(id,'!'+colors[id],x,h-.4,z+d/2+.13,w,.15,.12);
  box(id,'#59758d',x,h+.25,z,w-.32,.12,d-.32);
 }
 hall(1,-33,-13,15,17,9); hall(2,-7.5,-14,27,18,6);
 for(const x of [-37,-33,-29]){
  box(1,light,x,10,-16,3,1.6,6);
  for(const z of [-17,-15])part(1,navy,[x,10.85,z],[1.65,.15,1.65],'tank');
 }
 const geomCache=new Map<string,any>();
 const skin=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.64,metalness:.16});
 function catalog(id:number,n:number,positions:XYZ[],angle=0){
  const m=models.find(v=>v.productId===['PV-L-650','INV-C-110','ESS-C-233','DC-F-H-120','WT-M-100'][n]);
  if(!m)return;
  const [w,h,d]=m.sizeMm.map(v=>v/1000) as XYZ;
  const hub=(m.hubMm??0)/1000;
  const split=m.kind==='wind'&&hub>0&&m.quads.length===38;
  for(const spin of (split?[false,true]:[false])){
   const key=m.productId+spin;
   if(!geomCache.has(key)){
    const pts:number[]=[],rgb:number[]=[];
    for(const q of split?(spin?m.quads.slice(20):m.quads.slice(0,20)):m.quads){
     const c=new T.Color(q[0]);
     for(const i of [1,4,7,1,7,10]){
      pts.push((q[i]!-.5)*w,q[i+1]!*h-(spin?hub:0),(q[i+2]!-.5)*d);
      rgb.push(c.r,c.g,c.b);
     }
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(pts,3));
    g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
    g.computeVertexNormals();geomCache.set(key,g);
   }
   const mesh=new T.InstancedMesh(geomCache.get(key),skin,positions.length);
   mesh.userData={id,sku:m.productId,revision:m.configurationVersion,version:m.version};
   positions.forEach(([x,y,z],i)=>{
    const mat=new T.Matrix4().makeRotationX(angle);
    if(spin){mesh.position.set(x,hub+y,z);rotors.push(mesh)}
    else mat.setPosition(x,y,z);
    mesh.setMatrixAt(i,mat);
   });
   objects.add(mesh);
  }
 }
 const panels:XYZ[]=[],battery:XYZ[]=[],piles:XYZ[]=[];
 for(let k=0;k<6;k++)for(let j=0;j<20;j++)panels.push([-19.45+j*1.2+(j<10?0:1),6.76,-21+k*2.77]);
 catalog(2,0,panels,.23);
 catalog(2,1,[-15,-12,-9,-6].map(x=>[x,1.75,-4.57]));
 for(let j=0;j<3;j++)for(let k=0;k<7;k++)battery.push([26.9+k*1.81,.34,9+j*4.6]);
 box(3,'#7597a5',32,.17,14,14,.34,16);
 catalog(3,2,battery);
 for(let j=0;j<7;j++){
  const x=-19+j*4.4;
  piles.push([x,0,12]);
  box(4,'#6a91a6',x,.06,15,4,.1,12);
  box(4,light,x-1.97,.13,15,.12,.04,12);
  box(4,'!#59dfcf',x,.14,20.7,3.8,.06,.17);
  if(j===2||j===5)continue;
  box(4,j%2?light:'#56a2dc',x,.66,16.7,2,.8,4.3);box(4,glass,x,1.19,16.55,1.78,.56,2.65);
  box(4,light,x,1.51,16.55,1.73,.12,2);
  for(const dx of [-.98,.98])for(const dz of [15.4,18])box(4,navy,x+dx,.35,dz,.21,.65,.61);
 }
 catalog(4,3,piles);
 catalog(5,4,[[37,0,-16]]);
 box(0,'#6b8398',-35,.16,14,21,.32,15);
 hall(0,-39,16,10,8,5);
 for(const [kind,x,z] of [['transformer',-31,14],['transformer',-28,14],['switch',-38,9],['switch',-34,9]] as const){
  const mesh=buildLocalModel(T,kind);if(!mesh)continue;
  mesh.userData.id=0;mesh.position.set(x,.32,z);objects.add(mesh);
 }
 for(const id of [6,7,8,9,10,11]){
  const [x,h,z]=pins[id]!;
  box(id,'#7896a5',x,.14,z,6.7,.28,10);
  for(const dz of [-2.25,2.25]){
   part(id,light,[x,h/2,z+dz],[3.8,h,3.8],'tank');
   part(id,glass,[x,h+.07,z+dz],[3.1,.16,3.1],'tank');
   part(id,colors[id]!,[x,h*.72,z+dz],[3.87,.66,3.87],'tank');
  }
  box(id,colors[id]!,x+2.2,h*.39,z,.4,.4,6);
  box(id,colors[id]!,x+2.2,h*.2,z+3,.4,h*.4,.4);
 }
 // Dedicated electrical bus. Utilities have separate pipes to their point of use.
 const lanes:Record<number,XYZ[]>={
  0:[[-34,.7,8],[-34,.7,1],[0,.7,1]],1:[[-33,.7,-5],[-33,.7,-.8],[-2,.7,-.8],[0,.7,1]],
  2:[[-7,.8,-5],[-7,.8,-2],[0,.8,-2],[0,.8,1]],3:[[29,.7,8],[29,.7,1],[0,.7,1]],
  4:[[-5,.7,12],[-5,.7,4],[0,.7,4],[0,.7,1]],5:[[37,.7,-16],[37,.7,-1],[2,.7,-1],[0,.7,1]],
  6:[[-41,.6,-13],[-46,.6,-13]],7:[[42,.55,11],[46,.55,11]],8:[[42,.55,-3],[47,.55,-3]],
  9:[[12,.55,-19],[12,.55,-10],[4,.55,-10]],10:[[15,.55,10],[15,.55,3],[9,.55,3],[9,.55,-6]],
  11:[[22,.55,-17],[22,.55,-8],[5,.55,-8]]
 };
 for(const [key,pts] of Object.entries(lanes)){
  const id=Number(key),color=colors[id]!;
  const path=new T.CurvePath();
  for(let j=1;j<pts.length;j++)path.add(new T.LineCurve3(new T.Vector3(...pts[j-1]!),new T.Vector3(...pts[j]!)));
  const length=path.getLength();
  const tube=new T.Mesh(new T.TubeGeometry(path,Math.ceil(length*2),.155,6,false),new T.MeshBasicMaterial({color}));
  scene.add(tube);
  const count=Math.max(1,Math.ceil(length/7));
  const tips=new T.InstancedMesh(new T.ConeGeometry(.53,1.55,8),new T.MeshBasicMaterial({color:0xf0ffff}),count);
  tips.frustumCulled=false;scene.add(tips);
  tracks.push({id,path,length,tube,tips,color});
 }
 for(const r of [1.1,1.6,2.15]){
  const ring=new T.Mesh(new T.TorusGeometry(r,.09,6,36),new T.MeshBasicMaterial({color:0x6fffee}));
  ring.rotation.x=Math.PI/2;ring.position.set(0,.84,1);scene.add(ring);
 }
 for(const [k,items] of batches){
  const [name,c]=k.split(':') as [string,string];
  const mat=c.startsWith('!')?new T.MeshBasicMaterial({color:c.slice(1)}):new T.MeshStandardMaterial({color:c,roughness:.76});
  const mesh=new T.InstancedMesh(shapes[name],mat,items.length),tmp=new T.Object3D();
  items.forEach(({p,size,rotation},i)=>{tmp.position.set(...p);tmp.scale.set(...size);tmp.rotation.y=rotation;tmp.updateMatrix();mesh.setMatrixAt(i,tmp.matrix)});
  ids.set(mesh,items.map(x=>x.id));objects.add(mesh);
 }
 const ground=new T.GridHelper(500,120,0x285072,0x244963);
 ground.position.y=-3.3;ground.material.transparent=true;ground.material.opacity=.34;scene.add(ground);
 return {scene,objects,ids,tracks,rotors};
}
