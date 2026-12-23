/** No dependency on Three imports: supplied objects are GLTF Object3D instances. */
export function getStoragePort(assetRoot,definition){
 if(!assetRoot?.isObject3D||!definition||typeof definition.node!=='string'||typeof definition.faceNode!=='string'||!Array.isArray(definition.normalAsset)||definition.normalAsset.length!==3||!definition.normalAsset.every(Number.isFinite))throw Error('端口定义或根对象无效');
 const matches=name=>{const list=[];assetRoot.traverse(o=>{if(o.name===name)list.push(o)});return list};const nodes=matches(definition.node),faces=matches(definition.faceNode);if(nodes.length!==1||faces.length!==1)throw Error('端口节点与端子面名称必须各自唯一');const node=nodes[0],face=faces[0];
 assetRoot.updateWorldMatrix(true,true);for(const object of [assetRoot,node,face]){const det=object.matrixWorld.determinant();if(!Number.isFinite(det)||det===0||!object.matrixWorld.elements.every(Number.isFinite))throw Error('端口世界变换退化或无效');}
 const C=node.position.constructor,position=node.getWorldPosition(new C()),origin=assetRoot.localToWorld(new C()),n=new C(...definition.normalAsset).normalize(),t=Math.abs(n.x)<.9?new C(1,0,0):new C(0,1,0),u=new C().crossVectors(n,t).normalize();t.crossVectors(u,n).normalize();const wt=assetRoot.localToWorld(t).sub(origin),wu=assetRoot.localToWorld(u).sub(origin),normal=new C().crossVectors(wt,wu).normalize();
 if(!position.toArray().every(Number.isFinite)||normal.lengthSq()<.5)throw Error('端口变换退化或无效');
 return {...definition,position:position.toArray(),normal:normal.toArray(),coordinateSystem:'world'};
}
export function validateStorageConnection(a,b,{allowTeaching=false}={}){
 const reasons=[];if(!a||!b)reasons.push('缺少端口定义');
 else if(!['DC','AC_BUNDLE','PE','COMM','SENSE','AUX'].includes(a.domain)||!['DC','AC_BUNDLE','PE','COMM','SENSE','AUX'].includes(b.domain))reasons.push('未知端口域');
 else if(a.domain!==b.domain)reasons.push('通信、采样、直流、交流、PE与辅助供电不可跨域连接');
 else if(a.domain==='DC'&&(!['positive','negative'].includes(a.polarity)||!['positive','negative'].includes(b.polarity)||a.polarity!==b.polarity))reasons.push('本函数仅同极储能馈线，不允许正负短接或推定电池串联');
 if(allowTeaching!==true)reasons.push('未允许教学接线');
 return {ok:reasons.length===0,reasons,scope:'仅教学域与同极馈线检查；所有域均不保证实际产品、电压、通信协议或针脚匹配',engineeringApproved:false};
}
export function teachingFlow(mode){if(!['charge','discharge','idle'].includes(mode))throw Error('未知教学状态');return {mode,from:mode==='charge'?'AC':mode==='discharge'?'DC':null,to:mode==='charge'?'DC':mode==='discharge'?'AC':null,simulation:false};}
