const test=require('node:test'),assert=require('node:assert/strict');
const {append,combine}=require('./mirror.cjs');
test('simultaneous samples only, no gap bridging or backfill',()=>{
 const a={at:10,session:3},b={at:20,session:3},c={at:30,session:4};
 assert.deepEqual(append([a],b),[a,b]);
 assert.deepEqual(append([a,b],a),[a,b]);
 assert.deepEqual(append([a,b],c),[c]);
 assert.deepEqual(append([a],{...b,gap:true}),[{...b,gap:true}]);
 assert.deepEqual(append([a],{...b,at:30}),[{...b,at:30}]);
 assert.equal(append([a],null).length,0);
});
test('no data invented for broken points',()=>{
 assert.throws(()=>combine([],[],10));
 assert.throws(()=>combine([{kind:0,id:1,points:[{},{}]}],[{device:1,code:'ok',at:10,body:'[1,null]'}],10));
});
