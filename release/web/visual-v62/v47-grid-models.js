// Original public-exterior teaching miniatures. Not site layouts, capacity ratings or engineering designs.
// Each group has a grounded origin; caller fits its stable visual envelope to abstract node.size.
export function buildGridModel(T,kind){
 const supported=['thermal','nuclear','hydro','pumped','bio','stepup','ehv500','hv220','hv110','stepdown','transmission','agri','industry','commercial','residential','integrated','dispatch'];
 if(!supported.includes(kind))return null;
 const g=new T.Group();g.name='电网实体外观:'+kind;g.userData={publicExteriorOnly:true,engineeringDesign:false,kind};
 const mat=(c,m=.05)=>new T.MeshStandardMaterial({color:c,roughness:.72,metalness:m});
 const M={wall:mat(0xd9e0df),steel:mat(0x617984,.45),dark:mat(0x354b58),roof:mat(0x61869b),water:mat(0x398eaf,.25),green:mat(0x79916e),earth:mat(0x999e86),copper:mat(0xac7853,.3),red:mat(0xa64b41),glass:mat(0x4a809d,.3),cream:mat(0xe7d8b7)};
 const mesh=(name,geo,x,y,z,m)=>{const a=new T.Mesh(geo,m);a.name=name;a.position.set(x,y,z);a.castShadow=true;a.receiveShadow=true;g.add(a);return a};
 const B=(name,x,y,z,w,h,d,m=M.wall)=>mesh(name,new T.BoxGeometry(w,h,d),x,y,z,m);
 const C=(name,x,y,z,rt,rb,h,m=M.steel)=>mesh(name,new T.CylinderGeometry(rt,rb,h,24),x,y,z,m);
 const rod=(name,a,b,r=.045,m=M.steel)=>{const p=new T.Vector3(...a),v=new T.Vector3(...b).sub(p);const o=C(name,...p.addScaledVector(v,.5).toArray(),r,r,v.length(),m);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());return o};
 const base=(w=6.6,d=4.8)=>B('厂区教学底板',0,.10,0,w,.2,d,M.earth);
 const house=(x,z,w=2,d=1.6,h=1.2,roof=M.roof)=>{
  B('建筑外墙',x,.2+h/2,z,w,h,d);B('檐口屋面',x,.22+h,z,w+.14,.12,d+.14,roof);
  for(let i=0;i<Math.max(2,Math.floor(w/.5));i++)B('立面采光窗',x-w/2+.25+i*.5,.2+h*.6,z+d/2+.012,.27,.32,.025,M.glass);
  B('入口',x,.50,z+d/2+.025,.30,.60,.04,M.dark);
 };
 const pitched=(x,z,w,d,h=1)=>{house(x,z,w,d,h);const geo=new T.CylinderGeometry(w*.57,w*.57,d+.16,3,1);const roof=mesh('双坡厂房屋顶',geo,x,h+.37,z,M.roof);roof.rotation.z=Math.PI/2;roof.rotation.y=Math.PI/2;roof.scale.set(.43,1,1)};
 const stack=(x,z,h=3.5)=>{C('排烟烟囱',x,.2+h/2,z,.17,.26,h,M.wall);for(const y of [.60,.78,.92])C('烟囱色带',x,.2+h*y,z,.18+(1-y)*.08,.18+(1-y)*.08,.16,M.red)};
 const cooling=(x,z)=>{
  const pts=[[.78,0],[.70,.3],[.50,1.2],[.47,1.7],[.57,2.5]].map(([r,y])=>new T.Vector2(r,y));
  mesh('自然通风冷却塔外壳',new T.LatheGeometry(pts,32),x,.2,z,M.wall);
  C('冷却塔顶部开口阴影',x,2.685,z,.525,.525,.015,M.dark);
  for(let i=0;i<10;i++){const t=i*Math.PI/5;rod('冷却塔底支柱',[x+Math.cos(t)*.69,.2,z+Math.sin(t)*.69],[x+Math.cos(t)*.70,.49,z+Math.sin(t)*.70],.035)}
 };
 const transformer=(x,z,s=1)=>{
  B('主变基础',x,.28,z,1.35*s,.16,1.05*s,M.wall);B('主变油箱',x,.7,z,.78*s,.70,.66*s,M.steel);
  for(const side of [-1,1])for(let i=0;i<6;i++)B('主变散热片',x+side*.51*s,.7,z+(-.32+i*.128)*s,.19*s,.62,.045*s,M.wall);
  for(const dx of [-.25,0,.25]){C('主变绝缘套管',x+dx*s,1.26,z-.12*s,.055,.065,.40,M.cream);for(let i=0;i<4;i++)C('套管伞裙',x+dx*s,1.12+i*.085,z-.12*s,.088,.088,.025,M.cream);C('套管接线帽',x+dx*s,1.49,z-.12*s,.045,.045,.06,M.copper)}
  const tank=C('主变储油柜',x,1.05,z+.30*s,.14,.14,.63*s,M.steel);tank.rotation.z=Math.PI/2;
 };
 const yard=(banks,bays)=>{
  base(7,5);for(let i=0;i<banks;i++)transformer((i-(banks-1)/2)*1.7,.95);
  for(let row=0;row<2;row++){
   const z=-1.65+row*1.15;
   for(let i=0;i<bays;i++){const x=(i-(bays-1)/2)*.95;for(const dx of [-.21,0,.21]){C('开关场绝缘柱',x+dx,.77,z,.045,.055,1.1,M.cream);for(let j=0;j<4;j++)C('绝缘柱伞裙',x+dx,.43+j*.21,z,.075,.075,.025,M.cream)}B('户外开关机构',x,.46,z+.21,.22,.42,.16,M.steel)}
   for(const x of [-2.8,2.8]){rod('母线门架立柱',[x,.2,z],[x,2.3,z],.065);rod('门架斜撑',[x,.2,z],[x+(x<0?.35:-.35),1.2,z],.045)}
   rod('母线门架横梁',[-2.8,2.3,z],[2.8,2.3,z],.07);
   for(const dx of [-.18,0,.18])rod('抽象三相母线',[-2.5,1.6+dx,z],[2.5,1.6+dx,z],.018,M.copper);
  }
  house(2.55,1.25,.85,1.05,.7);g.userData.voltageTierIllustrationOnly=true;
 };
 if(['stepup','ehv500','hv220','hv110','stepdown'].includes(kind)){
  const cfg={stepup:[2,3],ehv500:[3,5],hv220:[2,4],hv110:[1,3],stepdown:[1,2]}[kind];yard(...cfg);
  if(kind==='stepup'){B('发电侧升压连接廊',0,.40,2.15,3.9,.4,.4,M.roof)}
  if(kind==='stepdown')for(let i=0;i<4;i++)B('低压配电出线柜',-2.4+i*.45,.65,1.45,.34,.90,.6,M.roof);
 }else if(kind==='transmission'){
  base(3.6,3);const levels=[[.2,1.10],[1.6,.82],[3,.42],[4.6,.20],[5.7,.04]];
  for(let l=0;l<levels.length-1;l++){const [y,a]=levels[l],[yy,b]=levels[l+1];for(const sx of [-1,1])for(const sz of [-1,1]){rod('角钢塔腿',[sx*a,y,sz*a],[sx*b,yy,sz*b],.055);rod('塔身交叉腹杆',[sx*a,y,sz*a],[-sx*b,yy,sz*b],.026);rod('塔身交叉腹杆',[sx*a,y,sz*a],[sx*b,yy,-sz*b],.026)}}
  for(const [y,w] of [[3.2,1.65],[4.25,1.38],[5.15,1.10]]){rod('输电横担',[-w,y,0],[w,y,0],.065);for(const side of [-1,1]){rod('横担斜撑',[side*w,y,0],[0,y+.4,0],.035);for(let j=0;j<5;j++)C('悬垂绝缘子串',side*w,y-.09-j*.08,0,.09,.09,.045,M.cream);rod('导线短段',[side*w,y-.46,-.8],[side*w,y-.46,.8],.018,M.dark)}}
 }else if(kind==='thermal'){
  base();house(-.65,.75,3.4,1.5,1.35);house(-.65,-.4,2.7,1.3,2.35);stack(1.15,-1.4,4.5);stack(1.8,-1.4,4.1);cooling(2.1,.9);
  for(let i=0;i<5;i++)B('锅炉房立面肋柱',-1.8+i*.55,1.4,.29,.06,2.3,.05,M.steel);
  B('输煤廊外壳',-2.6,.7,-.2,.4,.5,3.5,M.dark);
 }else if(kind==='nuclear'){
  base();house(0,1.25,4.8,1.25,1);for(const x of [-1.25,1.25]){C('安全壳外墙',x,1.15,-.40,.80,.80,1.9,M.wall);mesh('安全壳穹顶外观',new T.SphereGeometry(.80,24,14,0,Math.PI*2,0,Math.PI/2),x,2.10,-.40,M.wall);B('附属厂房外观',x, .65,-1.55,1.65,.9,.7,M.cream)}
  // Public exterior only. No reactor internals, security or site-specific arrangements.
  for(let i=0;i<5;i++)B('汽机房屋顶采光带',-1.8+i*.85,1.28,1.25,.5,.08,.7,M.glass);
 }else if(kind==='hydro'){
  base();B('上游水面',0,.55,-1.3,5.8,.12,1.65,M.water);B('坝体',0,1.15,-.25,5.8,1.9,.65,M.wall);B('坝顶通道',0,2.14,-.25,6,.12,.85,M.steel);
  for(let i=0;i<6;i++){B('泄洪闸墩',-2.5+i,1.45,.18,.18,1.4,.45,M.wall);B('泄水槽示意',-2+i,.60,.55,.65,.12,1.2,M.water)}
  house(0,1.45,3.3,1, .7);B('下游水面',0,.25,2.03,5.8,.08,.5,M.water);
 }else if(kind==='pumped'){
  base();B('上库山台',-1.5,1,-.95,3,1.6,2.2,M.green);B('上水库围堤',-1.5,1.94,-.95,2.8,.28,2,M.wall);B('上水库水面',-1.5,2.10,-.95,2.5,.07,1.7,M.water);
  B('下水库围堤',1.5,.37,1.2,2.8,.3,1.6,M.wall);B('下水库水面',1.5,.54,1.2,2.5,.06,1.3,M.water);house(.5,-.75,1.8,1,.8);
  for(const z of [-.45,.0])rod('地形外露输水管示意',[-1.1,1.82,z],[.9,.60,z+.9],.14,M.steel);
  B('上库检修小屋',-2.4,2.4,-1.4,.5,.5,.5,M.cream);
 }else if(kind==='bio'){
  base();pitched(0,.8,3.5,1.7,1.15);house(.55,-.85,2.1,1.3,1.8);stack(2,-1.3,3.1);
  for(const x of [-2.4,-1.5]){C('生物质料仓',x,1.1,-.9,.43,.43,1.8,M.cream);C('料仓锥顶',x,2.13,-.9,0,.46,.30,M.steel)}
  for(let i=0;i<4;i++)C('燃料捆示意',-2.3+i*.5,.45,1.7,.20,.20,.50,M.copper);rod('送料封闭输送廊',[-1.5,.75,-.9],[-.25,1.55,-.9],.16,M.dark);
 }else if(kind==='agri'){
  base();for(const z of [-1.15,.0,1.15]){const o=mesh('温室拱棚',new T.CylinderGeometry(.50,.50,4.8,20,1,true,0,Math.PI),0,.42,z,M.glass);o.rotation.z=Math.PI/2;for(let i=0;i<7;i++)B('种植畦垄',-2.5+i*.8,.28,z,.18,.16,.8,M.green)}house(2.45,1.2,.6,.8,1);
 }else if(kind==='industry'){
  base();pitched(-.6,.25,4.2,2.8,1.2);house(2,-.8,1.2,1.2,1.9);stack(2.2,1.3,2.5);for(let i=0;i<4;i++)B('屋顶通风器',-2+i,1.9,.25,.35,.2,.5,M.steel);
 }else if(kind==='commercial'||kind==='dispatch'){
  base();house(0,0,4,2.5,kind==='dispatch'?1.9:2.6);for(let row=0;row<3;row++)for(let i=0;i<7;i++)B('玻璃幕墙格窗',-1.65+i*.55,.6+row*.6,1.275,.42,.42,.03,M.glass);
  B('入口雨棚',0,.92,1.65,2.5,.12,.8,M.roof);
  if(kind==='dispatch'){C('屋顶通信基座',1,2.25,-.6,.3,.3,.25,M.steel);rod('通信桅杆',[1,2.2,-.6],[1,3,-.6],.035);B('调度建筑蓝色横带',0,1.6,1.3,3.8,.2,.04,M.roof)}
 }else if(kind==='residential'){
  base();for(const [x,z,h] of [[-1.6,-.8,2.8],[.4,-1,3.6],[1.8,1,2.1]]){house(x,z,1.25,1.2,h);for(let j=0;j<Math.floor(h/.5);j++)for(const dx of [-.3,.3])B('住宅阳台',x+dx,.55+j*.5,z+.66,.42,.12,.2,M.cream)}
  B('绿化庭院',-.8,.24,1.1,2.2,.08,1.4,M.green);
 }else if(kind==='integrated'){
  base();house(-1.5,-.3,2.4,2,1.3);for(let i=0;i<4;i++)B('屋顶光伏板',-2.35+i*.55,1.65,-.3,.48,.07,1.5,M.glass);for(let i=0;i<3;i++){B('储能外柜',1+i*.57,.85,-.9,.45,1.3,.7,M.wall);B('储能柜通风板',1+i*.57,.9,-.535,.32,.7,.025,M.dark)}
  transformer(1.7,1.1,.8);for(const x of [-2.1,-1.3]){B('车棚支柱',x,.8,1.4,.07,1.2,.07,M.steel);B('光伏车棚顶',x,1.44,1.4,.85,.10,1.2,M.glass)}
 }
 return g;
}
