import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {createSite} from '../../apps/desktop/frontend/public/visual-v62/site-workbench-core.js';
import {validateIncomingDesign,assertOwnedCompatible} from '../../apps/desktop/frontend/public/visual-v62/site-cloud-transfer.js';
describe('actual canvas owner readback',()=>{
 it('requires real editor-valid geometry before any receive',async()=>{
  await assert.rejects(validateIncomingDesign({version:1,draft:{schema:'yhc.site.canvas.v1',scene:{schema:'yhc.site.v1'}},capacity:{}}));
 });
 it('does not treat an empty main copy as permission to replace another local draft or reference',async()=>{
  const draft={schema:'yhc.site.canvas.v1',scene:createSite(),guides:[],made:false};
  const incoming={version:1,draft,capacity:{}};
  await assertOwnedCompatible('design-synthetic',incoming,{draft:null,references:[]});
  const different=structuredClone(draft);different.scene.id='design-synthetic';different.scene.revision++;
  await assert.rejects(assertOwnedCompatible('design-synthetic',incoming,{draft:different,references:[]}),/VISUAL_CONFLICT/);
  await assert.rejects(assertOwnedCompatible('design-synthetic',incoming,{draft:null,references:[{view:'top',file:new File(['preserve'],'existing.png',{type:'image/png'})}]}),/VISUAL_CONFLICT/);
 });
 it('requires a normal editor persisted draft, permits only its audit timestamp change',async()=>{
  const draft={schema:'yhc.site.canvas.v1',scene:createSite(),guides:[],made:false,at:1};
  const incoming={version:1,draft,capacity:{}};
  await assert.rejects(assertOwnedCompatible('design-synthetic',incoming,{draft:null,references:[]},{requireDraft:true}),/VISUAL_CONFLICT/);
  const opened=structuredClone(draft);opened.scene.id='design-synthetic';opened.at=2;
  await assertOwnedCompatible('design-synthetic',incoming,{draft:opened,references:[]},{requireDraft:true});
  const wrongScope=structuredClone(opened);wrongScope.scene.id='design-other';
  await assert.rejects(assertOwnedCompatible('design-synthetic',incoming,{draft:wrongScope,references:[]},{requireDraft:true}),/VISUAL_CONFLICT/);
  opened.scene.revision++;
  await assert.rejects(assertOwnedCompatible('design-synthetic',incoming,{draft:opened,references:[]},{requireDraft:true}),/VISUAL_CONFLICT/);
 });
});

// Deterministic synthetic one-pixel fixtures; no user images.
it('accepts normal JPEG gallery results and rejects an output without a display label',async()=>{
 const {renderGalleryImages}=await import('../../apps/desktop/frontend/public/visual-v62/site-canvas-storage.js?load=gallery');
 const png=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAANSURBVBhXY2DWCPgPAAIoAXusZd/MAAAAAElFTkSuQmCC','base64')],{type:'image/png'});
 const jpeg=new Blob([Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD4Cooor9FPhD//2Q==','base64')],{type:'image/jpeg'});
 const gallery={views:[{id:'view-1',at:1,snapshot:{view:'angle'},image:png}],results:[{id:'result-1',sourceViewId:'view-1',at:2,view:'angle',image:jpeg}]};
 const design={version:1,draft:{schema:'yhc.site.canvas.v1',scene:createSite(),guides:[],made:false},capacity:{},media:{references:[],gallery},outputs:{images:renderGalleryImages(gallery)}};
 await validateIncomingDesign(design);
 const bad={...design,outputs:{images:[{id:'result-1',image:jpeg}]}};await assert.rejects(validateIncomingDesign(bad),/VISUAL_CONFLICT/);
});
