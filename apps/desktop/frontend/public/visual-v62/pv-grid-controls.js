/** V43 offline teaching data plane. No transport, protocol, writable setting,
 * live value or executable command belongs here. This never edits power edges.
 */
const ids=new Set(['household-flat','household-tile','commercial-lv','commercial-mv','utility','utility-floating']);
export const pvGridControlSources=Object.freeze([
 {title:'国家能源局 · 分布式光伏管理办法（2025）',url:'https://www.nea.gov.cn/20250123/112c5b199c5f45dd8e7ac93c9f5e4eaf/c.html',scope:'第29条计量及四可；第33–35条调度与外部控制边界。不是固定箱体、协议或接线模板。'},
 {title:'国家能源局 · 官方政策解读',url:'https://www.nea.gov.cn/20250123/d38e5436b4d04159863ddbc10a6ede10/c.html',scope:'差异化接入及调控能力背景；具体实现服从项目接入方案和调管关系。'},
 {title:'商务部官方转载 · 办法全文',url:'https://policy.mofcom.gov.cn/claw/clawContent.shtml?id=101798',scope:'用于交叉核对上述条款；不把本教学架构认作合规证明。'}
]);
const first=(scene,predicate,fallbacks=[])=>scene.nodes.find(predicate)??fallbacks.map(id=>scene.nodes.find(n=>n.id===id)).find(Boolean);

export function buildPvGridControls(scene,options={}){
 if(!scene||!ids.has(scene.id)||scene.domain==='storage'||!Array.isArray(scene.nodes))throw Error('仅支持六个既有光伏场景');
 if(options===null||typeof options!=='object')throw Error('控制示意选项无效');
 const antiExport=options.antiExport??false,dispatchPath=options.dispatchPath??'direct';
 if(typeof antiExport!=='boolean')throw Error('防逆流必须为布尔选项');
 if(!['direct','aggregator'].includes(dispatchPath))throw Error('调管路径无效');
 const inverters=scene.nodes.filter(n=>n.kind==='inverter');
 if(!inverters.length||inverters.some(n=>typeof n.id!=='string')||new Set(scene.nodes.map(n=>n.id)).size!==scene.nodes.length)throw Error('逆变器或场景标识无效');
 const category=scene.id.startsWith('household')?'household':scene.id.startsWith('commercial')?'commercial':'utility',utility=category==='utility',household=category==='household';
 const generation=first(scene,n=>n.measurementRole==='generation',['pv-generation-meter','pv-meter']);
 const settlement=first(scene,n=>['settlement','export-settlement'].includes(n.measurementRole),['meter','grid-meter','export-meter']);
 const connection=first(scene,n=>n.controlRole==='pcc-reference'||n.measurementRole==='pcc-boundary',utility?['grid-boundary','export-meter']:['meter','grid-meter']);
 const sourceIds=scene.nodes.map(n=>n.id),nodes=[],edges=[];
 function node(id,role,label,note,extra={}){const n={id,role,label,note,sourceId:null,relatedSourceIds:[],...extra};nodes.push(n);return n;}
 function edge(from,to,type,direction,label,extra={}){edges.push({id:'controls-edge-'+(edges.length+1),from,to,type,direction,label,executable:false,...extra});}
 for(const inv of inverters)node('controls-inverter-'+inv.id,'inverter',inv.label||'并网逆变器','上送设备状态与测量；接收经本地校核的授权调节意图。这里只画职责，不提供寄存器、报文、端口或操作命令。',{sourceId:inv.id,relatedSourceIds:[inv.id]});
 const refs=utility?['control-building'].filter(id=>sourceIds.includes(id)):inverters.map(n=>n.id);
 const placementRefs=category==='commercial'&&sourceIds.includes('pv-grid-cabinet')?['pv-grid-cabinet']:refs;
 const local=node('controls-local','local-gateway',utility?'站级监控 / 数据网关':category==='household'?'逆变器采集 / 本地接入功能':'本地采集 / 协调功能',utility?'集中式采用站级监控与数据网关的代表架构，实际远动、功率控制及保护系统需独立设计；不是缩小版户用四可箱。':category==='household'?'可由兼容逆变器和采集器实现，也可按接入要求组合；功能不等于必须另设一台独立四可柜。':'兼容采集器或现场网关的代表方案；是否另设柜体、由谁提供以及通信方式均待项目核定。',{
  form:utility?'station-gateway':category==='household'?'integrated-collector':'local-gateway',independentCabinetRequired:false,
  relatedSourceIds:refs,placement:{referenceIds:placementRefs,notSurveyed:true}
 });
 for(const inv of nodes.filter(n=>n.role==='inverter'))edge(inv.id,local.id,'authorized-data','both','状态 / 测量 ↔ 经授权的调节意图',{authorization:'required'});
 const sensing=node('controls-sensing','connection-sensing',household?'净交换测量 · 位置参照':'公共网连接点 · 独立测量功能',household?'参照既有结算表所在的公共网交换位置，不新增电表或取样箱，也不声称结算位置等于确权连接点。公共电网接入边界由一次图的电网节点单独表示。日常运行遥测可来自逆变器/采集功能；若需边界净交换测量，另核取样设备、数据权限与时效，不默认读取结算表。':'引用用户/电站与公共电网净交换的测量位置，不是光伏支路发电量。测量链、方向与响应另核；不假定可直接读取结算表来闭环。',{
  sourceId:connection?.id??null,relatedSourceIds:connection?[connection.id]:[],isSettlementMeter:false,placementReferenceOnly:true,
  ...(household?{presentation:'contextual-reference',hardwareSpecified:false,independentCabinetRequired:false,electricalBoundarySourceId:scene.nodes.find(n=>n.kind==='grid')?.id??null}:{} )
 });
 node('controls-generation-meter','generation-meter','发电量计量 · 独立用途',generation?'引用发电量计量位置；不同于逆变器估算值，也不同于结算电量。计量接线和数据授权未展开。':'本场景未展开独立发电量计量位置；不拿逆变器估算值或送出计量代替。',{
  sourceId:generation?.id??null,relatedSourceIds:generation?[generation.id]:[],status:generation?'scene-reference':'not-expanded',readAccessAssumed:false
 });
 node('controls-settlement-meter','settlement-meter',utility?'送出计量 · 结算边界待核':household?'用户双向结算表':'购售 / 上网计量 · 边界待核','一次位置或 CT/PT 计量间隔的引用，不是把小电表串入高压。计量用途、产权与结算边界需核定；本图未赋予实时控制数据权限。',{
  sourceId:settlement?.id??null,relatedSourceIds:settlement?[settlement.id]:[],status:settlement?'scene-reference':'not-expanded',readAccessAssumed:false
 });
 if(antiExport){
  const limiter=node('controls-anti-export','anti-export','按需本地防逆流功能','仅在已确定的自用或限送出方案中启用。根据公共网连接点的净交换测量协调光伏出力；不能替代反孤岛、继电保护或调度。失效处置须另行设计。',{
   required:false,integratedPossible:true,relatedSourceIds:connection?[connection.id]:[],placement:{referenceIds:placementRefs,notSurveyed:true}
  });
  edge(sensing.id,limiter.id,'measurement','forward','净交换测量（非结算权限）');
  edge(limiter.id,local.id,'local-feedback','forward','本地限送出协调 · 示意');
 }else if(!household)edge(sensing.id,local.id,'measurement','forward','连接点状态 / 测量（链路待核）');
 const dispatch=node('controls-dispatch','dispatch','电网调度 / 调管平台','只代表依项目调管关系确定的授权平台，不表示本页已接入。安全边界、信息交换、许可和验收均未实现。');
 let peer=dispatch;
 if(dispatchPath==='aggregator')peer=node('controls-aggregator','authorized-aggregator','被授权聚合平台','仅示意依据授权、协议与调管关系成立的聚合通道；普通运维云不因能看数据就获得调度或外控权。');
 edge(local.id,peer.id,'authorized-data','both','测量 / 状态 ↔ 授权调控意图',{authorization:'required'});
 if(peer!==dispatch)edge(peer.id,dispatch.id,'authorized-data','both','聚合状态 ↔ 授权调管关系',{authorization:'required'});
 const om=node('controls-enterprise-om','enterprise-om','企业运维平台 · 只读示意','仅画经数据授权后的状态与告警展示；与调度/聚合职能分开。本图没有运维云到调度平台或设备的控制通道。',{readOnly:true});
 edge(local.id,om.id,'telemetry','forward','按数据权限上传 · 不含外控');
 const protections=scene.nodes.filter(n=>n.controlRole==='pv-trip-interface');
 const candidates=protections.length?protections:scene.nodes.filter(n=>utility?['main-mv-switch','export-switch'].includes(n.id):['ac-protection','grid-interface','pv-mv-protection','pv-lv-protection'].includes(n.id));
 const protectionRefs=candidates.map(n=>({id:'physical-protection-'+n.id,sourceId:n.id,label:n.label||n.id,role:'physical-protection',remoteOperationAssumed:false}));
 return {
  domain:'pv-controls',sceneId:scene.id,title:(scene.title||scene.id)+' · 四可 / 监控关系',category,offlineOnly:true,simulationWriteback:false,
  options:{antiExport,dispatchPath},nodes,edges,protectionRefs,sources:pvGridControlSources.map(s=>({...s})),
  capabilities:[{id:'observe',label:'可观',note:'呈现可用状态，不捏造实时遥信。'},{id:'measure',label:'可测',note:'测量来源、用途与位置分开。'},{id:'adjust',label:'可调',note:'仅示意授权调节职责，不执行设定。'},{id:'control',label:'可控',note:'只按调管关系讨论控制边界。'}],
  policy:{distributedRuleApplies:!utility,clauses:[29,33,34,35],note:utility?'所引文件针对分布式光伏，不直接证明集中式配置要求。此页是站级数据架构示意，集中式适用规范和接入协议另核。':'参考 2025 年分布式光伏管理要求。四可是一组能力，不等于全国统一指定硬件箱体或本页已满足并网验收。'},
  notes:['离线教学：没有真实数据、网络连接、协议、凭据或可执行指令，不控制一次设备。','一次保护、计量、数据采集与本地功率协调职责不同；通信线不是电能通道。','默认不启用防逆流。选择示意只改变图解，不改变上网模式、保护整定或项目测算。']
 };
}
