/** V41 independent LFP storage teaching scenes.
 * Coordinates are metre-scale display envelope centres, +Z south. Size is not a
 * manufacturer's product dimension or required installation clearance. Edges are
 * stored in discharge order; charge reverses this same path at runtime.
 * No renewable generator or site load is included in this domain.
 */
const scope='磷酸铁锂（LFP）并网单储能教学场景，主图以放电方向保存，充电沿同一路径反向；不做容量、功率、SOC、寿命、收益或耦合计算。设备尺寸、间距和端口均为教学包络，不是厂家额定参数、真实针脚、施工图或并网批准。DC 展开正/负两极，交流线仅表示本例选择的单相或三相回路束，不展开相序、N、PE；PE 保护导体和通信不是主功率能流。消防、热管理、辅助电源、接地和保护二次系统未展开，不因未画出而可省略。';
const n=(id,label,kind,position,size,note,extra={})=>({id,label,kind,position,size,note,...extra});
const e=(from,to,type,label,role='generation')=>({from,to,type,label,role});
const base=(id,title,summary,note,nodes,edges)=>({id,domain:'storage',chemistry:'LFP',connection:'grid-tied',title,summary,note:scope+' '+note,nodes,edges});
const pcsAsset='assets/storage-pcs/pcs-exterior.glb';
const transformerAsset='assets/box-transformer.glb';
const pcsNote='复用既有 PCS 外观并按本场景包络缩放，仅代表双向 DC/AC 转换职责；不证明该资产的产品型号、额定功率、相制或厂家端序。连接点为场景生成的外置教学接口，不冒充模型原有端子。';
const transformerNote='复用既有箱变外观；低压侧与中压侧是本例的电压层级，不赋予数值、接线组别或变比。充电时能量反向通过同一变压器，不增设一台“充电变压器”。';
const protection='隔离、开关与保护功能的概念位置；未选择器件、整定、分断能力或反孤岛方案，不表示完整一次二次设计。';
const meter='计量功能边界而非厂家电表接线；未展开 CT/PT、二次回路或结算关系，不把计量外观当作可直接接入任意电压的设备。';
function home(){
 return base('storage-home','户用储能 · 交流侧并网','独立 LFP 电池经双向储能逆变器接到用户交流配电点，再到计量与公用电网；只展示储能支路，不引入光伏或家庭负荷。',
  '本例选择低压单相交流耦合，电池不接光伏直流端；“交流耦合”指储能经逆变器接入交流母线，不表示本图存在另一发电设备。没有备电切换开关或离网负荷端，不承诺停电备电、离网或黑启动；住宅仅是非电气背景，不代表安装在卧室或其他许可位置。',[
   n('home-background','住宅体量 · 非电气背景','building',[0,1.75,-4.7],[9,3.5,4],'仅说明户用场景；通风、防火、人员安全和设备实际安装位置未核验。'),
   n('home-battery','LFP 户用电池包','battery',[-4,.575,0],[.65,1.15,.32],'封闭式电池箱的程序教学几何，非指定户用产品；不按外壳大小推定容量，BMS 和内部电芯连接未展开。',{chemistry:'LFP',formFactor:'home'}),
   n('home-pcs','双向储能逆变器','pcs',[-2.1,.375,0],[.48,.75,.30],pcsNote,{asset:pcsAsset}),
   n('home-ac-protection','储能交流隔离 / 保护','switchgear',[-.1,.6,0],[.50,1.2,.36],protection),
   n('home-lv-bus','用户交流配电接入点','bus',[2,.6,0],[.85,1.2,.45],'储能在交流侧并接；家庭负荷和其他发电支路不在本图，不能将空白理解为没有其他回路。'),
   n('home-meter','双向计量边界','meter',[4,.45,0],[.40,.9,.30],meter,{asset:'assets/energy-meter.glb'}),
   n('home-grid','公用电网 · 低压边界','grid',[6,1.25,0],[1.1,2.5,1.0],'本图止于低压并网边界；放电与电网交换只是方向教学，不承诺允许向电网送电。')
  ],[
   e('home-battery','home-pcs','dc','电池 DC 正 / 负双极'),
   e('home-pcs','home-ac-protection','lv1','双向转换后的低压单相交流'),
   e('home-ac-protection','home-lv-bus','lv1','储能交流支路'),
   e('home-lv-bus','home-meter','lv1','用户侧计量边界','grid'),
   e('home-meter','home-grid','lv1','低压并网点 · 双向交换','grid')
  ]);
}
function commercialCabinet(){
 return base('storage-ci-cabinet','工商业储能 · 一体柜低压接入','一台集成电池与 PCS 功能的一体储能柜，以三相低压交流接口接入用户配电母线；柜内直流链路不在外部拓扑重复画成第二台设备。',
  '本例选用室外独立一体柜作为布置示意；不是室内储能系统设计，室内布置需另行核验通风、消防、疏散与结构条件。外壳为新建组合功能示意，不把旧电池柜资产宣称成已含 PCS 的实际产品。没有单独升压变压器；图止于用户低压并网边界，上级供电变压器不展开。',[
   n('ci-building','工商业建筑 · 非电气背景','building',[0,2.4,-6.5],[13,4.8,5],'仅表示邻近厂房；储能柜置于建筑包络之外，不表示消防间距已经满足。',{asset:'assets/industrial-roof.glb'}),
   n('ci-ess','LFP 一体储能柜 · 电池 + PCS','ess',[-5,1.1,0],[1.35,2.2,1.1],'LFP 一体柜，门面有急停、屏幕与三色状态灯；内部可进入独立剖视查看，外部一次图仍仅接三相低压交流。',{chemistry:'LFP',formFactor:'cabinet'}),
   n('ci-ac-protection','储能低压支路保护','switchgear',[-2.1,1,0],[.8,2,.65],protection),
   n('ci-lv-bus','用户低压母线接入点','bus',[.8,1,0],[1.4,2,.75],'接入用户现有低压配电体系；其他用电回路未展开，不进行削峰填谷或负荷耦合测算。',{asset:'assets/ac-distribution.glb'}),
   n('ci-grid-switch','低压并网隔离边界','switchgear',[3.5,1,0],[.75,2,.65],protection),
   n('ci-meter','并网计量边界','meter',[5.8,.6,0],[.55,1.2,.35],meter,{asset:'assets/energy-meter.glb'}),
   n('ci-grid','电网等值 · 低压边界','grid',[8.4,1.4,0],[1.2,2.8,1.1],'本例用低压等值边界收口，不把一体柜直接接入中压；实际用户计量归属及供电接线需另行核定。')
  ],[
   e('ci-ess','ci-ac-protection','lv3','一体柜三相低压交流口'),
   e('ci-ac-protection','ci-lv-bus','lv3','储能支路接入低压母线'),
   e('ci-lv-bus','ci-grid-switch','lv3','用户低压并网回路','grid'),
   e('ci-grid-switch','ci-meter','lv3','低压计量边界','grid'),
   e('ci-meter','ci-grid','lv3','低压并网点 · 双向交换','grid')
  ]);
}
function commercialContainer(){
 return base('storage-ci-container','工商业储能 · 电池舱与独立 PCS','电池舱经独立 PCS、低压保护和储能专用变压器，接入用户中压母线；将电池储存、双向变流与电压变换分成三种设备。',
  '与一体柜方案不同，本例为室外电池舱 + 独立 PCS 的中压接入选择。专用变压器用于储能支路，不是用户原有供电变压器；后者和厂用负荷均未展开。电池舱长宽高只是可辨认的教学比例，不证明集装箱规格、容量或消防合格。',[
   n('ci-container-building','厂区建筑 · 非电气背景','building',[0,2,-8],[11,4,4],'场地背景，不接入主功率图，不表示设备设在建筑内部。'),
   n('ci-battery-container','LFP 电池舱','battery',[-5,1.3,-2],[6.1,2.6,2.5],'LFP 电池舱，本场景采用外置 PCS。可在独立剖视查看舱内主直流与独立辅电示意；不模拟热管理、消防或热失控。',{chemistry:'LFP',formFactor:'container'}),
   n('ci-container-pcs','独立双向 PCS','pcs',[-.2,1.1,-2],[1.1,2.2,.9],pcsNote,{asset:pcsAsset}),
   n('ci-lv-main','PCS 低压交流保护','switchgear',[2,1,-2],[.8,2,.7],protection),
   n('ci-unit-transformer','储能专用变压器 · LV / MV','transformer',[5.4,1.4,-2],[3.2,2.8,2.3],transformerNote,{asset:transformerAsset}),
   n('ci-mv-switch','储能中压馈线保护','switchgear',[5.4,1.3,3],[1,2.6,.9],protection),
   n('ci-mv-bus','用户中压母线接入点','bus',[1.6,.8,3],[2,1.6,.8],'储能经专用变压器到达此中压母线；用户降压供电支路不在本图，不将低压 PCS 直接当作中压设备。'),
   n('ci-mv-meter','中压计量功能边界','meter',[-1.2,.9,3],[.85,1.8,.7],meter),
   n('ci-mv-grid','电网等值 · 中压边界','grid',[-4.1,1.4,3],[1.3,2.8,1.2],'中压并网点与电网等值边界；实际产权、计量位置及保护配置未确认。')
  ],[
   e('ci-battery-container','ci-container-pcs','dc','电池舱 DC 正 / 负双极'),
   e('ci-container-pcs','ci-lv-main','lv3','PCS 三相低压输出'),
   e('ci-lv-main','ci-unit-transformer','lv3','变压器低压侧'),
   e('ci-unit-transformer','ci-mv-switch','mv3','变压器中压侧'),
   e('ci-mv-switch','ci-mv-bus','mv3','储能中压馈线'),
   e('ci-mv-bus','ci-mv-meter','mv3','中压计量边界','grid'),
   e('ci-mv-meter','ci-mv-grid','mv3','中压并网点 · 双向交换','grid')
  ]);
}
function gridForming(){
 const nodes=[n('grid-station-background','站区建筑 · 非电气背景','building',[0,1.5,-11],[14,3,4],'只说明站区，不作为功率转换设备或电气节点。')],edges=[];
 for(const [key,x]of [['a',-6.5],['b',6.5]]){
  nodes.push(
   n(key+'-battery','LFP 电池舱 '+key.toUpperCase(),'battery',[x,1.3,-5],[6.1,2.6,2.5],'一个独立电池单元示意；两个单元说明交流并联，不推算容量或可用能量。',{chemistry:'LFP',formFactor:'container'}),
   n(key+'-pcs','构网型 PCS 功能单元 '+key.toUpperCase(),'pcs',[x,1.1,-.8],[1.1,2.2,.9],pcsNote+' 本场景声明构网控制能力的教学类型；外观不能证明控制性能或实际认证。',{asset:pcsAsset,controlCapability:'grid-forming'}),
   n(key+'-lv-switch','单元低压保护 '+key.toUpperCase(),'switchgear',[x,1,1.7],[.85,2,.7],protection),
   n(key+'-transformer','单元变压器 '+key.toUpperCase()+' · LV / MV','transformer',[x,1.4,5.2],[3.2,2.8,2.3],transformerNote,{asset:transformerAsset}),
   n(key+'-mv-feeder','独立中压馈线 '+key.toUpperCase(),'switchgear',[x,1.3,8.8],[1,2.6,.9],protection)
  );
  edges.push(e(key+'-battery',key+'-pcs','dc','单元 '+key.toUpperCase()+' 电池 DC 双极'),e(key+'-pcs',key+'-lv-switch','lv3','独立 PCS 三相低压口'),e(key+'-lv-switch',key+'-transformer','lv3','单元变压器低压侧'),e(key+'-transformer',key+'-mv-feeder','mv3','单元变压器中压侧'),e(key+'-mv-feeder','grid-collector','mv3','独立馈线并入中压母线'));
 }
 nodes.push(
  n('grid-collector','储能站中压汇集母线','bus',[0,.85,8.8],[2.4,1.7,.85],'两个储能单元在中压侧并联，不把电池直流端跨单元串接。'),
  n('grid-point-switch','并网开关 / 保护边界','switchgear',[0,1.3,12],[1,2.6,.9],protection),
  n('grid-point-meter','中压并网计量功能','meter',[3,.9,12],[.9,1.8,.7],meter),
  n('grid-point','配电网 · 中压并网点','grid',[6,1.5,12],[1.4,3,1.2],'本例采用中压并网，因此不增加高压主变与高压送出设备；上级电网仅作等值边界。')
 );
 edges.push(e('grid-collector','grid-point-switch','mv3','储能站中压总出线','grid'),e('grid-point-switch','grid-point-meter','mv3','并网计量回路','grid'),e('grid-point-meter','grid-point','mv3','配电网中压边界 · 双向交换','grid'));
 return base('storage-grid-forming','电网侧储能 · 构网型能力示意','两个 LFP 储能单元分别经 PCS 与单元变压器，中压馈线并联汇集后接入配电网；构网是 PCS 控制能力标签，不是多出一条供电支路。',
  '本例是并网运行的电网侧 / 配电网侧代表结构。构网能力仅作为明确的场景类型，不模拟电压频率控制、暂态、惯量或短路支撑，不承诺黑启动、离网、故障穿越、调频性能或并网测试合格；两个单元的几何大小不对应实际装机容量。',nodes,edges);
}
function generationSide(){
 return base('storage-generation-side','电源侧储能 · 接入既有场站','独立 LFP 电池舱经 PCS 与单元变压器接入既有新能源场站中压汇集系统，图在既有场站接入边界收口。',
  '本例只画电源侧储能支路，不画风机、光伏阵列或其他发电回路，不进行新能源出力、配储比例或耦合测算。既有场站母线和边界是参考接入关系，不表示占用既有间隔已获准；既有主变、高压外送和电网位于边界之外，未用一条中压线冒充完整升压站。',[
   n('generation-station-background','既有场站建筑 · 非电气背景','building',[0,1.7,-8],[12,3.4,4],'仅提示这是接入已有场站，不代表其实际总图或设备数量。'),
   n('generation-battery','LFP 储能电池舱','battery',[-5,1.3,-2],[6.1,2.6,2.5],'独立储能电池舱；没有与光伏直流共母线连接。可单独查看电池簇和辅助系统结构，场景不模拟消防热管理。',{chemistry:'LFP',formFactor:'container'}),
   n('generation-pcs','独立双向 PCS','pcs',[-.2,1.1,-2],[1.1,2.2,.9],pcsNote,{asset:pcsAsset}),
   n('generation-lv-switch','储能低压保护','switchgear',[2,1,-2],[.8,2,.7],protection),
   n('generation-transformer','储能单元变压器 · LV / MV','transformer',[5.4,1.4,-2],[3.2,2.8,2.3],transformerNote+' 这不是既有升压站的主变。',{asset:transformerAsset}),
   n('generation-mv-feeder','储能中压馈线间隔','switchgear',[5.4,1.3,3],[1,2.6,.9],protection+' 既有间隔可用性未确认。'),
   n('existing-collector','既有场站中压汇集母线','bus',[-1.3,.85,3],[2.2,1.7,.85],'储能接入既有交流汇集点；其他发电支路在本图省略，不据此判断母线容量或保护协调。'),
   n('generation-meter','储能支路计量功能边界','meter',[1.8,.9,3],[.9,1.8,.7],meter+' 此处为边界说明，不等同上网关口计量的真实位置。'),
   n('existing-station-grid','既有场站接入点 · 电网等值','grid',[-4.3,1.4,3],[1.3,2.8,1.2],'图止于既有场站中压接入边界，边界外等值包含既有主变、外送线路与电网，不在本图重建。')
  ],[
   e('generation-battery','generation-pcs','dc','独立储能电池 DC 双极'),
   e('generation-pcs','generation-lv-switch','lv3','PCS 三相低压交流'),
   e('generation-lv-switch','generation-transformer','lv3','储能单元变压器低压侧'),
   e('generation-transformer','generation-mv-feeder','mv3','储能支路中压侧'),
   e('generation-mv-feeder','generation-meter','mv3','储能专属支路计量'),
   e('generation-meter','existing-collector','mv3','计量后接入既有中压汇集母线'),
   e('existing-collector','existing-station-grid','mv3','既有场站接入边界 · 双向交换','grid')
  ]);
}
export const storageScenes=[home(),commercialCabinet(),commercialContainer(),gridForming(),generationSide()];
