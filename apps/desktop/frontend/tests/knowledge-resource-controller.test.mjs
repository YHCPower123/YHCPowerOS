import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../public/visual-v62/vendor/three.module.js';
import {createLazyAssetController} from '../public/visual-v62/lazy-asset-controller.js';
function scene(bytes=120){const group=new T.Group();const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(bytes/4),3));group.add(new T.Mesh(geometry,new T.MeshBasicMaterial()));return group;}
test('many resources stay within the controller count and decoded geometry budget',async()=>{
 const catalog=Array.from({length:20},(_,i)=>({id:String(i),url:String(i)}));
 const loader=createLazyAssetController({catalog,maxCacheBytes:512,loadScene:async()=>scene()});
 for(const item of catalog){assert.equal(await loader.select(item.id),true);assert.equal(loader.state.ready,true);}
 assert.ok(loader.cache.size<=4);assert.ok(loader.cacheStats().bytes<=512);
 loader.dispose();assert.equal(loader.cache.size,0);
});
test('failed member interior keeps the approved exterior operable',async()=>{
 const loader=createLazyAssetController({catalog:[{id:'outside',url:'outside',detailUrl:'member-inside'}],loadScene:async url=>{if(url==='member-inside')throw Error('membership denied');return scene();}});
 await loader.select('outside');const exterior=loader.state.exterior;
 assert.equal(await loader.inspect(),false);assert.equal(loader.state.ready,true);assert.equal(loader.state.exterior,exterior);assert.equal(loader.setExterior(),true);
 loader.dispose();
});
test('an over-budget asset cannot replace a previously accepted exterior',async()=>{
 const loader=createLazyAssetController({catalog:[{id:'small',url:'small'},{id:'wide',url:'wide'}],maxCacheBytes:512,loadScene:async url=>scene(url==='wide'?1024:120)});
 await loader.select('small');const exterior=loader.state.exterior;
 assert.equal(await loader.select('wide'),false);assert.equal(loader.state.exterior,exterior);assert.equal(loader.state.ready,true);loader.dispose();
});
