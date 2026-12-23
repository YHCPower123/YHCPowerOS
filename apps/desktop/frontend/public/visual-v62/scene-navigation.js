// Only opaque scene/mode tokens are accepted. No caller-provided URL is navigated.
export function resolveSceneContext(search=''){
 const params=new URLSearchParams(search),sceneId=params.get('scene')==='household'?'household':'standard';
 const requested=params.get('mode'),mode=['site','effect'].includes(requested)?requested:'standard';
 return {sceneId,mode,returnHref:sceneId==='household'?'household.html':'index.html',storageKey:'current:'+sceneId,canEdit:sceneId==='standard'&&mode!=='effect'};
}
export function installSceneNavigation({siteEditor,getView=()=> '3d',setView=()=>{},context,document:doc=document}={}){
 const ctx=resolveSceneContext('?scene='+encodeURIComponent(context?.sceneId||'standard')+'&mode='+encodeURIComponent(context?.mode||'standard'));
 const host=doc.getElementById('scene-navigation');if(!host)return {context:ctx,sync(){},ready:Promise.resolve()};
 const panel=doc.getElementById('site-panel');if(panel)panel.hidden=false;
 const views='<div class="scene-current-views"><button id="scene-view-3d">当前场景 · 3D</button><button id="scene-view-topology">当前场景 · 拓扑</button><button id="scene-view-wiring">当前场景 · 接线</button></div>';
 if(ctx.sceneId==='household')host.innerHTML='<h2>平屋面户用场景</h2><p>屋顶场景尚未接入本页场地编辑，当前不能在这里修改屋顶组合。</p><a id="scene-origin" href="household.html">返回当前屋顶场景</a>'+(ctx.mode==='effect'?'':'<a id="scene-home" href="knowledge.html">知识主页</a>');
 else if(ctx.mode==='effect')host.innerHTML='<h2>当前呈现</h2><small>仅查看本页现有场景，不代表另有独立效果系统。</small>'+views;
 else host.innerHTML='<h2>标准光伏场景</h2>'+views+'<button id="scene-edit">编辑当前场景副本</button><button id="scene-return">返回当前标准场景</button><a id="scene-library" href="dashboard.html">元素与场景库</a><a id="scene-home" href="knowledge.html">知识主页</a>';
 function sync(){for(const view of ['3d','topology','wiring']){const button=doc.getElementById('scene-view-'+view);if(button)button.setAttribute('aria-pressed',String(getView()===view))}const content=doc.getElementById('site-editor-controls');if(content)content.hidden=!siteEditor?.enabled||!ctx.canEdit;}
 if(ctx.sceneId==='standard')for(const view of ['3d','topology','wiring']){const button=doc.getElementById('scene-view-'+view);if(button)button.onclick=()=>{siteEditor?.exit?.();setView(view);sync()}}
 if(ctx.canEdit){const edit=doc.getElementById('scene-edit'),back=doc.getElementById('scene-return');if(edit)edit.onclick=async()=>{await siteEditor?.enter?.();sync()};if(back)back.onclick=()=>{siteEditor?.exit?.();setView('3d');sync()}}
 siteEditor?.onChange?.(sync);sync();
 const ready=ctx.mode==='site'&&ctx.canEdit?Promise.resolve(siteEditor?.enter?.()).then(sync):Promise.resolve();
 return {context:ctx,sync,ready};
}
