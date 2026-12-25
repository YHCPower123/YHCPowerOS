import {createSceneRenderer} from './scene-quality.js';
import * as T from './vendor/three.module.js';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {buildStorageIndustry,detailFor,renderIndustryDiagram} from './storage-industry-model.js';
import {createDiagramViewport} from './diagram-viewport.js';

const $=id=>document.getElementById(id),host=$('canvas'),scene=new T.Scene();scene.background=new T.Color('#eaf0f3');
const camera=new T.PerspectiveCamera(42,1,.1,500);let renderer,renderError='';try{renderer=createSceneRenderer(T,{antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.outputColorSpace=T.SRGBColorSpace;host.prepend(renderer.domElement)}catch(e){renderError=e.message;renderer=null;}
const controls=renderer?new OrbitControls(camera,renderer.domElement):{target:new T.Vector3(),update(){}};controls.enableDamping=true;scene.add(new T.HemisphereLight(0xffffff,0x667b85,2));const sun=new T.DirectionalLight(0xffffff,2.5);sun.position.set(10,30,20);scene.add(sun);
const loader=new GLTFLoader(),cache=new Map(),viewport=createDiagramViewport($('diagram'));let root,flow,mode=renderer?'3d':'topology',selected='materials',generation=0;
const ground=new T.Mesh(new T.PlaneGeometry(50,36),new T.MeshStandardMaterial({color:'#d5e0e5',roughness:1}));ground.rotation.x=-Math.PI/2;ground.position.set(18,-.06,3);scene.add(ground);
function frame(){controls.target.set(18,0,3);camera.position.set(21,34,40);controls.update()}
function resize(){if(!renderer)return;const r=host.getBoundingClientRect();if(!r.width||!r.height)return;renderer.setSize(r.width,r.height);camera.aspect=r.width/r.height;camera.updateProjectionMatrix()}new ResizeObserver(resize).observe(host);
function choose(id){const d=detailFor(id,$('scope').value);if(!d)return;selected=id;$('title').textContent=d.title;$('note').textContent=d.note+' '+flow.note;$('detail').hidden=!d.href;if(d.href)$('detail').href=d.href;for(const b of $('stages').children)b.classList.toggle('active',b.dataset.stage===id);$('label').textContent=d.title+' · 点击右侧链接进入单体组成';}
function label(text){const c=document.createElement('canvas');c.width=640;c.height=100;const x=c.getContext('2d');x.fillStyle='#ffffff';x.fillRect(0,0,640,100);x.fillStyle='#284651';x.font='30px sans-serif';x.textAlign='center';x.fillText(text,320,60);const m=new T.SpriteMaterial({map:new T.CanvasTexture(c),depthTest:false});const s=new T.Sprite(m);s.scale.set(5.5,.86,1);return s;}
function representative(shape){
 const g=new T.Group(),mat=new T.MeshStandardMaterial({color:0xa8b7c0,roughness:.8}),blue=new T.MeshStandardMaterial({color:0x588ca7,roughness:.7});
 const box=(w,h,d,x,y,z,m=mat)=>{const o=new T.Mesh(new T.BoxGeometry(w,h,d),m);o.position.set(x,y,z);o.userData.ownedGeometry=true;g.add(o);return o};
 const cylinder=(r,h,x,y,z,m=mat)=>{const o=new T.Mesh(new T.CylinderGeometry(r,r,h,20),m);o.position.set(x,y,z);o.userData.ownedGeometry=true;g.add(o);return o};
 if(shape==='powder'){for(let i=0;i<3;i++){cylinder(.45,.8,i-1,.4,0);const lid=cylinder(.42,.08,i-1,.85,0,blue);} }
 else if(shape==='mixer'||shape==='tank'){cylinder(.9,1.7,0,1,0);cylinder(.25,.55,0,2.1,0,blue);box(.12,1.8,.12,-1.1,.9,0);box(.12,1.8,.12,1.1,.9,0);}
 else if(shape==='roller'){box(3.6,.45,1.4,0,.4,0);for(let i=0;i<3;i++){const o=cylinder(.35,1.5,i*1.1-1.1,1,0,blue);o.rotation.x=Math.PI/2;}box(3.4,.04,1.2,0,1.35,0);}
 else if(shape==='foil'){for(let i=0;i<3;i++){const o=box(2.2,.04,1.4,0,.2+i*.15,0,i===1?blue:mat);}}
 else if(shape==='stack'){box(2.8,.3,1.8,0,.2,0);for(let i=0;i<6;i++)box(1.4,.09,.9,0,.5+i*.14,0,i%2?blue:mat);box(.12,1.8,.12,-1.1,1,0);box(.12,1.8,.12,1.1,1,0);box(2.3,.2,.3,0,1.9,0);}
 else if(shape==='filling'){box(2.7,.4,1.5,0,.3,0);for(let i=0;i<3;i++){box(.4,.7,.45,i*.7-.7,.85,0);cylinder(.04,.5,i*.7-.7,1.5,0);}box(2,.15,.3,0,1.8,0,blue);}
 else if(shape==='formation'){box(2.3,2.3,1.2,0,1.2,0);for(let r=0;r<4;r++)for(let c=0;c<3;c++)box(.55,.35,.08,c*.65-.65,.45+r*.5,.65,blue);}
 else if(shape==='recycling'){for(let i=0;i<3;i++){box(.8,1.1,1,i-1,.6,0);box(.85,.08,1.05,i-1,1.2,0,blue);}}
 else{box(2.5,.2,1.6,0,.1,0);for(let i=0;i<3;i++)box(.7,1,.9,i*.8-.8,.7,0);}
 g.userData.representative=true;return g;
}
function disposeGroup(g){g.traverse(o=>{if(o.userData.ownedGeometry)o.geometry?.dispose();if(o.userData.ownedMaterial)o.material?.dispose();if(o.isSprite){o.material.map?.dispose();o.material.dispose()}})}
async function build(){const ticket=++generation;flow=buildStorageIndustry($('scope').value);const next=new T.Group();$('status').textContent='加载 LFP 产业链代表性设备和材料';$('stages').replaceChildren(...flow.nodes.map(n=>{const b=document.createElement('button');b.dataset.stage=n.id;b.textContent=n.title;b.onclick=()=>choose(n.id);return b}));let failed=[];if(!renderer){choose(selected);$('status').textContent='三维不可用：'+renderError+'；仍可查看拓扑、成品接线和单体说明。';updateView();return;}
await Promise.all(flow.nodes.map(async n=>{const g=new T.Group();g.position.set(n.x,0,n.z);g.userData.stage=n.id;try{let object;if(n.asset){if(!cache.has(n.asset))cache.set(n.asset,loader.loadAsync(n.asset).then(v=>v.scene));object=(await cache.get(n.asset)).clone(true);const box=new T.Box3().setFromObject(object),size=box.getSize(new T.Vector3()),center=box.getCenter(new T.Vector3()),scale=3.1/Math.max(size.x,size.y,size.z);object.scale.multiplyScalar(scale);object.position.set(-center.x*scale,-box.min.y*scale,-center.z*scale)}else object=representative(n.shape);g.add(object);}catch(e){failed.push(n.title)}const tag=label(n.title);tag.position.set(0,3.8,0);g.add(tag);next.add(g)}));
for(const e of flow.edges){const a=flow.nodes.find(n=>n.id===e.from),b=flow.nodes.find(n=>n.id===e.to),start=new T.Vector3(a.x,.15,a.z),end=new T.Vector3(b.x,.15,b.z),dir=end.clone().sub(start);const arrow=new T.ArrowHelper(dir.clone().normalize(),start,dir.length(),({process:0x9d7b44,material:0x327f9e,power:0xad5941,control:0x7964a4})[e.type],.55,.28);next.add(arrow)}
if(ticket!==generation){disposeGroup(next);return}if(root){scene.remove(root);disposeGroup(root)}root=next;scene.add(root);choose(flow.nodes.some(n=>n.id===selected)?selected:flow.nodes[0].id);$('status').textContent=failed.length?'部分模型加载失败：'+failed.join('、'):'产业链已加载 · 物料 / 工序 / 控制分色，代表性制造流程；非真实厂线';updateView();}
function updateView(){if(!flow)flow=buildStorageIndustry($('scope').value);if(!renderer&&mode==='3d')mode='topology';if(mode!=='wiring')choose(flow.nodes.some(n=>n.id===selected)?selected:flow.nodes[0].id);host.hidden=mode!=='3d';$('diagram').hidden=mode==='3d';if(mode==='topology')viewport.setContent(renderIndustryDiagram(flow,'topology'),{key:'chain-'+flow.scope});if(mode==='wiring'){viewport.setContent(renderIndustryDiagram(flow,'wiring'),{key:'finished-electrical'});$('title').textContent=flow.title+' · 功率示意';$('note').textContent=flow.note;$('detail').hidden=true}resize()}
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>{mode=b.dataset.view;updateView()};$('scope').onchange=build;$('fit').onclick=()=>mode==='3d'?frame():viewport.fit();
$('diagram').addEventListener('click',e=>{const n=e.target.closest('[data-stage]');if(n)choose(n.dataset.stage)});$('diagram').addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)){const n=e.target.closest('[data-stage]');if(n){e.preventDefault();choose(n.dataset.stage)}}});
const ray=new T.Raycaster();let down;if(renderer){renderer.domElement.addEventListener('pointerdown',e=>down=[e.clientX,e.clientY]);renderer.domElement.addEventListener('click',e=>{if(!root||!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)return;const r=renderer.domElement.getBoundingClientRect();ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera);for(const hit of ray.intersectObject(root,true)){let o=hit.object;while(o&&!o.userData.stage)o=o.parent;if(o){choose(o.userData.stage);break}}});
}
frame();resize();build();function loop(){requestAnimationFrame(loop);if(renderer&&mode==='3d'){controls.update();renderer.render(scene,camera)}}loop();
