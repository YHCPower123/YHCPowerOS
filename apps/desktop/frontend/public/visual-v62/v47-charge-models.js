// Original procedural teaching exteriors, in metre-like relative proportions.
// Every returned group is independently owned, centred in X/Z and bottom-grounded.
// No DOM, external textures, renderer or global THREE dependency is required.
export function buildChargeModel(T, kind) {
  if (!['ac-evse','obc','ev-battery','charge-cabinet','charger','ev','v2g','charge-ems'].includes(kind)) return null;
  const g = new T.Group(); g.name = `充电教学设备 · ${kind}`;
  const mat = (color, roughness=.55, metalness=.15, extra={}) => new T.MeshStandardMaterial({color,roughness,metalness,...extra});
  const m = {
    white:mat(0xe4ecec), navy:mat(0x253749), dark:mat(0x121d29,.65), metal:mat(0x8c9aa2,.35,.75),
    green:mat(0x28b999,.36,.25), blue:mat(0x3b83b2,.35,.5), orange:mat(0xe99932), red:mat(0xd94444),
    rubber:mat(0x1b252c,.85,.05), glass:mat(0x1c4256,.22,.42), concrete:mat(0xadb7bc,.93,.01),
    screen:mat(0x112c3c,.24,.22), light:mat(0x9fe7ed,.3,.15,{emissive:0x4ebac5,emissiveIntensity:.3}),
    led:mat(0x46e4bb,.32,.15,{emissive:0x22b88c,emissiveIntensity:.5})
  };
  const mesh=(name,geometry,material,pos=[0,0,0],parent=g)=>{
    const o=new T.Mesh(geometry,material);o.name=name;o.position.fromArray(pos);o.castShadow=true;o.receiveShadow=true;parent.add(o);return o;
  };
  const box=(name,pos,size,material=m.white,parent=g)=>mesh(name,new T.BoxGeometry(...size),material,pos,parent);
  const cyl=(name,pos,r,h,material=m.metal,parent=g,segments=20)=>mesh(name,new T.CylinderGeometry(r,r,h,segments),material,pos,parent);
  const rod=(name,a,b,r,material=m.metal,parent=g)=>{
    const aa=new T.Vector3(...a),bb=new T.Vector3(...b),v=bb.clone().sub(aa);
    const o=cyl(name,aa.clone().add(bb).multiplyScalar(.5).toArray(),r,v.length(),material,parent,12);
    o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());return o;
  };
  const cable=(name,points,r=.027,material=m.rubber,parent=g)=>mesh(name,new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p))),48,r,8,false),material,[0,0,0],parent);
  const rounded=(name,pos,size,material,r=.07,parent=g)=>{
    const [w,h,d]=size, x=-w/2,y=-h/2,s=new T.Shape(),rr=Math.min(r,w/3,h/3);
    s.moveTo(x+rr,y);s.lineTo(x+w-rr,y);s.quadraticCurveTo(x+w,y,x+w,y+rr);s.lineTo(x+w,y+h-rr);s.quadraticCurveTo(x+w,y+h,x+w-rr,y+h);
    s.lineTo(x+rr,y+h);s.quadraticCurveTo(x,y+h,x,y+h-rr);s.lineTo(x,y+rr);s.quadraticCurveTo(x,y,x+rr,y);
    const geo=new T.ExtrudeGeometry(s,{depth:d,bevelEnabled:false,steps:1,curveSegments:6});geo.translate(0,0,-d/2);return mesh(name,geo,material,pos,parent);
  };
  const face=(name,points,material,parent=g)=>{
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(points.flat(),3));geo.setIndex([0,1,2,0,2,3]);geo.computeVertexNormals();
    const mm=material.clone();mm.side=T.DoubleSide;return mesh(name,geo,mm,[0,0,0],parent);
  };
  const plinth=(w,d,h=.12)=>{
    box('混凝土安装底座',[0,h/2,0],[w,h,d],m.concrete);
    for(const x of [-.38,.38])for(const z of [-.32,.32])cyl('底座锚栓',[x*w,h+.012,z*d],.022,.025);
  };
  const vents=(x,y,z,w,count=8,spacing=.045,parent=g)=>{
    const direction=z<0?-1:1;
    const backing=box('进风口暗背板',[x,y,z],[w,count*spacing+.05,.018],m.dark,parent);backing.userData.faceDirection=direction;
    // Distinct open slats stand clear of the backing on the OUTSIDE face.
    for(let i=0;i<count;i++)box('整流模块进风百叶',[x,y+(i-(count-1)/2)*spacing,z+direction*.028],[w+.012,.016,.025],m.metal,parent);
  };
  const display=(name,x,y,z,w,h)=>{
    rounded(name,[x,y,z],[w,h,.025],m.screen,.025);
    box('屏幕电池边框',[x,y+h*.12,z+.018],[w*.62,h*.3,.008],m.light);
    box('屏幕电池暗底',[x,y+h*.12,z+.025],[w*.56,h*.24,.008],m.screen);
    for(let i=0;i<4;i++)box('屏幕充电进度格',[x-w*.21+i*w*.14,y+h*.12,z+.032],[w*.10,h*.16,.009],m.led);
    for(let i=0;i<2;i++)box('屏幕状态读数',[x-w*.08,y-h*(.18+i*.15),z+.022],[w*(.64-i*.18),h*.038,.008],m.light);
  };
  const gun=(name,pos,scale=1,tilt=0)=>{
    const p=new T.Group();p.name=name;p.position.fromArray(pos);p.scale.setScalar(scale);p.rotation.z=tilt;g.add(p);
    rounded('充电枪绝缘外壳',[0,0,0],[.13,.23,.15],m.dark,.045,p);
    const handle=rounded('枪柄防滑握把',[0,-.13,-.025],[.085,.25,.10],m.rubber,.025,p);handle.rotation.x=-.22;
    const nose=cyl('充电枪插接头',[0,.115,.04],.06,.12,m.metal,p);nose.rotation.x=Math.PI/2;
    const lip=cyl('插接端绝缘圈',[0,.115,.108],.065,.018,m.dark,p);lip.rotation.x=Math.PI/2;
    box('枪柄扳机',[0,-.07,.055],[.045,.10,.022],m.green,p);
    box('机械锁扣',[0,.12,-.045],[.035,.055,.06],m.metal,p);
    for(let i=0;i<3;i++)box('枪柄防滑纹',[0,-.14-i*.035,.032],[.068,.008,.012],m.metal,p);
    return p;
  };
  if(kind==='ac-evse'){
    plinth(.65,.62);box('交流设备立柱',[0,.61,-.07],[.12,.98,.13],m.navy);
    rounded('交流壁盒',[0,1.23,0],[.50,.69,.24],m.white,.09);
    rounded('交流前面板',[0,1.23,.132],[.39,.57,.025],m.navy,.07);
    display('交流状态显示屏',0,1.37,.153,.27,.17);
    box('交流充电状态灯',[0,1.10,.157],[.25,.018,.012],m.led);
    const rfid=cyl('感应刷卡区',[0,1.20,.158],.055,.01,m.metal);rfid.rotation.x=Math.PI/2;
    for(const x of [-.18,.18])for(const y of [.96,1.5]){const screw=cyl('盒盖固定螺钉',[x,y,.145],.011,.014);screw.rotation.x=Math.PI/2;}
    cable('交流枪缆',[[.16,.91,.07],[.37,.77,.14],[.38,.31,.14],[.10,.25,.15],[-.29,.43,.16],[-.30,.87,.17]],.021);
    gun('交流充电枪',[-.30,1.02,.17],.85,-.15);
    rod('交流进线护管',[0,.13,-.16],[0,.93,-.16],.027,m.navy);
  }else if(kind==='charger'||kind==='v2g'){
    const v2g=kind==='v2g',w=v2g?.84:.70;
    plinth(w+.25,.83);rounded(v2g?'双向 V2G 充放电主机':'直流终端立柱',[0,1.03,0],[w,1.82,.52],m.white,.065);
    rounded('终端正面功能区',[0,1.15,.278],[w-.13,1.47,.035],m.navy,.045);
    box('终端顶部彩色标识',[0,1.89,.286],[w-.15,.055,.022],v2g?m.green:m.blue);
    display('直流触控显示屏',0,1.46,.305,w-.27,.36);
    display('充电功率状态小屏',0,1.04,.305,.20,.10);
    box('刷卡识别面板',[0,.85,.31],[.19,.14,.016],m.dark);
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)if((i+j)%2===0)box('刷卡图示点',[(-1+i)*.026,.85+(-1+j)*.026,.323],[.013,.013,.008],m.white);
    const stop=cyl('紧急停止按钮',[w*.31,1.1,.315],.046,.035,m.red);stop.rotation.x=Math.PI/2;
    const bezel=cyl('急停黄色座圈',[w*.31,1.1,.292],.06,.018,m.orange);bezel.rotation.x=Math.PI/2;
    vents(0,.44,.301,w-.25,6,.043);
    for(const side of [-1,1]){
      const x=side*(w/2+.06);
      rod('枪座侧支架',[side*w/2,1.12,0],[x,1.12,.07],.03,m.metal);
      cable('直流枪缆',[[side*w*.40,.72,-.12],[side*(w*.5+.24),.66,-.08],[side*(w*.5+.30),.23,.13],[x,.25,.24],[x,1.00,.27]],.032);
      gun('直流充电枪',[x,1.18,.27],1.04,side*.14);
    }
    box('终端柜门接缝',[w*.39,.61,.31],[.008,.28,.008],m.dark);
    if(v2g){
      // Clearly visible paired arrows are capability marks, not default charging animation.
      for(const [yy,dir]of [[1.77,1],[1.68,-1]]){
        box('V2G 双向箭杆',[0,yy,.32],[.26,.022,.02],m.green);
        const a=mesh('V2G 双向箭头',new T.ConeGeometry(.047,.085,3),m.green,[dir*.16,yy,.32]);a.rotation.z=-dir*Math.PI/2;
      }
      vents(0,.86,-.272,w-.12,7,.046);
    }
  }else if(kind==='charge-cabinet'){
    plinth(1.25,.91);box('整流功率柜',[0,1.13,0],[1.08,2.02,.72],m.white);
    box('功率柜顶盖',[0,2.17,0],[1.15,.08,.79],m.navy);
    for(const x of [-.27,.27]){
      box('独立柜门',[x,1.16,.37],[.51,1.90,.03],m.navy);
      for(const y of [.55,1.06,1.57]){
        box('抽屉式整流模块',[x,y,.394],[.45,.43,.026],m.white);
        vents(x,y,.415,.33,6,.043);
        box('模块运行指示灯',[x+.18,y+.16,.44],[.018,.018,.012],m.led);
      }
      box('整流柜门把手',[x+.18,1.87,.432],[.027,.17,.055],m.metal);
    }
    box('整流柜中央门缝',[0,1.15,.40],[.018,1.9,.02],m.dark);
    vents(0,1.12,-.371,.86,15,.075);
    for(const x of [-.45,.45]){box('机柜吊装环支座',[x,2.23,0],[.08,.07,.09],m.metal);}
    rod('交流输入电缆护套',[-.3,.13,-.22],[-.3,.42,-.22],.06,m.dark);
    rod('直流输出电缆护套',[.3,.13,-.22],[.3,.42,-.22],.06,m.orange);
  }else if(kind==='obc'){
    box('OBC 展示支承座',[0,.055,0],[1.16,.11,.85],m.concrete);
    rounded('车载 AC/DC 转换器',[0,.25,0],[1.03,.29,.70],m.metal,.04);
    for(let i=0;i<13;i++)box('OBC 顶部铝制散热筋',[-.45+i*.075,.427,0],[.022,.10,.66],m.metal);
    for(const x of [-.39,.39])for(const z of [-.28,.28])cyl('OBC 固定螺柱',[x,.36,z],.023,.05,m.navy);
    box('OBC 交流输入插接件',[-.24,.25,.405],[.24,.16,.14],m.navy);
    box('OBC 直流高压输出插接件',[.26,.25,.405],[.24,.16,.14],m.orange);
    for(const x of [-.29,-.19,.21,.31]){const c=cyl('电力接口绝缘孔',[x,.25,.481],.022,.012,m.dark);c.rotation.x=Math.PI/2;}
    for(const x of [-.39,.39])rod('液冷接口',[x,.22,-.36],[x,.22,-.49],.033,m.metal);
  }else if(kind==='ev-battery'){
    box('动力电池展示座',[0,.045,0],[1.94,.09,2.6],m.concrete);
    rounded('动力电池包边框',[0,.21,0],[1.79,.24,2.40],m.metal,.08);
    box('电池模组托盘',[0,.32,0],[1.61,.045,2.22],m.navy);
    for(let row=0;row<4;row++)for(let col=0;col<2;col++){
      const x=(col-.5)*.76,z=(row-1.5)*.52;box('电池模组壳体',[x,.44,z],[.69,.21,.46],m.blue);
      for(let i=0;i<5;i++)box('模组可见条纹',[x-.26+i*.13,.551,z],[.015,.008,.41],m.metal);
    }
    for(const z of [-.55,0,.55])box('包体结构横梁',[0,.38,z],[1.72,.08,.045],m.metal);
    box('BMS 与高压接线盒',[0,.45,-1.02],[.85,.20,.25],m.navy);
    for(const x of [-.65,.65])rod('电池高压插座',[x,.28,1.17],[x,.28,1.36],.057,m.orange);
    for(const x of [-.87,.87])for(const z of [-.94,0,.94])cyl('电池包车身固定点',[x,.21,z],.055,.13,m.metal);
  }else if(kind==='ev'){
    // A recognisable five-door vehicle: profiled body, sloped cabin, inset windows and four independent wheels.
    const profile=(name,points,width,material)=>{
      const s=new T.Shape();points.forEach(([z,y],i)=>i?s.lineTo(-z,y):s.moveTo(-z,y));s.closePath();
      const geo=new T.ExtrudeGeometry(s,{depth:width,bevelEnabled:true,bevelThickness:.035,bevelSize:.035,bevelSegments:2,steps:1});
      geo.translate(0,0,-width/2);geo.rotateY(Math.PI/2);return mesh(name,geo,material);
    };
    profile('流线车身',[[-2.10,.43],[-2.07,.77],[-1.6,.91],[1.13,.91],[1.98,.77],[2.16,.58],[2.11,.40]],1.74,m.blue);
    profile('驾驶舱轮廓',[[-1.39,.85],[-.93,1.43],[.62,1.47],[1.31,.89]],1.48,m.blue);
    for(const side of [-1,1]){
      const x=side*.787;
      face('后排侧窗',[[x,.94,-1.25],[x,1.38,-.89],[x,1.40,-.16],[x,.94,-.16]],m.glass);
      face('前排侧窗',[[x,.94,-.06],[x,1.40,-.06],[x,1.41,.58],[x,.94,1.17]],m.glass);
      box('侧门中柱',[x,1.16,-.11],[.028,.47,.072],m.navy);
      for(const z of [-.74,.52])box('车门把手',[side*.894,.83,z],[.035,.031,.18],m.metal);
      box('门下护板',[side*.89,.45,0],[.055,.095,2.36],m.navy);
      rod('后视镜支臂',[side*.78,1.06,.93],[side*.98,1.03,.94],.03,m.navy);
      rounded('车外后视镜',[side*1.03,1.04,.96],[.18,.12,.25],m.navy,.04);
      for(const [z,axle]of [[1.34,'前'],[-1.34,'后']]){
        const label=(side<0?'左':'右')+axle;
        const tire=cyl(label+'轮胎',[side*.88,.34,z],.34,.22,m.rubber,g,32);tire.rotation.z=Math.PI/2;
        const hub=cyl(label+'轮毂',[side*1.001,.34,z],.215,.024,m.metal,g,24);hub.rotation.z=Math.PI/2;
        const cap=cyl(label+'轮心',[side*1.019,.34,z],.065,.03,m.navy);cap.rotation.z=Math.PI/2;
        for(let i=0;i<5;i++){const a=i*Math.PI*2/5;rod('轮毂辐条',[side*1.02,.34+Math.cos(a)*.07,z+Math.sin(a)*.07],[side*1.02,.34+Math.cos(a)*.20,z+Math.sin(a)*.20],.022,m.white);}
      }
    }
    // Sit outside the bevelled cabin face, rather than coinciding with or disappearing inside it.
    face('前风挡玻璃',[[-.69,.995,1.26],[.69,.995,1.26],[.68,1.478,.63],[-.68,1.478,.63]],m.glass);
    face('后风挡玻璃',[[-.69,.998,-1.37],[-.66,1.437,-.97],[.66,1.437,-.97],[.69,.998,-1.37]],m.glass);
    for(const x of [-.57,.57]){
      rounded('前 LED 大灯',[x,.70,2.16],[.44,.10,.045],m.light,.035);
      rounded('后尾灯',[x,.72,-2.125],[.41,.095,.044],m.red,.025);
    }
    box('前保险杠进气口',[0,.49,2.15],[1.12,.10,.024],m.dark);
    box('前车牌',[0,.63,2.11],[.38,.10,.022],m.white);
    box('后车牌',[0,.63,-2.11],[.38,.10,.022],m.white);
    box('底盘动力电池轮廓',[0,.31,0],[1.46,.14,2.08],m.navy);
    rod('车底高压线束示意',[.68,.32,-.85],[.68,.32,.90],.018,m.orange);
    const inlet=cyl('车辆充电插座',[-.913,.80,1.01],.085,.035,m.dark);inlet.rotation.z=Math.PI/2;
    const ring=mesh('充电插口金属外圈',new T.TorusGeometry(.085,.012,8,24),m.metal,[-.935,.80,1.01]);ring.rotation.y=Math.PI/2;
    for(const [y,z]of [[.79,.975],[.79,1.045],[.845,1.01]]){const pin=cyl('插座孔位示意',[-.941,y,z],.013,.012,m.metal);pin.rotation.z=Math.PI/2;}
    const flap=box('打开的充电口盖',[-1.00,.80,.89],[.18,.18,.027],m.blue);flap.rotation.y=-.6;
  }else if(kind==='charge-ems'){
    plinth(.62,.53);box('EMS 控制柜',[0,.77,0],[.48,1.30,.37],m.white);
    display('EMS 调度状态屏',0,1.12,.198,.34,.25);
    box('EMS 柜门接缝',[.19,.54,.198],[.008,.55,.01],m.navy);
    box('EMS 柜门把手',[.14,.66,.215],[.025,.15,.035],m.metal);
    vents(0,.37,.20,.29,5,.04);
    for(let i=0;i<3;i++)box('EMS 通信接口',[(-1+i)*.08,.20,.214],[.045,.032,.018],m.dark);
    rod('无线天线',[.15,1.43,-.12],[.15,1.75,-.12],.013,m.navy);
    cyl('天线底座',[.15,1.43,-.12],.035,.035,m.dark);
  }
  // Normalize the local contact plane and horizontal centre, but preserve proportions.
  // The scene renderer may then scale the group to node.size without a second ground offset.
  g.updateMatrixWorld(true);
  const bounds=new T.Box3().setFromObject(g),c=bounds.getCenter(new T.Vector3());
  const shift=new T.Vector3(-c.x,-bounds.min.y,-c.z);
  for(const child of g.children)child.position.add(shift);
  g.updateMatrixWorld(true);
  const size=new T.Box3().setFromObject(g).getSize(new T.Vector3());
  g.userData={kind,scope:'教学比例外观；非厂家型号、针脚、安装或充放电许可',bidirectional:kind==='v2g',nominalSize:size.toArray()};
  let disposed=false;
  g.userData.dispose=()=>{
    if(disposed)return;disposed=true;const geometries=new Set(),materials=new Set(Object.values(m));
    g.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)for(const material of Array.isArray(o.material)?o.material:[o.material])materials.add(material)});
    geometries.forEach(o=>o.dispose());materials.forEach(o=>o.dispose());
  };
  return g;
}
