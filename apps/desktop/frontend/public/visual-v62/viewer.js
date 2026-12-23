import {createSceneRenderer} from './scene-quality.js';
import {canvasSelectionGesture,visibleWithin,calibrateBox,measurePort,meshBoundsIn} from './standard-scene-interaction.js';
import {createStandardPvRack} from './standard-pv-rack.js';
import {resolveSceneContext,installSceneNavigation} from './scene-navigation.js';
import {installSiteEditor} from './site-editor.js';
import {teachingData} from './teaching-data.js';
import {renderDiagram} from './diagrams.js';
import {createDiagramViewport} from './diagram-viewport.js';
import * as T from 'three';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {GLTFExporter} from './vendor/exporters/GLTFExporter.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
let sidebarCollapsed=false;
const viewWidth=()=>Math.max(320,innerWidth); 
// PCF uses light.shadow.radius; PCFSoft in the bundled Three.js has a fixed kernel.
const r=createSceneRenderer(T,{antialias:true});r.setSize(viewWidth(),innerHeight);r.setPixelRatio(Math.min(devicePixelRatio,2));r.shadowMap.enabled=true;r.shadowMap.type=T.PCFShadowMap;r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=1.2;document.body.prepend(r.domElement);
const s=new T.Scene();s.background=new T.Color('#dce6ec');let c=new T.PerspectiveCamera(38,viewWidth()/innerHeight,.01,100);const controls=new OrbitControls(c,r.domElement);controls.enableDamping=true;controls.maxPolarAngle=Math.PI*.90;function reset(){c.position.set(4.45,4.2,6.5);controls.target.set(-.32,.48,0);controls.update()}reset();
// Stable sky/ground diffuse fill; only the sun is a direct light.
const skyFill=new T.HemisphereLight(0xf5f9ff,0xc7d0d6,2.0);skyFill.name='标准场景 · 环境补光（漫反射）';s.add(skyFill);
// One broad, static reflected sky patch, not an additional direct light or visible sky.
function makeSoftEnvironment(){
 const width=128,height=64,pixels=new Uint8Array(width*height*4);
 const skyPatch=new T.Vector3(-.52,.70,-.49).normalize();
 for(let y=0;y<height;y++){
  const lat=((y+.5)/height-.5)*Math.PI,cosLat=Math.cos(lat),sinLat=Math.sin(lat);
  for(let x=0;x<width;x++){
   const az=((x+.5)/width-.5)*2*Math.PI;
   const dp=skyPatch.x*cosLat*Math.cos(az)+skyPatch.y*sinLat+skyPatch.z*cosLat*Math.sin(az);
   const v=.035+.965*Math.pow(Math.max(0,dp),6),i=(y*width+x)*4;
   pixels[i]=Math.round(v*250);pixels[i+1]=Math.round(v*253);pixels[i+2]=Math.round(v*255);pixels[i+3]=255;
  }
 }
 const map=new T.DataTexture(pixels,width,height,T.RGBAFormat);
 map.name='低强度环境反光';map.mapping=T.EquirectangularReflectionMapping;
 map.colorSpace=T.LinearSRGBColorSpace;map.wrapS=T.RepeatWrapping;
 map.minFilter=map.magFilter=T.LinearFilter;map.needsUpdate=true;return map;
}
s.environment=makeSoftEnvironment();s.environmentIntensity=.30;

const mats={white:new T.MeshStandardMaterial({color:0xe1eaf0,metalness:.25,roughness:.32}),metal:new T.MeshStandardMaterial({color:0x8a9ca8,metalness:.8,roughness:.28}),dark:new T.MeshStandardMaterial({color:0x172e3d,metalness:.25,roughness:.4}),blue:new T.MeshStandardMaterial({color:0x207cad,metalness:.35,roughness:.32}),red:new T.MeshStandardMaterial({color:0xc64b42}),black:new T.MeshStandardMaterial({color:0x26313e}),purple:new T.MeshStandardMaterial({color:0x9676bb}),green:new T.MeshStandardMaterial({color:0x329988})};
function box(parent,name,pos,size,mat){const o=new T.Mesh(new T.BoxGeometry(...size),mat);o.name=name;o.position.set(...pos);o.castShadow=true;o.receiveShadow=true;parent.add(o);return o}
function cyl(parent,name,pos,rad,len,mat){const o=new T.Mesh(new T.CylinderGeometry(rad,rad,len,24),mat);o.name=name;o.position.set(...pos);o.rotation.x=Math.PI/2;parent.add(o);return o}
const labels=[];function label(obj,text,internal=false){const el=document.createElement('div');el.className='tag'+(internal?' internal':'');el.textContent=text;const leader=document.createElement('div');leader.className='leader';document.querySelector('#tags').append(leader);document.querySelector('#tags').append(el);labels.push({obj,el,leader,internal,text})}
function port(parent,id,pos,color){const o=new T.Object3D();o.name=id;o.position.set(...pos);o.userData={id,physical_port:false,kind:'generic_teaching_anchor'};parent.add(o);const ring=new T.Mesh(new T.TorusGeometry(.035,.009,8,24),mats[color]);o.add(ring);label(o,id.startsWith('INV/')?'逆变器 '+id.split('/').pop():id.includes('/')?id.split('/').pop():id);return o}
const floor=box(s,'display plinth',[0,-.13,0],[6.7,.2,3.7],mats.white.clone());const floorY=-.03;const inverter=new T.Group();inverter.name='generic-inverter';inverter.position.set(1.55,.40,0);s.add(inverter);
const shells=[];shells.push(box(inverter,'rear housing',[0,.7,-.18],[1.2,1.4,.10],mats.metal.clone()));shells.push(box(inverter,'left wall',[-.58,.7,.03],[.06,1.4,.36],mats.white.clone()));shells.push(box(inverter,'right wall',[.58,.7,.03],[.06,1.4,.36],mats.white.clone()));shells.push(box(inverter,'top',[0,1.38,.03],[1.2,.06,.36],mats.white.clone()));shells.push(box(inverter,'base',[0,.02,.03],[1.2,.06,.36],mats.white.clone()));const cover=box(inverter,'front cover',[0,.7,.24],[1.18,1.36,.06],mats.white.clone());shells.push(cover);
const display=box(inverter,'status glass',[0,1.1,.28],[.78,.16,.025],mats.dark);const displayLabel=new T.Object3D();displayLabel.position.set(0,1.22,.31);inverter.add(displayLabel);label(displayLabel,'通用组串逆变器');
const fallbackFins=new T.Group();fallbackFins.name='加载占位散热片';inverter.add(fallbackFins);for(let i=0;i<14;i++)box(fallbackFins,'rear cooling fin',[-.52+i*.08,.7,-.27],[.025,1.23,.14],mats.metal);
let inside=null,internalResource=null,detailView=false,lazyGeneration=0;window.lazyStats={importCalls:0,builds:0,disposals:0,internalMeshCount:0};
// Explicit generic sockets, with their anchor at the OUTER socket face.
const stubSockets=[];for(const [id,x,ma]of[['DC+',-.37,'red'],['DC−',-.18,'black'],['AC',.32,'blue']])stubSockets.push(cyl(inverter,'socket '+id,[x,-.055,.08],id==='AC'?.055:.035,.10,mats[ma]));
const invP=port(inverter,'INV/DC+',[-.37,-.055,.135],'red'),invN=port(inverter,'INV/DC−',[-.18,-.055,.135],'black'),invAC=port(inverter,'INV/AC',[.32,-.055,.135],'blue');
const acbox=new T.Group();acbox.position.set(2.68,floorY,.3);s.add(acbox);box(acbox,'AC teaching endpoint',[0,.35,0],[.55,.7,.38],mats.white);const acEnd=port(acbox,'用户交流母线',[0,.18,.2],'blue');
let currentView='3d',siteEditor=null,sceneNavigation=null,detailReturn=null;
const panels=[],ports=[],routes=[],internalFlows=[];let detailedExterior=null,rack=null,inverterFit=null;let back=false,separate=false,mode='exterior',panelGap=.03,rackStyle='tilt',rackBase='concrete',rackClearance=1.8,rackAngle=12;
const panelFrameThickness=.03,ratios={pv:1,mount:1,inverter:1,bus:1,dc:1,ac:1};
const referenceInverter=[.365,.365,.156],referenceBus=[.55,.70,.38];
function deviceSize(id){return (id==='inverter'?referenceInverter:referenceBus).map(v=>v*ratios[id])}
function scaleInverter(){
 if(!detailedExterior)return;
 inverterFit=calibrateBox(T,inverter,detailedExterior,referenceInverter,ratios.inverter);
 inverter.position.y=floorY+.35-inverterFit.box.min.y*inverter.scale.y;
 inverter.updateWorldMatrix(true,true);
 for(const [anchor,name] of [[invP,'Inverter / DC cable tail'],[invN,'Inverter / DC cable tail.001'],[invAC,'Inverter / AC cable tail']]){
  anchor.position.copy(inverter.worldToLocal(measurePort(T,detailedExterior,name)));
 }
 const b=inverterFit.box,center=b.getCenter(new T.Vector3());displayLabel.position.set(center.x,b.max.y,center.z);
}
function focusInverter(){const to=inverter.position.clone().add(new T.Vector3(0,.24*ratios.inverter,0)),f=ratios.inverter;c.position.copy(to).add(new T.Vector3(.90,.56,1.30).multiplyScalar(f));controls.target.copy(to);controls.update()}
const isMounted=()=>!back&&!separate&&!detailView;
const isRaisedRack=()=>rackStyle.startsWith('raised-');
const panelPitch=()=>rackStyle==='flat'||rackStyle==='raised-flat'?0:rackStyle==='raised-tilt'?rackAngle:12;
function layoutPanels(){
 const gap=separate?.52:panelGap,angle=T.MathUtils.degToRad(panelPitch());
 // +Z is the lower/front edge. Measure clearance at its actual frame underside,
 // not the centre, rail, post top, or an overall uniform scale.
 const y=isRaisedRack()?floorY+rackClearance+Math.sin(angle)*panelLength/2+Math.cos(angle)*panelFrameThickness*ratios.pv/2:rackStyle==='flat'?.42:.65;
 panels.forEach((o,i)=>o.position.set(-2.42+i*(panelWidth+gap),y,0));
}
function frameRaisedRack(){
 if(!isRaisedRack()||detailView||siteEditor?.enabled||!panels.length)return;
 s.updateMatrixWorld(true);
 const bounds=new T.Box3();for(const object of [...panels,rack?.root,detailedExterior,acbox,floor])if(object)bounds.union(new T.Box3().setFromObject(object,true));
 const sphere=bounds.getBoundingSphere(new T.Sphere()),radius=Math.max(1,sphere.radius)*1.12;
 const direction=c.position.clone().sub(controls.target).normalize();if(direction.lengthSq()<.5)direction.set(4.77,3.72,6.5).normalize();
 let distance=radius*3;
 if(c.isPerspectiveCamera){const halfFov=T.MathUtils.degToRad(c.fov/2),limiting=Math.min(halfFov,Math.atan(Math.tan(halfFov)*c.aspect));distance=radius/Math.sin(limiting)}
 else if(c.isOrthographicCamera){const aspect=viewWidth()/innerHeight,halfY=radius/Math.min(1,aspect);c.left=-halfY*aspect;c.right=halfY*aspect;c.top=halfY;c.bottom=-halfY;c.zoom=1}
 controls.target.copy(sphere.center);c.position.copy(sphere.center).addScaledVector(direction,distance);c.updateProjectionMatrix();controls.update();
}
function syncRackControls(){
 document.querySelector('#rack-clearance-controls').hidden=!isRaisedRack();
 document.querySelector('#rack-angle-controls').hidden=rackStyle!=='raised-tilt';
 document.querySelector('#rack-clearance-value').textContent=rackClearance.toFixed(2)+' m';
 document.querySelector('#rack-angle-value').textContent=rackAngle+'°';
}

function rebuildRack(){
 rack?.dispose();rack=null;
 if(!panels.length||back||separate)return;
 // Hardware stays registered to the exact same frame geometry and local inclination.
 panels.forEach(o=>o.rotation.x=0);s.updateMatrixWorld(true);
 rack=createStandardPvRack({panels:panels.map(p=>p.getObjectByName('panel-body')),parent:s,baseType:({concrete:'concrete-piers',anchor:'anchor-plate',rivet:'riveted-bracket'})[rackBase],hostType:rackBase==='rivet'?'compatible-metal':rackBase==='anchor'?'concrete':'flat-roof',mountStyle:rackStyle==='flat'?'low-profile':rackStyle,frontClearance:isRaisedRack()?rackClearance:undefined,groundY:floorY,frameThickness:panelFrameThickness*ratios.pv,structureScale:ratios.mount});
 floor.material.color.setHex(rackBase==='rivet'?0x9eb8ca:0xe1eaf0);
 rack.root.visible=isMounted()&&!siteEditor?.enabled;
}const selectedParts=new Set(),selectedElements=new Set();
const weatherState={hour:12,kind:'sunny',relative:1,phase:0};
const skyGroup=new T.Group();skyGroup.name='teaching-sky';s.add(skyGroup);const sunMesh=new T.Mesh(new T.SphereGeometry(.28,24,16),new T.MeshBasicMaterial({color:0xffd278}));skyGroup.add(sunMesh);const sunLight=new T.DirectionalLight(0xfff2d8,0);sunLight.name='标准场景 · 太阳直射光';sunLight.castShadow=true;sunLight.shadow.mapSize.set(2048,2048);sunLight.shadow.radius=3;Object.assign(sunLight.shadow.camera,{left:-8,right:8,top:8,bottom:-8,near:.1,far:70});sunLight.shadow.normalBias=.012;sunLight.shadow.bias=-.00025;s.add(sunLight);
const clouds=[];for(let k=0;k<3;k++){const cloud=new T.Group();for(let j=0;j<5;j++){const puff=new T.Mesh(new T.SphereGeometry(.25+(j%2)*.12,12,8),new T.MeshStandardMaterial({color:0xe8f0f4,roughness:1}));puff.scale.set(1.3,.65,.8);puff.position.set(j*.29,Math.sin(j)*.08,0);cloud.add(puff)}cloud.position.set(-4+k*2,4.0+k*.2,-1.5);skyGroup.add(cloud);clouds.push(cloud)}
const rainPositions=new Float32Array(80*6);const rainGeometry=new T.BufferGeometry();rainGeometry.setAttribute('position',new T.BufferAttribute(rainPositions,3));const rain=new T.LineSegments(rainGeometry,new T.LineBasicMaterial({color:0x799bb3,transparent:true,opacity:.65}));skyGroup.add(rain);
function updateWeather(dt){if(document.querySelector('#day-auto').checked){weatherState.hour+=dt*.30;if(weatherState.hour>19)weatherState.hour=5;document.querySelector('#hour').value=weatherState.hour}const h=weatherState.hour,day=Math.max(0,Math.sin(Math.PI*(h-6)/12));const factor=weatherState.kind==='rain'?.28:weatherState.kind==='cloudy'?.55+.12*Math.sin(time*.65):1;weatherState.relative=(h>=6&&h<=18)?day*factor:0;weatherState.phase+=dt*.22*3*weatherState.relative;
// Equinox at 30° N, local solar time. In the default scene -Z is north, +X is east.
const hourAngle=(T.MathUtils.clamp(h,6,18)-12)*Math.PI/12,lat=Math.PI/6,heading=T.MathUtils.degToRad(siteEditor?.getNorthDegrees?.()??0);
const east=-Math.sin(hourAngle),north=-Math.sin(lat)*Math.cos(hourAngle),up=Math.cos(lat)*Math.cos(hourAngle);
sunLight.position.set(east*Math.cos(heading)+north*Math.sin(heading),up,east*Math.sin(heading)-north*Math.cos(heading)).multiplyScalar(18);
sunMesh.position.copy(sunLight.position).multiplyScalar(6.5/18);sunMesh.visible=h>6&&h<18&&siteEditor?.getCameraView?.()!=='top';
sunLight.intensity=2.7*weatherState.relative;skyGroup.visible=!detailView;
clouds.forEach((o,i)=>{o.visible=!siteEditor?.enabled&&weatherState.kind!=='sunny';o.position.x=-5+((time*.22+i*2.1)%8)});rain.visible=!siteEditor?.enabled&&weatherState.kind==='rain';for(let i=0;i<80;i++){const x=-4.7+(i*.618%1)*5.7,z=-1.4+(i*.313%1)*2.6,y=3.8-((time*1.8+i*.137)%3.1);rainPositions.set([x,y,z,x-.025,y-.14,z],i*6)}rainGeometry.attributes.position.needsUpdate=true;
const totalMinutes=Math.round(h*60),mins=totalMinutes%60;document.querySelector('#hour-value').textContent=Math.floor(totalMinutes/60)+':'+String(mins).padStart(2,'0');document.querySelector('#relative-output').textContent='相对功率 '+Math.round(weatherState.relative*100)+'%（示意）';window.weatherTeaching={...weatherState,realCalculation:false};}
document.querySelector('#hour').oninput=e=>{weatherState.hour=Number(e.target.value)};document.querySelector('#weather').onchange=e=>{weatherState.kind=e.target.value};
function world(o){return o.getWorldPosition(new T.Vector3())}
function resolvePort(id){if(id==='INV/DC+')return invP;if(id==='INV/DC−')return invN;if(id==='INV/AC')return invAC;if(id==='用户交流母线')return acEnd;const m=id.match(/^M([123])\/([+−])$/);if(m)return ports[Number(m[1])-1][m[2]==='+'?'p':'n'];throw Error('Unknown teaching port: '+id)}
const cableUnit=new T.CylinderGeometry(1,1,1,7),worldY=new T.Vector3(0,1,0);
function route(id,a,b,color){const geom=new T.BufferGeometry().setFromPoints(Array.from({length:6},()=>new T.Vector3()));const line=new T.Line(geom,new T.LineBasicMaterial({color}));line.name=id;s.add(line);const dot=new T.Mesh(new T.SphereGeometry(.035,10,8),new T.MeshBasicMaterial({color}));s.add(dot);const tube=new T.Group(),tubeMaterial=new T.MeshBasicMaterial({color});tube.name=id+' · 线径示意';for(let i=0;i<5;i++)tube.add(new T.Mesh(cableUnit,tubeMaterial));s.add(tube);routes.push({id,a,b,line,dot,color,tube,tubeMaterial});}
function selectPart(id,multi=false){if(!internalResource)return;if(!multi)selectedParts.clear();if(multi&&selectedParts.has(id))selectedParts.delete(id);else selectedParts.add(id);internalResource.setSelection(selectedParts);for(const row of document.querySelector('#parts').children){row.style.background=selectedParts.has(row.dataset?.part)?'#d8edf7':'white'}}
function clearSelection(){selectedParts.clear();internalResource?.setSelection(selectedParts);for(const row of document.querySelector('#parts').children)row.style.background='white'}
function setMode(){mode=detailView?document.querySelector('#mode').value:'exterior';fallbackFins.visible=!detailedExterior&&mode!=='cutaway';for(const o of shells){o.visible=mode!=='cutaway'||o.name==='rear housing';o.material.transparent=mode==='transparent';o.material.opacity=mode==='transparent'?.17:1;o.material.depthWrite=mode!=='transparent';o.castShadow=mode!=='transparent'}if(detailedExterior){detailedExterior.visible=mode!=='cutaway';detailedExterior.traverse(o=>{if(!o.isMesh)return;o.castShadow=mode==='exterior';o.receiveShadow=mode==='exterior';for(const m of (Array.isArray(o.material)?o.material:[o.material])){m.transparent=mode==='transparent';m.opacity=mode==='transparent'?.12:1;m.depthWrite=mode!=='transparent'}});if(mode!=='cutaway')shells.forEach(o=>o.visible=false)}display.visible=mode==='exterior'&&!detailedExterior;if(inside)inside.visible=detailView&&mode!=='exterior';}
let panelMaterial=null;let panelBaseWidth=1.134,panelBaseLength=1.762,panelWidth=1.134,panelLength=1.762,glassType='single';
const demoProducts={'demo-a':{width:1.134,length:1.762,glass:'single'},'demo-b':{width:1.134,length:2.278,glass:'double'},'demo-c':{width:1.038,length:1.754,glass:'single'}};
function rebuildPanels(){
 panels.forEach((group,i)=>{
  const old=group.getObjectByName('panel-body');if(old){group.remove(old);old.traverse(o=>{if(o.geometry)o.geometry.dispose();for(const m of(Array.isArray(o.material)?o.material:[o.material]))if(m?.userData?.sceneClone)m.dispose()})}
  labels.filter(l=>l.panel===i).forEach(l=>{l.el.remove?.();l.leader.remove?.()});for(let j=labels.length-1;j>=0;j--)if(labels[j].panel===i)labels.splice(j,1);
  const body=new T.Group();body.name='panel-body';body.rotation.x=T.MathUtils.degToRad(panelPitch());group.add(body);
  const w=panelWidth,l=panelLength,t=panelFrameThickness*ratios.pv,f=.035*ratios.pv;
  box(body,'continuous laminate core',[0,0,0],[w-2*f,t-.004,l-2*f],mats.dark);
  for(const x of [-w/2+f/2,w/2-f/2])box(body,'aluminium edge',[x,0,0],[f,t,l],mats.metal);
  for(const z of [-l/2+f/2,l/2-f/2])box(body,'aluminium edge',[0,0,z],[w-2*f,t,f],mats.metal);
  const top=new T.Mesh(new T.PlaneGeometry(w-2*f,l-2*f),panelMaterial);top.name='continuous glass / texture only';top.rotation.x=-Math.PI/2;top.position.y=t/2;top.receiveShadow=true;body.add(top);
  const backmat=glassType==='single'?mats.white:panelMaterial;
  const rear=new T.Mesh(new T.PlaneGeometry(w-2*f,l-2*f),backmat);rear.name=glassType==='single'?'single glass backsheet':'double glass rear';rear.rotation.x=Math.PI/2;rear.position.y=-t/2;rear.receiveShadow=true;body.add(rear);
  box(body,'back junction box',[0,-.065,0],[.30,.09,.20],mats.dark);
  cyl(body,'positive socket',[.18,-.065,0],.025,.08,mats.red).rotation.set(0,0,Math.PI/2);cyl(body,'negative socket',[-.18,-.065,0],.025,.08,mats.black).rotation.set(0,0,Math.PI/2);
  const start=labels.length;const p=port(body,'M'+(i+1)+'/+',[.225,-.065,0],'red'),n=port(body,'M'+(i+1)+'/−',[-.225,-.065,0],'black');p.rotation.y=Math.PI/2;n.rotation.y=Math.PI/2;p.userData.sideEscape=[w/2+.16,-.065,0];n.userData.sideEscape=[-w/2-.16,-.065,0];ports[i]={p,n};
  const title=new T.Object3D();title.position.set(0,.14,l/2+.14);body.add(title);label(title,'组件 '+(i+1)+' · '+(glassType==='single'?'单玻':'双玻'));for(let j=start;j<labels.length;j++)labels[j].panel=i;
 });
 if(routes.length){const pairs=teachingData.connections.map(q=>[resolvePort(q.from),resolvePort(q.to)]);routes.forEach((q,i)=>{q.a=pairs[i][0];q.b=pairs[i][1]})}
 layoutPanels();rebuildRack();refreshDiagram();applySceneSelection();window.panelParameters={width:panelWidth,length:panelLength,thickness:panelFrameThickness*ratios.pv,glass:glassType,productLibrary:'local-demo-only'};frameRaisedRack();
}
function applyParameters(){const w=Number(document.querySelector('#width').value),l=Number(document.querySelector('#length').value);if(!Number.isFinite(w)||!Number.isFinite(l)||w<.7||w>1.6||l<1.1||l>2.8){document.querySelector('#param-status').textContent='示意支持宽0.7–1.6m、长1.1–2.8m；未应用';return}panelBaseWidth=w;panelBaseLength=l;panelWidth=w*ratios.pv;panelLength=l*ratios.pv;glassType=document.querySelector('#glass').value;rebuildPanels();document.querySelector('#param-status').textContent=`实际宽 ${panelWidth.toFixed(3)} m × 长 ${panelLength.toFixed(3)} m；未接真实产品库`;}
async function start(){const g=await new GLTFLoader().loadAsync('module.glb');g.scene.traverse(o=>{if(o.isMesh)for(const m of(Array.isArray(o.material)?o.material:[o.material]))if(m.map||m.userData?.colorTexture)panelMaterial=m});if(!panelMaterial)throw Error('连续组件纹理缺失');if(panelMaterial.map)panelMaterial.map.anisotropy=Math.min(8,r.capabilities.getMaxAnisotropy());for(let i=0;i<3;i++){const group=new T.Group();group.name='module-'+(i+1);group.position.set(-2.42+i*1.164,.65,0);s.add(group);panels.push(group)}rebuildPanels();
for(const q of teachingData.connections)route(q.from+' → '+q.to,resolvePort(q.from),resolvePort(q.to),q.color);
const ext=await new GLTFLoader().loadAsync('inverter.glb');detailedExterior=ext.scene;fallbackFins.visible=false;inverter.add(detailedExterior);detailedExterior.traverse(o=>{if(o.isMesh){o.material=Array.isArray(o.material)?o.material.map(m=>m.clone()):o.material.clone()}});stubSockets.forEach(o=>o.visible=false);scaleInverter();setMode();document.querySelector('#status').textContent='3组件串联 · 端点随模型变换 · 通用教学示意';const requestedLegacyAsset=typeof location!=='undefined'?new URLSearchParams(location.search).get('asset'):null;if(requestedLegacyAsset==='module')selectElement('pv');window.demoReady=true;updateInspector();applySceneSelection();window.demoAPI={panels,ports,inverter,routes,setMode,world,enterDetail,leaveDetail,getInternals:()=>inside,selectPart,clearSelection,weatherState,selectElement,clearElements,selectedElements,toggleSidebar,getSidebarCollapsed:()=>sidebarCollapsed,setView,getView:()=>currentView,refreshDiagram,getRack:()=>rack,getSceneDimensions:()=>({panel:[panelWidth,panelLength,panelFrameThickness*ratios.pv],inverter:deviceSize('inverter'),bus:deviceSize('bus'),ratios:{...ratios},gap:panelGap,rack:{style:rackStyle,frontClearance:rackClearance,angleDegrees:panelPitch()}}),sceneNavigation};}
const sceneReady=start().catch(e=>{document.querySelector('#status').textContent=e.message;window.demoError=e.message});
document.querySelector('#mode').onchange=setMode;
document.querySelector('#flip').onclick=e=>{back=!back;if(!back)rebuildRack();e.target.textContent=back?'组件翻回正面':'组件翻至背面'};
document.querySelector('#separate').onclick=e=>{separate=!separate;layoutPanels();rebuildRack();e.target.textContent=separate?'返回合装间距':'展开观察（脱架）'};
document.querySelector('#reset').onclick=()=>{if(detailView)focusInverter();else if(isRaisedRack())frameRaisedRack();else reset()};
for(const [id,k] of [['rack-style','style'],['rack-base','base']])document.querySelector('#'+id).onchange=e=>{
 const v=e.target.value;if(k==='style'&&['flat','tilt','raised-flat','raised-tilt'].includes(v))rackStyle=v;if(k==='base'&&['concrete','anchor','rivet'].includes(v))rackBase=v;
 if(panelMaterial)rebuildPanels();syncRackControls();
};
for(const [id,min,max]of [['rack-clearance',.8,4],['rack-angle',5,35]])document.querySelector('#'+id).oninput=e=>{const n=Number(e.target.value);if(!Number.isFinite(n)||n<min||n>max)return;if(id==='rack-clearance')rackClearance=n;else rackAngle=n;syncRackControls();if(isRaisedRack()&&panelMaterial)rebuildPanels()};
syncRackControls();
const limits={pv:[.65,1.35],mount:[.7,1.4],inverter:[.5,2],bus:[.5,2],dc:[.5,2.5],ac:[.5,2.5]};
function showRatio(id,key){const e=document.querySelector('#'+id),out=document.querySelector('#'+id+'-value');if(e)e.value=ratios[key];if(out)out.textContent=ratios[key].toFixed(2)+'×'}
function applyRatio(id,key,raw){const v=Number(raw),lim=limits[key];if(!lim||!Number.isFinite(v)||v<lim[0]||v>lim[1])return;ratios[key]=v;showRatio(id,key);
 if(key==='pv'){panelWidth=panelBaseWidth*v;panelLength=panelBaseLength*v;if(panelMaterial)rebuildPanels();document.querySelector('#param-status').textContent=`实际宽 ${panelWidth.toFixed(3)} m × 长 ${panelLength.toFixed(3)} m；未接真实产品库`;}
 if(key==='mount'&&panelMaterial){rebuildRack();applySceneSelection()}
 if(key==='inverter')scaleInverter();if(key==='bus')acbox.scale.setScalar(v);
}
for(const [id,key]of [['pv-scale','pv'],['rack-scale','mount'],['inverter-scale','inverter'],['bus-scale','bus'],['cable-scale',null]]){const el=document.querySelector('#'+id);if(el)el.oninput=e=>{const k=key||(selectedElements.has('ac')?'ac':'dc');applyRatio(id,k,e.target.value)}}

window.addEventListener('resize',()=>{r.setSize(viewWidth(),innerHeight);c.aspect=viewWidth()/innerHeight;c.updateProjectionMatrix()});
const clock=new T.Clock();let time=0;const p=new T.Vector3();
r.setAnimationLoop(()=>{const dt=Math.min(.05,clock.getDelta());time+=dt;updateWeather(dt);controls.update();panels.forEach((o,i)=>{o.rotation.x=T.MathUtils.damp(o.rotation.x,back?Math.PI:0,6,dt)});inverter.rotation.y=detailView?0:(separate?-.18:0);if(rack)rack.root.visible=isMounted()&&!siteEditor?.enabled;if(panels.length&&!detailView&&!siteEditor?.enabled){inverter.position.x=Math.max(1.55,panels[2].position.x+panelWidth/2+.55+.5*deviceSize('inverter')[0]);acbox.position.x=inverter.position.x+.95+.5*deviceSize('bus')[0];floor.scale.x=Math.max(1,(acbox.position.x+.45)/3.35)};s.updateMatrixWorld(true);let error=0;for(const [idx,q]of routes.entries()){const a=world(q.a),b=world(q.b);const z=idx===0||idx===1?1.15:panelLength/2+.20+idx*.12;const escape=o=>o.userData.sideEscape?o.parent.localToWorld(new T.Vector3(...o.userData.sideEscape)):world(o).add(new T.Vector3(0,-.11,.07));const ea=escape(q.a),eb=escape(q.b);let points;if(idx<2){const off=new T.Vector3(0,0,1).transformDirection(q.a.parent.matrixWorld).multiplyScalar(.12);const x1=q.a.parent.localToWorld(new T.Vector3(panelWidth/2+Math.min(.02,panelGap/3),-.065,0)),x2=q.b.parent.localToWorld(new T.Vector3(-panelWidth/2-Math.min(.02,panelGap/3),-.065,0));points=[a,x1,x1.clone().add(off),x2.clone().add(off),x2,b]}else points=[a,ea,new T.Vector3(ea.x,.10,z),new T.Vector3(eb.x,.10,z),eb,b];q.line.geometry.setFromPoints(points);q.line.geometry.computeBoundingSphere();q.line.visible=!detailView&&!siteEditor?.enabled&&document.querySelector('#wires').checked;q.tube.visible=q.line.visible&&!q.muted;const wireR=.0045*ratios[idx===4?'ac':'dc'];q.tube.children.forEach((seg,j)=>{const v=points[j+1].clone().sub(points[j]),len=v.length();seg.visible=len>1e-6;if(seg.visible){seg.position.copy(points[j]).lerp(points[j+1],.5);seg.quaternion.setFromUnitVectors(worldY,v.divideScalar(len));seg.scale.set(wireR,len,wireR)}});q.dot.visible=idx!==3&&q.line.visible&&!q.muted&&weatherState.relative>.005&&document.querySelector('#flow').checked;const lengths=points.slice(1).map((v,i)=>v.distanceTo(points[i]));let dist=((weatherState.phase+idx*.14)%1)*lengths.reduce((a,b)=>a+b,0),i=0;while(i<points.length-2&&dist>lengths[i]){dist-=lengths[i];i++}q.dot.position.copy(points[i]).lerp(points[i+1],dist/Math.max(.0001,lengths[i]));const arr=q.line.geometry.attributes.position;error=Math.max(error,a.distanceTo(new T.Vector3().fromBufferAttribute(arr,0)),b.distanceTo(new T.Vector3().fromBufferAttribute(arr,arr.count-1)));}
for(const f of internalFlows){f.dot.visible=document.querySelector('#flow').checked;f.dot.position.copy(f.a).lerp(f.b,(time*.35)%1)}
const labelRanks=new Map();for(const side of [0,1]){const ls=labels.filter(l=>l.internal&&(Number(l.text.split(' ')[0])<=3?0:1)===side).map(l=>({l,y:world(l.obj).project(c).y})).sort((a,b)=>b.y-a.y);ls.forEach((e,i)=>labelRanks.set(e.l,i))}
for(const [li,l]of labels.entries()){
 const visible=!siteEditor?.enabled&&currentView==='3d'&&(!l.internal||detailView&&mode!=='exterior')&&(!detailView||l.internal||l.obj===displayLabel);
 p.copy(world(l.obj)).project(c);const ax=(p.x*.5+.5)*viewWidth(),ay=(-p.y*.5+.5)*innerHeight;
 l.el.style.display=visible&&p.z<1&&document.querySelector('#labels').checked?'block':'none';l.leader.style.display=visible&&p.z<1&&document.querySelector('#leaders').checked?'block':'none';
 let lx=ax+8,ly=ay+5,tw=Math.max(24,Math.min(215,14+Array.from(l.text).reduce((n,ch)=>n+(ch.charCodeAt(0)>255?12:7),0)));
 if(l.internal){const n=Number(l.text.split(' ')[0])-1;tw=innerWidth<=850?150:205;const left=n<3;lx=left?12:viewWidth()-tw-12;ly=Math.max(110,innerHeight*.22)+(labelRanks.get(l)||0)*Math.min(100,innerHeight*.15);}
 else if(l.obj===invP){lx=ax-145;ly=ay+35;tw=85}else if(l.obj===invN){lx=ax-40;ly=ay+65;tw=85}else if(l.obj===invAC){lx=ax+40;ly=ay+35;tw=65}
 else if(l.obj===displayLabel){lx=ax-80;ly=ay-45;tw=150}
 lx=Math.max(8,Math.min(viewWidth()-tw-8,lx));ly=Math.max(70,Math.min(innerHeight-105,ly));
 l.el.style.left=lx+'px';l.el.style.top=ly+'px';const tx=lx+tw/2,ty=ly+15,dx=tx-ax,dy=ty-ay;l.leader.style.left=ax+'px';l.leader.style.top=ay+'px';l.leader.style.width=Math.hypot(dx,dy)+'px';l.leader.style.transform='rotate('+Math.atan2(dy,dx)+'rad)';
 const cat=elementCategory(l.obj),id=l.internal?l.text.split(' ')[0]:null;const faded=l.internal?(selectedParts.size&&!selectedParts.has(id)):(!detailView&&selectedElements.size&&cat&&!selectedElements.has(cat));l.el.style.opacity=faded?(l.internal?'.35':'.16'):'1';l.leader.style.opacity=faded?(l.internal?'.2':'.12'):'.65';
 }if(routes.length){window.anchorError=error;document.querySelector('#check').textContent='端点坐标偏差 '+error.toExponential(1)+' m（教学模型）'}siteEditor?.update();r.render(s,c)});

document.querySelector('#export').onclick=async()=>{const button=document.querySelector('#export');button.disabled=true;try{const exporter=new GLTFExporter();const data=await exporter.parseAsync(s,{binary:true,onlyVisible:true});const url=URL.createObjectURL(new Blob([data],{type:'model/gltf-binary'}));const a=document.createElement('a');a.href=url;a.download='pv-principle-concept.glb';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}catch(e){document.querySelector('#check').textContent='导出失败：'+e.message}finally{button.disabled=false}};

document.querySelector('#apply').onclick=applyParameters;document.querySelector('#glass').onchange=applyParameters;document.querySelector('#product').onchange=e=>{const p=demoProducts[e.target.value];document.querySelector('#width').value=p.width;document.querySelector('#length').value=p.length;document.querySelector('#glass').value=p.glass;applyParameters()};

async function enterDetail(){if(siteEditor?.enabled)return;if(!window.demoReady){document.querySelector('#detail-status').textContent='请等待外观模型加载完成';return}if(detailView)return;detailReturn={camera:c,position:c.position.clone(),up:c.up.clone(),target:controls.target.clone(),view:currentView};if(currentView!=='3d')setView('3d');restoreElementOpacity();detailView=true;updateInspector();const generation=++lazyGeneration;window.lazyStats.importCalls++;
 document.querySelector('#detail-status').textContent='正在按需请求内部资源…';document.querySelector('#mode').disabled=false;
 panels.forEach(o=>o.visible=false);if(rack)rack.root.visible=false;acbox.visible=false;inverter.rotation.y=0;
 focusInverter();
 try{const module=await import('./lazy/inverter-internals.js');if(!detailView||generation!==lazyGeneration)return;
 internalResource=module.createInternals(T);inside=internalResource.root;inverter.add(inside);window.lazyStats.builds++;window.lazyStats.internalMeshCount=internalResource.meshCount;
 const list=document.querySelector('#parts');list.replaceChildren();for(const part of internalResource.labels){label(part.anchor,part.number+' · '+part.name,true);const row=document.createElement('button');row.dataset.part=part.number;row.textContent=part.number+' · '+part.name;row.onclick=e=>selectPart(part.number,document.querySelector('#multi-select').checked||e.ctrlKey||e.metaKey);list.append(row);const tag=labels[labels.length-1].el;tag.style.pointerEvents='auto';tag.onclick=e=>selectPart(part.number,document.querySelector('#multi-select').checked||e.ctrlKey||e.metaKey)}
 document.querySelector('#mode').value='cutaway';setMode();document.querySelector('#detail-status').textContent='内部已加载：'+internalResource.meshCount+'个元件网格（通用示意）';
 }catch(e){leaveDetail();document.querySelector('#detail-status').textContent='内部加载失败：'+e.message}
}
function leaveDetail(){if(!detailView)return;const ret=detailReturn;detailReturn=null;selectedParts.clear();detailView=false;++lazyGeneration;if(internalResource){internalResource.dispose();window.lazyStats.disposals++;internalResource=null;inside=null;window.lazyStats.internalMeshCount=0}
 for(let i=labels.length-1;i>=0;i--)if(labels[i].internal){labels[i].el.remove();labels[i].leader.remove();labels.splice(i,1)}document.querySelector('#parts').replaceChildren();panels.forEach(o=>o.visible=true);acbox.visible=true;document.querySelector('#mode').value='exterior';document.querySelector('#mode').disabled=true;setMode();if(ret){c=ret.camera;controls.object=c;c.position.copy(ret.position);c.up.copy(ret.up);controls.target.copy(ret.target);controls.update();if(ret.view!==currentView)setView(ret.view)}else reset();document.querySelector('#detail-status').textContent='组合仅外观：内部几何已释放；脚本由浏览器缓存';updateInspector();applySceneSelection();}
document.querySelector('#enter-detail').onclick=enterDetail;document.querySelector('#leave-detail').onclick=leaveDetail;

document.querySelector('#gap').oninput=e=>{const n=Number(e.target.value);if(!Number.isFinite(n))return;panelGap=Math.max(.02,Math.min(.06,n));document.querySelector('#gap-value').textContent=(panelGap*100).toFixed(1).replace(/\.0$/,'')+' cm';layoutPanels();if(panelMaterial){rebuildRack();applySceneSelection()}};document.querySelector('#clear-selection').onclick=clearSelection;
const gesture=canvasSelectionGesture();
const sceneCanvasActive=()=>currentView==='3d'&&!siteEditor?.enabled;
r.domElement.addEventListener?.('contextmenu',e=>{if(sceneCanvasActive())e.preventDefault()});
r.domElement.addEventListener?.('pointerdown',e=>{if(sceneCanvasActive())gesture.down(e);else gesture.cancel()});
r.domElement.addEventListener?.('pointermove',e=>gesture.move(e));
r.domElement.addEventListener?.('pointercancel',e=>gesture.cancel(e));
r.domElement.addEventListener?.('lostpointercapture',e=>gesture.cancel(e));
r.domElement.addEventListener?.('pointerup',e=>{
 const event=gesture.up(e);if(!event||!sceneCanvasActive())return;
 if(event==='clear'){if(detailView)clearSelection();else clearElements();return}
 const rect=r.domElement.getBoundingClientRect(),mouse=new T.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),ray=new T.Raycaster();ray.params.Line.threshold=.025;ray.setFromCamera(mouse,c);
 if(detailView){if(!inside||mode==='exterior')return;const hit=ray.intersectObject(inside,true).find(h=>h.object.userData.partId&&h.object.userData.partId!=='0'&&visibleWithin(h.object,inside));if(hit)selectPart(hit.object.userData.partId,document.querySelector('#multi-select').checked||e.ctrlKey||e.metaKey);return}
 const hit=ray.intersectObjects([...panels,inverter,acbox,...rack?[rack.root]:[],...routes.flatMap(q=>[q.line,q.tube])],true).find(h=>elementCategory(h.object)&&visibleWithin(h.object,s));
 if(hit)selectElement(elementCategory(hit.object),document.querySelector('#scene-multi').checked||e.ctrlKey||e.metaKey);
});

const elementNames={pv:'光伏组件',mount:'支架与基础',dc:'直流线缆',ac:'交流线缆',inverter:'组串逆变器',bus:'用户交流母线'};
function elementCategory(o){for(let p=o;p;p=p.parent){if(panels.includes(p))return 'pv';if(p===inverter)return 'inverter';if(p===acbox)return 'bus';if(p===rack?.root)return 'mount';for(const [i,q]of routes.entries())if(p===q.line||p===q.tube)return i===4?'ac':'dc'}return null}
const fadedOpacity=.08,ghostState=new WeakMap();
const ghostMaterial=new T.MeshBasicMaterial({name:'未选元素 · 淡化轮廓',color:0x718c9e,transparent:true,opacity:fadedOpacity,depthWrite:false,forceSinglePass:true});
function setRootAlpha(root,alpha){
 root.traverse(o=>{
  if(!o.isMesh)return;
  const saved=ghostState.get(o);
  if(alpha===1){if(saved){o.material=saved.material;o.castShadow=saved.castShadow;o.receiveShadow=saved.receiveShadow;ghostState.delete(o)}return}
  if(saved)return;
  ghostState.set(o,{material:o.material,castShadow:o.castShadow,receiveShadow:o.receiveShadow});
  o.material=Array.isArray(o.material)?o.material.map(()=>ghostMaterial):ghostMaterial;
  o.castShadow=false;o.receiveShadow=false;
 });
}
function wireAlpha(route,alpha){
 const solid=alpha===1;
 // Preserve one faint centreline only. Duplicate tube and dot would stack opacity.
 route.muted=!solid;
 for(const m of [route.line.material,route.tubeMaterial,route.dot.material]){
  if(m.transparent===solid){m.transparent=!solid;m.needsUpdate=true}
  m.depthWrite=solid;m.opacity=alpha;
 }
}
function restoreElementOpacity(){if(rack)setRootAlpha(rack.root,1);panels.forEach(o=>setRootAlpha(o,1));setRootAlpha(inverter,1);setRootAlpha(acbox,1);routes.forEach(q=>wireAlpha(q,1))}
function applySceneSelection(){if(detailView)return;const opacity=id=>!selectedElements.size||selectedElements.has(id)?1:fadedOpacity;if(rack)setRootAlpha(rack.root,opacity('mount'));panels.forEach(o=>setRootAlpha(o,opacity('pv')));setRootAlpha(inverter,opacity('inverter'));setRootAlpha(acbox,opacity('bus'));routes.forEach((q,i)=>wireAlpha(q,opacity(i===4?'ac':'dc')))}
function updateInspector(){
 const single=selectedElements.size===1?[...selectedElements][0]:null;
 for(const [id,show]of [['scene-selection',!detailView||currentView!=='3d'],['pv-controls',!detailView&&single==='pv'],['rack-controls',!detailView&&single==='mount'],['inverter-controls',!detailView&&single==='inverter'],['internal-controls',detailView&&currentView==='3d'],['cable-controls',!detailView&&(single==='dc'||single==='ac')],['bus-controls',!detailView&&single==='bus'],['scene-controls',!detailView&&!selectedElements.size]])document.querySelector('#'+id).hidden=!show;
 document.querySelector('#selection-title').textContent=detailView?'逆变器内部 · 元件选择':!selectedElements.size?'通用场景参数':selectedElements.size>1?'已选 '+selectedElements.size+' 类元素':elementNames[single];
 document.querySelector('#selection-description').textContent=detailView?'画面标注直接显示编号与名称；可单选或多选。':selectedElements.size>1?'多选仅突出对照。单选某一元素，才显示它的操作参数。':single==='pv'?'3块组件作为同一教学组同步应用参数，未接真实产品库。':single?'只显示该元素适用操作；其余设备已淡化。':'未选择元素，可调整通用时间、天气和显示。';
 if(single==='ac'||single==='dc')showRatio('cable-scale',single);
 document.querySelector('#cable-description').textContent=single==='ac'?'蓝色为交流输出回路，光点表示净能量去向，不代表电子单向运动。':'红/深灰为组串正负端，紫色为正接负串联跨接；小几字弯仅为教学形态。';
 refreshDiagram();
 for(const id of Object.keys(elementNames)){const b=document.querySelector('#choose-'+id);b.style.background=selectedElements.has(id)?'#d8edf7':'white';b.setAttribute?.('aria-pressed',String(selectedElements.has(id)))}
}
function selectElement(id,multi=false){if(detailView)leaveDetail();if(!multi){const same=selectedElements.size===1&&selectedElements.has(id);selectedElements.clear();if(!same)selectedElements.add(id)}else if(selectedElements.has(id))selectedElements.delete(id);else selectedElements.add(id);applySceneSelection();updateInspector()}
function clearElements(){if(detailView)leaveDetail();selectedElements.clear();applySceneSelection();updateInspector()}
for(const id of Object.keys(elementNames))document.querySelector('#choose-'+id).onclick=e=>selectElement(id,document.querySelector('#scene-multi').checked||e.ctrlKey||e.metaKey);
document.querySelector('#clear-elements').onclick=clearElements;
document.querySelector('#focus-cable').onclick=()=>{c.position.set(3,5,8);controls.target.set(-.4,.7,1);controls.update()};document.querySelector('#focus-bus').onclick=()=>{c.position.set(acbox.position.x+1.5,1.8,3);controls.target.copy(acbox.position).add(new T.Vector3(0,.3,0));controls.update()};

updateInspector();

function diagramSelection(){const single=selectedElements.size===1?[...selectedElements][0]:null;return detailView?'inverter':single&&single!=='mount'?single:'combination'}
let standardDiagramViewport=null;
function refreshDiagram(){sceneNavigation?.sync();if(currentView==='3d')return;standardDiagramViewport??=createDiagramViewport(document.querySelector('#diagram-view'),{document,window});standardDiagramViewport.setContent(renderDiagram({view:currentView,selection:diagramSelection(),parameters:{width:panelWidth,length:panelLength,glass:glassType},showNames:document.querySelector('#labels').checked,showLeaders:document.querySelector('#leaders').checked}),{key:currentView+':'+diagramSelection()});}
function setView(view){if(!['3d','topology','wiring'].includes(view))throw Error('Unknown view');if(siteEditor?.enabled&&view!=='3d')return;currentView=view;document.querySelector('#diagram-view').hidden=view==='3d';r.domElement.style&&(r.domElement.style.visibility=view==='3d'?'visible':'hidden');for(const id of ['3d','topology','wiring'])document.querySelector('#view-'+id).className=view===id?'active':'';document.querySelector('#export').disabled=view!=='3d';updateInspector();refreshDiagram();}
for(const view of ['3d','topology','wiring'])document.querySelector('#view-'+view).onclick=()=>setView(view);
for(const id of ['labels','leaders'])document.querySelector('#'+id).onchange=refreshDiagram;

function toggleSidebar(){sidebarCollapsed=!sidebarCollapsed;document.body.classList.toggle('sidebar-collapsed',sidebarCollapsed);const b=document.querySelector('#toggle-sidebar');b.textContent=sidebarCollapsed?'‹ 展开侧栏':'收起侧栏 ›';b.setAttribute?.('aria-expanded',String(!sidebarCollapsed));r.setSize(viewWidth(),innerHeight);c.aspect=viewWidth()/innerHeight;c.updateProjectionMatrix();refreshDiagram();}
document.querySelector('#toggle-sidebar').onclick=toggleSidebar;

const sceneContext=resolveSceneContext(typeof location==='undefined'?'':location.search);
if(sceneContext.sceneId==='household')document.body.classList.toggle('origin-only',true);
function standardPlanSeed(){
 if(!window.demoReady)return null;
 const model=(id,asset,position,size,rotation=0,pitch=0)=>({id,asset,position,size,rotation,pitch,anchor:'center'});
 const models=panels.map((group,i)=>model('标准组件'+(i+1),'pv',group.position.toArray(),[panelWidth,panelFrameThickness*ratios.pv,panelLength],0,panelPitch()));
 const invCentre=inverter.localToWorld(inverterFit.box.getCenter(new T.Vector3()));
 const busBody=acbox.getObjectByName('AC teaching endpoint'),busCentre=busBody.getWorldPosition(new T.Vector3());
 models.push(model('标准组串逆变器','inverter',invCentre.toArray(),deviceSize('inverter'),T.MathUtils.radToDeg(inverter.rotation.y)),model('标准交流侧','distribution',busCentre.toArray(),deviceSize('bus')));
 return {version:1,refs:{},lines:[],regions:[],models};
}
siteEditor=installSiteEditor({sceneContext,seedProvider:async()=>{await sceneReady;return standardPlanSeed()},T,scene:s,renderer:r,controls,getCamera:()=>c,setCamera:cam=>{c=cam;controls.object=cam},getView:()=>currentView,setView,reset:()=>{reset();if(isRaisedRack())frameRaisedRack()},leaveDetail,getDemo:()=>[floor,inverter,acbox,...panels,...routes.flatMap(q=>[q.line,q.dot,q.tube]),...rack?[rack.root]:[]],getPanelMaterial:()=>panelMaterial});
sceneNavigation=installSceneNavigation({siteEditor,getView:()=>currentView,setView,context:sceneContext,document,window,enterDetail,leaveDetail,isDeviceDetail:()=>detailView});

// The existing four camera actions keep their orientation; raised geometry only refits their view volume.
for(const button of document.querySelectorAll('[data-cam]')){const action=button.onclick;button.onclick=e=>{action?.(e);if(isRaisedRack())frameRaisedRack()}}
