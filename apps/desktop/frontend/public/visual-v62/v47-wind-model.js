/** Neutral horizontal-axis wind turbine. Visual metres, not a rated manufacturer model.
 * Tower-base port represents internal down-tower collection; no exterior hanging cable.
 */
export function buildWindModel(T,{detail=true}={}){
 const root=new T.Group();root.name='三叶片水平轴风力发电机';const resources=new Set(),own=x=>(resources.add(x),x);
 const white=own(new T.MeshStandardMaterial({color:0xe4eaec,roughness:.65,metalness:.12}));
 const gray=own(new T.MeshStandardMaterial({color:0x627a85,roughness:.82})),black=own(new T.MeshStandardMaterial({color:0x263c48,roughness:.75}));
 function add(parent,name,g,m,p=[0,0,0]){const mesh=new T.Mesh(own(g),m);mesh.name=name;mesh.position.set(...p);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;}
 add(root,'圆形基础顶面（示意）',new T.CylinderGeometry(.48,.52,.14,40),gray,[0,.07,0]);
 add(root,'锥形钢塔筒',new T.CylinderGeometry(.16,.28,4.96,40),white,[0,2.62,0]);
 add(root,'偏航轴承外罩',new T.CylinderGeometry(.23,.22,.16,40),gray,[0,5.04,0]);
 const shape=new T.Shape(),x=-.32,y=-.27,w=.64,h=.58,r=.12;
 shape.moveTo(x+r,y);shape.lineTo(x+w-r,y);shape.quadraticCurveTo(x+w,y,x+w,y+r);shape.lineTo(x+w,y+h-r);shape.quadraticCurveTo(x+w,y+h,x+w-r,y+h);shape.lineTo(x+r,y+h);shape.quadraticCurveTo(x,y+h,x,y+h-r);shape.lineTo(x,y+r);shape.quadraticCurveTo(x,y,x+r,y);
 add(root,'流线机舱外罩',new T.ExtrudeGeometry(shape,{depth:1.3,bevelEnabled:true,bevelSegments:3,steps:1,bevelSize:.035,bevelThickness:.045}),white,[0,5.1,-.58]);
 const shaft=add(root,'短主轴外罩',new T.CylinderGeometry(.19,.19,.30,32),gray,[0,5.1,.87]);shaft.rotation.x=Math.PI/2;
 const rotor=new T.Group();rotor.name='三叶片转子';rotor.position.set(0,5.1,1.05);root.add(rotor);
 const hub=add(rotor,'轮毂与整流罩',new T.SphereGeometry(.26,32,20),white,[0,0,.07]);hub.scale.z=1.6;
 function bladeGeometry(){
  const positions=[],indices=[],sections=24,sides=24;
  for(let j=0;j<=sections;j++){
   const t=j/sections,span=.16+2.74*t,chord=t<.22?.16+1.02*t:.3844-(t-.22)*.42;
   const twist=(22-19*t)*Math.PI/180,sweep=.13*t*t,thickness=.17*(1-.60*t);
   for(let k=0;k<sides;k++){
    const theta=2*Math.PI*k/sides,foilX=.5*(1-Math.cos(theta));
    // Closed cambered airfoil section, with a narrow trailing edge.
    const xx=(foilX-.30)*chord,z=(Math.sin(theta)*thickness*.5+Math.sin(Math.PI*foilX)*.025)*chord;
    positions.push(sweep+xx*Math.cos(twist)+z*Math.sin(twist),span,-xx*Math.sin(twist)+z*Math.cos(twist));
   }
  }
  for(let j=0;j<sections;j++)for(let k=0;k<sides;k++){
   const a=j*sides+k,b=j*sides+(k+1)%sides,c=(j+1)*sides+k,d=(j+1)*sides+(k+1)%sides;indices.push(a,b,c,b,d,c);
  }
  for(let k=1;k<sides-1;k++){indices.push(0,k+1,k);const a=sections*sides;indices.push(a,a+k,a+k+1);}
  const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.setIndex(indices);geometry.computeVertexNormals();return geometry;
 }
 const bladeGeo=bladeGeometry();for(let i=0;i<3;i++){
  const blade=add(rotor,'复合材料翼型叶片 '+(i+1),bladeGeo,white);blade.rotation.z=i*2*Math.PI/3;
  blade.userData={component:'blade',rootChord:.16,maxChord:.3844,tipChord:.0568,rootTwist:22,tipTwist:3};
 }
 if(detail){
  add(root,'塔底检修门',new T.BoxGeometry(.21,.37,.026),gray,[0,.40,.276]);
  add(root,'门把手',new T.BoxGeometry(.014,.055,.025),black,[.06,.40,.299]);
  for(const y of[1.85,3.5])add(root,'塔筒节段接缝',new T.TorusGeometry(.28-(y-.14)/4.96*.12,.007,6,40),gray,[0,y,0]).rotation.x=Math.PI/2;
  for(let i=0;i<6;i++)add(root,'机舱散热百叶',new T.BoxGeometry(.012,.18,.07),gray,[.355,5.08,-.43+i*.12]);
  add(root,'风速风向仪支杆',new T.CylinderGeometry(.012,.012,.19,8),gray,[0,5.52,-.30]);
  add(root,'风速风向仪（静态）',new T.BoxGeometry(.18,.025,.025),black,[0,5.62,-.30]);
 }
 add(root,'塔底电气接口标记（非厂家端子）',new T.BoxGeometry(.07,.04,.06),black,[0,.18,.29]);
 let disposed=false;root.userData={rotor,nominalFootprint:[6,6],electricalPort:{position:[0,.18,.32],direction:[0,0,1],type:'ac',note:'机组内变流及塔内电缆未展开，外接线从塔底示意接口引出。'},manufacturerVerified:false,dispose(){if(disposed)return;disposed=true;for(const r of resources)r.dispose();}};
 return root;
}
