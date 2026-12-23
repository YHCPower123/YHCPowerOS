const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const base=process.env.WX_CHECK_PROJECT||path.join(__dirname,'..');
const project=require(path.join(base,'project.config.json'));
test('transpile the mini program before minification and keep all three compression settings enabled',()=>{
  for(const key of ['es6','enhance','minified','minifyWXML','minifyWXSS']){
    assert.equal(project.setting[key],true,key);
  }
});
