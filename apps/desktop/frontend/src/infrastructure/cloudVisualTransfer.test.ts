import {describe,it,expect} from 'vitest';
import {decodeCloudSiteDesign,encodeCloudSiteDesign} from './cloudVisualTransfer';
const wire={version:1,draft:{schema:'yhc.site.canvas.v1',scene:{schema:'yhc.site.v1',buildings:[]}},capacity:{pvKw:null,moduleCount:0,qualified:false},outputs:{png:{$blob:'data:image/png;base64,YWJj'},glb:{$blob:'data:model/gltf-binary;base64,Z2xi'},images:[],topology:'',wiring:''},media:{references:[{view:'top',file:{$blob:'data:image/jpeg;base64,cGlj',name:'reference.jpg'}}],gallery:{views:[],results:[]}}};
describe('the existing H5 visual wire',()=>{
 it('round trips the actual blob content, filename, scene and empty gallery without inventing output',async()=>{
  const design=decodeCloudSiteDesign(wire);
  expect(design.outputs?.png).toBeInstanceOf(Blob);
  expect(design.media?.references[0]?.file.name).toBe('reference.jpg');
  expect(await encodeCloudSiteDesign(design)).toEqual(wire);
 });
 it('rejects external blob URLs, unsupported media and an invalid scene',()=>{
  for(const data of ['https://external.invalid/picture.png','data:image/svg+xml;base64,YWJj','data:image/png;base64,%%%'])
   expect(()=>decodeCloudSiteDesign({...wire,outputs:{...wire.outputs,png:{$blob:data}}})).toThrow('VISUAL');
  expect(()=>decodeCloudSiteDesign({...wire,draft:{schema:'other'}})).toThrow('VISUAL');
  expect(()=>decodeCloudSiteDesign({...wire,outputs:{png:'https://external.invalid/raw.png'}})).toThrow('VISUAL');
 });
 it('has a total decoded media budget before allocating any individual oversized blob',()=>{
  expect(()=>decodeCloudSiteDesign({...wire,outputs:{...wire.outputs,png:{$blob:'data:image/png;base64,'+'A'.repeat(45*1024*1024)}}})).toThrow('VISUAL');
 });
});

it('retains the model-aware envelope without loosening other versions',async()=>{
 const scene={schema:'yhc.site.v2',visualIndex:[['d','sku','rev',1,'storage','',false,500,1000,400]]};
 const record={...wire,draft:{...wire.draft,scene}};
 const parsed=decodeCloudSiteDesign(record);
 expect(parsed.draft.scene).toEqual(scene);
 expect(await encodeCloudSiteDesign(parsed)).toMatchObject({draft:{scene}});
 for(const variant of [{schema:'yhc.site.v3'}, {schema:'yhc.site.v2',visualIndex:[]}, {schema:'yhc.site.v2'}]){
  expect(()=>decodeCloudSiteDesign({...record,draft:{...wire.draft,scene:variant}})).toThrow();
 }
});
