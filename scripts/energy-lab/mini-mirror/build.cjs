// Build only. Arguments: desktop frontend directory, scratch directory on the build volume.
// Keep dependencies out of the app and never use a desktop customer's data store.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [desktop,out]=process.argv.slice(2);
const ts=require(path.join(desktop,'node_modules/typescript'));
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'package.json'),'{"type":"commonjs"}');
const files=['production','industry','footprintReport','systemAnalysis','parkAnalysis','parkMetrics','utilityMeters','productSupply','productLife','outputLines','processMeters'];
for(const name of files){
 const file=path.join(desktop,'src/features/tools',name+'.ts');
 const text=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 for(const [,mod] of text.matchAll(/require\("([^"]+)"\)/g))assert.ok(files.some(f=>'./'+f===mod),mod);
 fs.writeFileSync(path.join(out,name+'.js'),text);
}