/** Connection rules in this batch cover same-polarity device feeder endpoints.
 * Do NOT reuse for PV module positive-to-negative series-string topology; that requires a separate connection-role rule. */
import * as THREE from './vendor/three.module.js';
export const normalizePortNodeName=s=>String(s).replace(/[^a-z0-9]/gi,'').toLowerCase();
export function findPortNode(root,port){
 if(!root||!port?.node)throw Error('缺少模型或端口节点定义');
 const wanted=normalizePortNodeName(port.node),matches=[];root.traverse(n=>{if(normalizePortNodeName(n.name)===wanted)matches.push(n)});
 if(matches.length!==1)throw Error('端口节点缺失或不唯一：'+port.node);
 return matches[0];
}
function bindingPoint(node,port){
 const b=port.geometryBinding;
 if(b?.kind==='anchor')return new THREE.Vector3();
 if(!node.isMesh||!node.geometry?.attributes.position)throw Error('端口不是可标定网格：'+port.node);
 node.geometry.computeBoundingBox();const box=node.geometry.boundingBox,p=box.getCenter(new THREE.Vector3());
 if(b?.kind==='mesh-center')return p;
 if(b?.kind!=='mesh-surface'||!['x','y','z'].includes(b.axis)||!['min','max'].includes(b.side))throw Error('无效端口几何绑定');
 p[b.axis]=box[b.side][b.axis];return p;
}
export function getPortWorld(root,port){const node=findPortNode(root,port);node.updateWorldMatrix(true,false);if(!Number.isFinite(node.matrixWorld.determinant())||Math.abs(node.matrixWorld.determinant())<1e-12)throw Error('端口模型变换退化，不能标定');const p=bindingPoint(node,port).applyMatrix4(node.matrixWorld);if(!p.toArray().every(Number.isFinite))throw Error('端口世界坐标无效');return p;}
export function getPortNormalWorld(root,port){
 const node=findPortNode(root,port);node.updateWorldMatrix(true,false);const b=port.geometryBinding,n=new THREE.Vector3();
 if(b?.kind==='mesh-surface')n[b.axis]=b.side==='min'?-1:1;else n.set(0,-1,0);
 return n.applyMatrix3(new THREE.Matrix3().getNormalMatrix(node.matrixWorld)).normalize();
}
export function effectivePortType(port,{allowTeachingAssignment=false}={}){
 if(port?.requiresTeachingConsent)return allowTeachingAssignment===true&&['DC+','DC-'].includes(port.teachingType)?port.teachingType:'unknown';
 return port?.type||'unknown';
}
export function validateConnection(a,b,options={}){
 const ta=effectivePortType(a,options),tb=effectivePortType(b,options),reasons=[],warnings=['仅逻辑类型/几何连线，不代表工程连接可行；电压、电流、相制、保护与线径尚未验证。'];
 const known=new Set(['DC+','DC-','AC','L','N','PE','COMM']);
 if(!known.has(ta)||!known.has(tb))reasons.push('存在未知端子或未授权的教学极性，不生成连线。');
 if(known.has(ta)&&known.has(tb)&&ta!==tb)reasons.push('端口类型不兼容：'+ta+' → '+tb+'。禁止正负、交直流或不同导体混接。');
 if(a?.voltageClass&&b?.voltageClass&&a.voltageClass!==b.voltageClass)reasons.push('电压侧别不同，禁止直接连接：'+a.voltageClass+' → '+b.voltageClass);
 if((a?.direction==='input'&&b?.direction==='input')||(a?.direction==='output'&&b?.direction==='output'))reasons.push('两端回路方向相同，未定义可兼容连接。');
 if((a?.requiresTeachingConsent||b?.requiresTeachingConsent)&&options.allowTeachingAssignment===true)warnings.push('已显式启用派生教学极性，不是厂家端序事实。');
 for(const p of [a,b])if(p?.physicalStatus!=='actual-mesh-outlet')warnings.push((p?.name||'端口')+'为概念区域/外形，未标定实体接线柱。');
 if(a?.voltageClass!==b?.voltageClass&&!(a?.voltageClass&&b?.voltageClass))warnings.push('一端或两端电压侧别未定义，不能由类型通过推断电压匹配。');
 if(ta==='COMM'&&(!a?.protocol||!b?.protocol||a.protocol!==b.protocol))reasons.push('通信协议未确认兼容。');
 return {ok:reasons.length===0,reasons,warnings:[...new Set(warnings)],effectiveTypes:[ta,tb],type:ta===tb?ta:null,engineeringVerified:false,conductorRepresentation:ta==='AC'?'bundle-unphased':'single-conductor-schematic'};
}
export function routeCable(aRoot,aPort,bRoot,bPort,options={}){
 const validation=validateConnection(aPort,bPort,options);
 if(!validation.ok)return {points:[],start:null,end:null,validation};
 if(aRoot===bRoot&&aPort.id===bPort.id){validation.ok=false;validation.reasons.push('不能把同一设备的同一端口连回自身');return {points:[],start:null,end:null,validation}}
 const lead=options.lead??.08,sag=options.sag??.1;
 if(!Number.isFinite(lead)||lead<=0||lead>10||!Number.isFinite(sag)||sag<0||sag>10)throw Error('电缆示意余量必须为有效有限数');
 const start=getPortWorld(aRoot,aPort),end=getPortWorld(bRoot,bPort);if(start.distanceTo(end)<1e-9){validation.ok=false;validation.reasons.push('端点重合，不能生成有效电缆示意');return {points:[],start,end,validation}}
 const a=start.clone().addScaledVector(getPortNormalWorld(aRoot,aPort),lead),b=end.clone().addScaledVector(getPortNormalWorld(bRoot,bPort),lead),y=Math.min(a.y,b.y)-sag;
 const points=[start.clone(),a,new THREE.Vector3(a.x,y,a.z),new THREE.Vector3(b.x,y,b.z),b,end.clone()];
 return {points,start,end,validation,length:points.slice(1).reduce((sum,p,i)=>sum+p.distanceTo(points[i]),0),scope:'visual route only; no obstacle/bend-radius/clearance checks'};
}
export function createCableBinding(aRoot,aPort,bRoot,bPort,options={}){
 return {aRoot,aPort,bRoot,bPort,options,update(){return routeCable(this.aRoot,this.aPort,this.bRoot,this.bPort,this.options)}};
}
