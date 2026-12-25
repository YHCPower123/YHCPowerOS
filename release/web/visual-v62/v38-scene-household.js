/** V38 household teaching scenes. Positions are metre envelope centres except arrays,
 * whose position is the support base. +Z is south; no project calculation is written.
 * Meter/grid links describe a bidirectional boundary, not terminal wiring or export approval.
 */
const boundary='教学连接不等于厂家端子、保护整定或施工方案；计量边界可双向购售电，箭头仅表示本图发电去向，不承诺允许上网、不模拟收益，不回写正式测算。';
function circuit(){return [
 {id:'dc-switch',label:'可选独立直流汇流 / 保护箱',kind:'isolator',position:[4.8,2.1,1.1],size:[.32,.5,.22],asset:'assets/dc-combiner.glb',optional:true,equipmentRole:'optional-dc-combiner-protection',note:'为展示单列的可选小型 DC 汇流 / 保护箱，并非户用系统的必装设备；直流隔离或保护可集成于逆变器，组串是否另行汇流需按实际方案确定。本图一条双极 DC 边表示阵列汇总，不据此猜测组串数量或内部熔断配置。'},
 {id:'inverter',label:'户用并网逆变器',kind:'inverter',position:[4.8,1.4,2.2],size:[.55,.65,.3],asset:'inverter.glb',note:'复用通用逆变器外观；单相交流仅是本场景代表方案，不推定厂家端序或实际相制。'},
 {id:'ac-protection',label:'户用交流并网保护箱',controlRole:'pv-trip-interface',equipmentRole:'household-wall-box',kind:'switchgear',position:[5.9,.95,3.2],size:[.5,.9,.35],note:'保护与隔离功能块；未给出器件、整定、漏电保护及接地方案。'},
 {id:'pv-generation-meter',label:'光伏发电计量 · 代表位置',kind:'meter',position:[5.9,1.4,4.4],size:[.30,.45,.20],asset:'assets/energy-meter.glb',measurementRole:'generation',optional:true,note:'展示光伏支路发电计量位置，可位于并网箱内；是否独立设置按项目要求确定，不等于逆变器估算电量，也不是用户与电网的结算表。'},
 {id:'user-bus',label:'户用壁挂配电箱 / 汇接点',kind:'bus',position:[3.8,1.1,4.4],size:[.55,.7,.24],equipmentRole:'household-wall-box',controlRole:'pv-connection-bus',note:'户用仅展示小型壁挂箱，不设置配电室或落地柜列。箱体旁移展开观察接口，未建立墙体挂点；光伏与家庭负荷在此汇接，不表达柜内真实接线或用户对公用网净交换测量。'},
 {id:'meter',label:'用户双向结算表',measurementRole:'settlement',controlRole:'pcc-reference',kind:'meter',position:[5.9,1,5.3],size:[.35,.5,.22],asset:'assets/energy-meter.glb',note:'购电与上网电量的双向结算计量参考，与光伏发电计量用途不同。公共电网接入边界由旁侧电网节点单独表示，实际连接点和结算边界依接入方案核定。运行遥测来自兼容逆变器/采集功能；若需净交换取样，须另核测量链与授权，不默认增加独立电表或读取结算表闭环。'},
 {id:'grid',label:'公共电网接入边界 · 低压',presentation:'grid-lv',kind:'grid',position:[8,1.2,5.3],size:[1,1.8,.8],note:'这是用户线路接入公共低压电网的电气边界符号，不是电表、取样设备或遥测接口。结算表另列，图中相邻不等于实际确权位置；具体连接点及购售电条件依接入方案。并网不代表具备离网或停电备电。'},
 {id:'home-load',label:'家庭用电负荷',kind:'load',position:[.3,.8,4.6],size:[1.1,1.3,.8],note:'负荷为功能示意，不按房屋面积推断用电量。'}
]}
function edges(){return [
 {from:'pv',to:'dc-switch',type:'dc',role:'generation',label:'组件直流输出'},
 {from:'dc-switch',to:'inverter',type:'dc',role:'generation',label:'直流输入'},
 {from:'inverter',to:'ac-protection',type:'lv1',role:'generation',label:'单相交流教学'},
 {from:'ac-protection',to:'pv-generation-meter',type:'lv1',role:'generation',label:'光伏支路发电计量'},
 {from:'pv-generation-meter',to:'user-bus',type:'lv1',role:'generation',label:'并入户用壁挂配电箱'},
 {from:'user-bus',to:'home-load',type:'lv1',role:'load',label:'供家庭负荷'},
 {from:'user-bus',to:'meter',type:'lv1',role:'grid',label:'双向计量边界'},
 {from:'meter',to:'grid',type:'lv1',role:'grid',label:'购电/条件允许时余电上网'}
]}
export const householdScenes=[
 {id:'household-flat',title:'户用光伏 · 平屋面并网',summary:'屋面组件经可选直流保护箱、逆变和户用壁挂交流箱接入用户配电，区分发电计量与公用电网结算计量，不设置配电室。',note:boundary+'平屋面支承、屋面承载、防水、维护净距均仅为示意；组件数量与尺寸为展示参考。',defaultHour:12,nodes:[
  {id:'home',label:'平屋面住宅示意',kind:'building',position:[0,2,0],size:[8,4,6],note:'生成建筑体量，未复刻实际住宅。'},
  {id:'pv',label:'平屋面组件阵列',kind:'array',position:[-.5,4.22,-.2],size:[4.8,.15,2.2],pitch:12,yaw:0,rows:1,cols:4,roofPose:{kind:'flat',host:'home',mount:'tilt'},note:'教学阵列；支架基底高于屋面，倾角与数量不决定正式发电参数。'},
  ...circuit()],edges:edges()},
 {id:'household-tile',title:'户用光伏 · 瓦屋面并网',summary:'保持用户侧并网闭环，改用瓦屋面与瓦钩支承示意，区分于平屋面基础及金属锁边夹具。',note:boundary+'瓦钩与短导轨为教学结构；瓦下固定、防水、承重和挂钩型号未核验，不把可见贴近视为安装合格。',defaultHour:12,nodes:[
  {id:'home',label:'双坡瓦屋面住宅',kind:'building',position:[0,3.439192,0],size:[7.6,6.878384,6.044696],asset:'assets/environments/rural-house.glb',note:'真实GLB外包络含外挑构件；南坡约23.2°，没有真实瓦下挂钩与防水结构。'},
  {id:'pv',label:'南坡瓦钩组件阵列',kind:'array',position:[0,6.38,1.2],size:[4.8,.15,1.5],pitch:23.2,yaw:0,rows:1,cols:4,support:'tile',roofPose:{kind:'tile',host:'home',mount:'tile-hook'},note:'教学瓦钩支承；姿态参考南坡，不复用配重架或锁边夹具，不证明全网格贴合。'},
  ...circuit()],edges:edges()}
];
