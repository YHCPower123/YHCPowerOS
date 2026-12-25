import {depositionCatalog,depositionSources} from './deposition-catalog.js';
import {extraChainCatalog} from './chain-extra-catalog.js';
/** V14: geometry-backed teaching vocabulary. Process links are NOT electrical wiring.
 * Units/proportions are illustrative. No manufacturer process, internal mechanism or certified recipe is inferred.
 */
export const sources=[
 {id:'doe-manufacturing',title:'DOE · Solar Photovoltaic Manufacturing Basics',url:'https://www.energy.gov/cmei/systems/solar-photovoltaic-manufacturing-basics',checkedAt:'2026-11-18',scope:'晶硅主链、辅材叠层及组件封装的一般科普；不支持本模型尺寸、工艺参数或设备性能。'},
 {id:'doe-crystalline',title:'DOE · Crystalline Silicon Photovoltaics Research',url:'https://www.energy.gov/cmei/systems/crystalline-silicon-photovoltaics-research',checkedAt:'2026-11-18',scope:'材料、硅片、电池、组件的阶段区分；不同电池结构工序不同，不据此指定生产线配方。'}
];
const part=(id,name,match,meaning)=>({id,name,match,meaning});
const face=(id,name,partId,description)=>({id,name,role:'process',partId,description});
const commonCaution='本模型用于识别与科普，不是厂家整机、生产配方、操作规程或设备安全设计；没有工艺温度、压力、速度、产能与良率核验。';
const base=()=>[part('cabinet','机柜与检修外观',['Machine cabinet','Blue skirting','Access door','Door handle','Vent groove'],'外壳、检修门、把手及可见散热槽；未据此建立内部设备。'),part('feet','调平支脚',['Levelling foot'],'机脚几何示意，不推断承载或地基条件。')];
const controls=()=>part('controls','操作台与显示按钮',['Control console','Blue status display','Control button','Console arm'],'仅有外观显示与按钮，未实现真实控制系统。');
function entry(id,name,summary,parts,principle,uses,cautions=[],interfaces=[],sourceIds=['doe-manufacturing']){
 return {id,name,url:'assets/chain/'+id+'.glb',summary,parts,interfaces,knowledge:{principle,uses,cautions:[commonCaution,...cautions],sources:sourceIds},video:{shots:[{id:id+'-overview',title:name+'整体识别',parts:[],note:'先展示整体和名称，明确是教学模型。'},...parts.slice(0,4).map(p=>({id:id+'-'+p.id,title:p.name,parts:[p.id],note:p.meaning}))]}};
}
export const chainCatalog=[
 entry('polysilicon','多晶硅料','七块不规则硅料外观示意，不代表矿石。',[part('chunks','硅料块',['Irregular silicon chunk'],'多块独立低面数几何；外形与颜色不能证明纯度。')],'高纯硅是晶硅制造的原料。',['原料识别','与硅棒、硅片对比'],['硅矿、冶炼和提纯设备未建模；不能把硅料块叫作原矿。'],[face('feedstock','原料流语义','chunks','表示后续原料使用，不是搬运或投料接口。')]),
 entry('furnace','单晶生长炉示意','可见生长腔、提拉塔、服务柜及操作台。',[...base(),part('chamber','生长腔与法兰',['Crystal growth chamber','Chamber lid','Chamber flange'],'仅显示腔体外形与盖板法兰，坩埚、热场、熔体和气氛系统未建模。'),part('tower','提拉塔',['Pulling tower'],'提拉机构外形示意，未模拟机构运动或生长控制。'),part('services','辅助服务柜',['Services cabinet'],'外观部件，不推断具体气路、电源或冷却系统。'),controls()],'熔硅可经单晶生长形成硅棒。',['设备识别','原料到晶体阶段讲解'],['不是熔炼炉与单晶炉的通用实物替代；未展示炉内真实结构。'],[face('growth-zone','晶体生长阶段','chamber','工艺语义标注，不是可见实物上下料口。'),face('pulling','提拉阶段','tower','仅表达过程概念，不能从模型推导行程。')]),
 entry('ingot','单晶硅棒','修复版单网格硅棒，一端带示意锥形生长端。',[part('body','硅棒与示意生长端',['Single-crystal ingot with illustrative tapered growth end'],'整个硅棒为一个网格，尖端不能单独隐藏；尺寸和端部形状非产品标准。')],'单晶硅棒经后续加工用于切片。',['材料形态对比','切片前工件识别'],['采用已有V3修复资产；不是已经截断、开方或磨削完成的标准硅棒。'],[face('workpiece','切片前工件','body','工序关联语义，未定义夹持面或机床接口。')],['doe-crystalline']),
 entry('wafer-saw','线锯切片设备','切割腔、导轮、简化线网及硅工件。',[...base(),part('chamber','切割腔与视窗框',['Cutting chamber','Viewing-window surround'],'外壳与视窗轮廓；不推断密封或防护级别。'),part('rollers','线网导轮',['Wire guide roller'],'可见导轮，不推断张力、线速或轴系。'),part('wire-web','简化线网',['Schematic wire web'],'有限根几何线示意，不是实际根数、线径或锯缝。'),part('workpiece','硅工件',['Silicon workpiece'],'设备内示意工件，未模拟真实切割变形。'),controls()],'硅棒可由金刚线切成薄片。',['切片工序识别','导轮与线网关系'],['冷却、清洗、张紧及废料处理未建模。'],[face('cutting-zone','切片区域','workpiece','用于讲解工件所在区域，不是操作或夹持指令。')]),
 entry('wafer','硅片','四片薄片错层示意，厚度为便于观察的模型表现。',[part('wafers','硅片',['Thin silicon wafer'],'每片可见几何，但不能用模型厚度当实际产品参数。')],'硅片还需加工才能成为电池片。',['硅片与电池片区分','薄片材料示意'],['不是电池片，不按外观推断掺杂、尺寸制式或品质。'],[face('wafer-input','电池制造原料','wafers','表示后续工艺输入；清洗、制绒等设备缺失。')],['doe-crystalline']),
 entry('cell','电池片','薄基片加金属化表面纹理。',[part('substrate','电池基片',['Single cell substrate'],'薄片外观，未建立真实结区或微观层结构。'),part('metallization','表面金属化纹理',['Cell metallization texture'],'栅线以纹理表现，不是独立金属线网格或可接线端子。')],'电池片收集光生电荷输出电流。',['硅片到电池的区别','电池片表面识别'],['制绒、扩散/沉积、钝化及具体电池技术路线未建模；不宣称PERC、TOPCon或HJT结构。'],[face('cell-output','串焊前电池片','substrate','工艺流语义，不代表焊接位置定义。')],['doe-crystalline']),
 entry('stringer','电池片串焊设备','输送台、示意电池工件、龙门及焊接头。',[...base(),part('conveyor','输送台与辊组',['Conveyor'],'输送外观，不给出节拍或实际传输机构规格。'),part('cells','示意电池工件',['Illustrative cell workpiece'],'数量只用于示意，不能推导真实组件片数。'),part('gantry','龙门支撑',['Gantry column','Gantry crossbeam'],'机械支撑外形；运动副、伺服及限位未建模。'),part('head','焊接头',['Welding head'],'末端外形示意，不代表焊接方式和温度。'),controls()],'电池经互连形成电池串。',['串焊阶段识别','工件与设备关系'],['焊带、助焊剂及真实电连接细节未展开；本页流程箭头不是电路。'],[face('cell-in','电池进入阶段','conveyor','流程语义，不是准确上下料端口。'),face('string-out','互连加工阶段','head','仅说明工序作用，不给出工艺设置。')]),
 entry('glass','光伏前玻璃','一块半透明材料片。',[part('sheet','玻璃片',['Material sheet'],'透明度和厚度是展示设定，非透光率、镀膜或强度参数。')],'玻璃是组件封装的保护材料之一。',['辅材并行支路','叠层讲解'],['不是硅片制造后的下一种产品；应作为辅材汇入叠层。'],[face('glass-input','叠层辅材输入','sheet','独立辅材支路，不与硅片主链串接。')]),
 entry('film','封装胶膜','一块浅色聚合物材料片。',[part('sheet','胶膜片',['Material sheet'],'颜色、厚度仅帮助识别，不代表化学配方。')],'胶膜参与组件层间封装。',['封装辅材','前后胶膜层说明'],['本资产未指定聚合物类别、配方或认证，不能仅凭外观认定为某一种胶膜。'],[face('film-input','叠层辅材输入','sheet','表示辅材输入，不是设备管线。')]),
 entry('backsheet','组件背板','一块浅色背面材料片。',[part('sheet','背板片',['Material sheet'],'外观示意，不推断层数、绝缘等级或耐候寿命。')],'单玻结构可采用聚合物背板。',['单玻背面结构','与后玻璃区别'],['双玻结构的后玻璃是另一种封装选择，不应将背板与后玻璃同时当作必选。'],[face('backsheet-input','单玻叠层辅材输入','sheet','本叠层示例采用背板；双玻分支尚未在产业链模型展开。')]),
 entry('assembly','组件叠层示意','背板、两层胶膜、整片电池层、前玻璃与边框分层展开。',[part('rear','背板层',['Backsheet'],'本例为单玻背板结构。'),part('rear-film','背面封装层',['Rear encapsulant'],'层间距离是爆炸展示距离，非实际厚度。'),part('front-film','正面封装层',['Front encapsulant'],'同属封装辅材，不表示固定化学配方。'),part('glass','前玻璃层',['Front glass'],'保护层示意，未建镀膜或微观纹理。'),part('cells','整片电池层',['Whole cell-layer slab','Cell layer represented by texture'],'电池布局由整片与纹理表达，非逐电池片模型。'),part('frame','铝边框',['Aluminium frame'],'边框为结构识别部件；通常后续装框，本爆炸视图不表示工艺同时完成。')],'电池串与并行辅材汇合形成待封装叠层。',['材料汇合关系','单玻层次讲解'],['当前是爆炸示意，不是完整铺设工装；铝框提前显示只为结构识别。'],[face('laminate-input','待层压叠层','cells','流程接口，不能按爆炸间距认作实际设备装料厚度。')]),
 entry('laminator','层压机（修复版）','开盖层压设备，保留对齐后的铰链和撑杆几何。',[...base(),part('bed','加热床',['Heating bed'],'承载区域外观，不表示真实加热区、压力或温度。'),part('workpiece','床内示意组件',['Whole module in heating bed'],'示例工件尺寸不代表适用规格。'),part('lid','上盖与膜板',['Lid edge stiffener','Lid inner membrane','Raised heated platen','Lid rear hinge leaf'],'上盖为固定打开姿态；内膜不代表真实真空腔设计。'),part('hinge','铰链与固定座',['Lid rear hinge pivot','Fixed rear hinge pedestal','Hinge barrel'],'使用修复后的几何铰接位置，不等于机械载荷验收。'),part('struts','撑杆及连接耳',['Lid strut bracket','Fixed strut bracket','Gas strut cylinder','Gas strut piston','Lower pivot eye','Upper pivot eye'],'可见撑杆位置关系，未模拟气压、行程或可靠性。'),controls()],'叠层通过层压完成封装过程。',['层压设备识别','上盖与铰链讲解'],['已有补丁记录固定开盖55°及铰链/撑杆端点核查；不是本次对全部机械结构重新验收。','不能由模型给出温度、真空、时间或安全操作。'],[face('loading-zone','叠层装载区域','bed','语义区域，非厂家定位基准或操作指示。'),face('laminating','层压工序','lid','只表达工序作用，不等于上盖可在本页安全操作。')]),
 entry('module','成品组件示意','整块组件为单个合并网格，表面使用纹理。',[part('whole','组件整体',['PV module — single mesh with textured face','Cube015','Cube.015'],'不逐片建立电池；内部层和接线盒未在这个产业链资产展开。')],'封装及后续装配得到组件。',['成品识别','转入安装应用'],['边框、密封、接线盒等后续装配在本流程有省略；不能视作完整生产工序清单。'],[face('module-output','安装前组件','whole','产品流语义，不是电气端口定义。')]),
 entry('tester','组件测试设备示意','封闭测试腔、暗门、观察窗与操作台。',[...base(),part('chamber','封闭测试腔',['Enclosed flash-test chamber'],'测试腔外观；光源、传感器和测量电路未建模。'),part('door','暗门与观察窗',['Dark access door','Inspection window'],'外观门窗，不推断遮光等级或互锁功能。'),controls()],'此示意站表达组件检查环节。',['流程末端检验概念','成品与质量检查关系'],['并非完整EL、闪光、绝缘、耐压或认证试验系统；不产生真实检测报告或合格结论。','工序中的检验点可能不止末端一处。'],[face('inspection','检查阶段','chamber','流程语义，不是真实测量接口。')],[])
];
export const chainStages=[
 {id:'raw-materials',name:'硅矿/提纯（未建模）',assetIds:[],inputs:['石英原料'],outputs:['高纯硅原料'],explanation:'上游存在冶炼和提纯等多步骤，本库没有对应矿石或提纯设备模型。'},
 {id:'feedstock',name:'多晶硅原料',assetIds:['polysilicon'],inputs:['高纯硅原料'],outputs:['多晶硅供料'],explanation:'模型展示硅料，不是矿石。'},
 {id:'growth',name:'晶体生长',assetIds:['furnace','ingot'],inputs:['多晶硅供料'],outputs:['单晶硅棒'],explanation:'炉与硅棒分别表达设备和产物，未模拟炉内热场。'},
 {id:'slicing',name:'硅片制备',assetIds:['wafer-saw','wafer'],inputs:['单晶硅棒'],outputs:['薄硅片'],explanation:'切片与工件关系；截断、开方、磨削、清洗等环节未完整建模。'},
 {id:'cell-processing',name:'电池制造（设备未完整建模）',assetIds:['cell'],inputs:['薄硅片'],outputs:['电池片'],explanation:'制绒、掺杂或沉积、钝化、金属化等依技术路线而变；不是把硅片直接换颜色。'},
 {id:'stringing',name:'电池互连',assetIds:['stringer'],inputs:['电池片'],outputs:['电池串'],explanation:'电池串为中间产物，模型工件数量不决定真实串片数。'},
 {id:'auxiliary-materials',name:'并行封装辅材',assetIds:['glass','film','backsheet'],inputs:['独立辅材供应'],outputs:['封装辅材'],explanation:'玻璃、胶膜、背板并行汇入叠层，不是由硅片依次变成；双玻可采用后玻璃替代背板。'},
 {id:'layup',name:'叠层汇合',assetIds:['assembly'],inputs:['电池串','封装辅材'],outputs:['待层压叠层'],explanation:'材料汇合；边框在爆炸图中提前可见，不代表真实生产顺序。'},
 {id:'lamination',name:'层压',assetIds:['laminator'],inputs:['待层压叠层'],outputs:['层压件'],explanation:'层压机示意，不提供工艺配方。'},
 {id:'completion',name:'后续装配/组件',assetIds:['module'],inputs:['层压件'],outputs:['组件成品'],explanation:'装框、接线盒等后续装配未逐项展示。'},
 {id:'inspection',name:'检查示意',assetIds:['tester'],inputs:['组件成品'],outputs:['示意已检查组件'],explanation:'仅标识检查阶段，不输出合格判定；检验也可分布于其他工序。'}
];
export const chainScope={kind:'simplified-manufacturing-process',electricalWiring:false,manufacturerVerified:false,engineeringVerified:false,missingModels:['硅矿/石英','冶炼与提纯设备','电池制程设备','真实焊带互连','完整装框/接线盒装配','双玻后玻璃专用流程'],geometryPatchEvidence:{ingot:{source:'pv_chain_real3d_patch_v3',sha256:'7026f80c3a672c6509d3630fc68e01f0389c203802f8a08f61a75fc8d9bb6f07',singleMeshTaperedEnd:true},laminator:{source:'pv_chain_real3d_patch_v3',sha256:'53b9acd6a32d5be453aa7d4d562d862da5c7316defc4aa9aecb1aaa21b9e7bd4',legacyFixedOpenAngleDegrees:55,legacyHingeErrorM:0,legacyStrutEndpointErrorM:5.21540641784668e-8,scope:'历史补丁核查记录，非本轮全机构验收'}}};

export const chainSources=sources;

// V17 supplements only; unknown process equipment remains explicitly absent.
chainCatalog.push(...extraChainCatalog);
Object.assign(chainStages.find(s=>s.id==='raw-materials'),{name:'石英原料与上游提纯边界',assetIds:['quartz-feedstock'],explanation:'已展示石英原料外观；冶炼、提纯设备与工艺仍缺，不表示直接将矿石变成高纯硅。'});
chainStages.find(s=>s.id==='cell-processing').assetIds.unshift('wafer-wet-bench');
chainStages.find(s=>s.id==='cell-processing').explanation+=' 新增湿法处理台仅为部分表面处理设备教学外观，不代表完整电池生产线。';
Object.assign(chainStages.find(s=>s.id==='completion'),{assetIds:['module-finishing-station','module'],explanation:'新增装框/接线盒静态工位，几何接触和短引线用于讲解；未模拟涂胶、固化、接线盒内部或实际自动装配。'});
chainScope.missingModels=['真实矿山开采','冶炼与提纯设备','扩散/沉积/钝化/金属化等完整电池制程','真实焊带互连','完整自动装框/接线盒内部与固化工序','双玻后玻璃专用流程'];

// V20 generic deposition stage only, not a complete purification factory.
chainCatalog.push(...depositionCatalog);
for(const item of depositionSources)if(!sources.some(s=>s.id===item.id))sources.push(item);
Object.assign(chainStages.find(s=>s.id==='raw-materials'),{name:'石英原料与上游原料制备边界',outputs:['制备后的含硅原料'],explanation:'展示石英原料外观；冶炼、气相原料制备与提纯设备未完整建模，不表示原矿直接进入沉积。'});
chainStages.splice(1,0,{id:'deposition',name:'Siemens多晶硅沉积（通用原理）',assetIds:['siemens-deposition'],inputs:['制备后的含硅原料','硅芯'],outputs:['沉积多晶硅棒'],explanation:'在硅芯上沉积生长的通用结构，外壳/硅芯/沉积层可分组讲解；无气路、电源接线、冷却密封或操作参数，不代表整套提纯线。'});
chainStages.find(s=>s.id==='feedstock').inputs=['沉积多晶硅棒'];
chainStages.find(s=>s.id==='feedstock').explanation+=' 沉积棒后的整理/破碎等供料加工未建模。';
chainScope.missingModels=chainScope.missingModels.map(s=>s==='冶炼与提纯设备'?'冶炼/原料制备/提纯系统（仅沉积阶段已有通用示意）':s);
