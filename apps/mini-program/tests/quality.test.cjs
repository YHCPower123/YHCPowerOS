const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const base=process.env.WX_CHECK_PROJECT||path.join(__dirname,'..');
const config=require(path.join(base,'project.config.json'));
const app=require(path.join(base,config.miniprogramRoot,'app.json'));
test('WeChat upload minifies scripts, markup and style in the source project',()=>{
 for(const key of ['minified','minifyWXML','minifyWXSS'])assert.equal(config.setting?.[key],true,key);
});
test('on-demand component injection leaves mini entry and notification pages available',()=>{
 assert.equal(app.lazyCodeLoading,'requiredComponents');
 assert.equal(app.pages[0],'pages/workspace/index');
 for(const name of ['alarm','messages','notification']) assert.ok(app.pages.includes('pages/'+name+'/index'));
});
