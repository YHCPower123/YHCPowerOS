const test=require('node:test'),assert=require('node:assert/strict');
const data=require('../src/lib/demo-carbon');
const {viewModel}=require('../src/lib/carbon');
test('sample periods agree with desktop purchased energy, fuel and scope boundary',()=>{
 assert.equal(data.length,2);
 for(const d of data){
  assert.equal(d.metrics.length,4);
  for(const m of d.metrics){
    assert.ok(m.values.every(v=>v>=0));
    assert.ok(Math.abs(m.values.reduce((a,b)=>a+b)-m.total)<.01);
  }
  assert.ok(Math.abs(d.grid*.5-d.scope2)<.001);
  assert.ok(Math.abs(d.gas*2-d.scope1)<.001);
  assert.ok(Math.abs(d.scope1+d.scope2-d.carbon)<.001);
  assert.equal(d.scope3,null);
 }
});
test('two real desktop fixture products, all five stages and consistent batch and per unit',()=>{
 data.forEach((d,i)=>{
  assert.ok(d.products.length>=2);
  d.products.forEach((report,j)=>{
   const page=viewModel(i,j,0);
   assert.deepEqual(report.parts.map(p=>p.name),['原材料','运输','生产工艺','产品使用','报废回收']);
   assert.ok(Math.abs(report.parts.reduce((sum,x)=>sum+x.kg,0)-report.total)<.0001);
   assert.ok(Math.abs(report.quantity*report.intensity-report.total)<.0001);
   assert.equal(page.name,report.product);
   assert.equal(page.date,d.period);
   assert.ok(report.sections.length===5&&report.sections.every(s=>s.rows.length>0));
  });
 });
});
test('switch trend without changing report, including selection of specific hour',()=>{
 const a=viewModel(0,0,0,2),b=viewModel(0,0,2,2);
 assert.notEqual(a.metricName,b.metricName);
 assert.equal(a.selectedHour,2);
 assert.equal(a.metricReadout,String(Number(data[0].metrics[0].values[2].toFixed(2))));
 assert.equal(a.intensity,b.intensity);
 assert.throws(()=>viewModel(9,0,0));assert.throws(()=>viewModel(0,5,0));assert.throws(()=>viewModel(0,0,-1));
});
