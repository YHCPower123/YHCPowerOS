// Household route is independent of the earlier generic PV teaching snapshot.
(() => {
  const atlas=window.ENERGY_GRAPHS;
  const legacy=atlas.scenes.find(scene=>scene.id==='pv');
  legacy.name='光伏组串原理（通用）';
  legacy.page='application.html';
  const id='household';
  const p=id=>({x:100+id*340,y:200});
  const nodes=[
    {id:'roof-array',name:'屋顶光伏组串',type:'pv',assetId:'module',...p(0),note:'每串内部由一组组件依序串联；图按功能汇总，不把每个组件展开。'},
    {id:'roof-inv',name:'屋顶边角逆变器',type:'converter',assetId:'inverter',...p(1),note:'直流两极到逆变器教学锚点；尺寸参考不代表电气型号、额定匹配或可安装位置。'},
    {id:'roof-ac',name:'楼旁并网柜示意',type:'cabinet',assetId:'ac-distribution',...p(2),note:'教学交流线路沿楼外侧落地至柜体接口。柜内、电网计量及保护链路不在此图内。'}
  ];
  function route(role,domain,from,to,note){return {id:'roof-'+role,source:role,role,domain,from,to,note,kind:'teaching-route',relationKind:'teaching-route',physicalConnection:false};}
  atlas.scenes.splice(1,0,{id,name:'平屋面户用组合',page:'household.html',source:'rooftop-application-core.js',scope:'与平屋面户用3D对应；DC极性分线、AC束单线，示意组串至屋顶逆变器，再沿楼外侧到楼旁柜；不是具体项目接线。',nodes,edges:[
    route('string-positive','DC+','roof-array','roof-inv','汇总本次组串正端路径。'),
    route('string-negative','DC−','roof-array','roof-inv','汇总本次组串负端路径。'),
    route('ac-feeder','AC','roof-inv','roof-ac','沿楼体外侧下降；一线代表交流束，不标实际相序。')
  ],missing:['不展开各组串内部、柜内保护与电网侧计量','不验证厂家实际端子、DC/AC额定匹配、保护或施工条件']});
})();
