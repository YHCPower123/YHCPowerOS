const scope='原创教学几何，不对应厂家产品、额定参数、真实针脚或工程安装';
const port=(id,name,domain,polarity=null)=>({id,name,node:'PORT_'+id,faceNode:'Terminal_face_'+id,domain,polarity,normalAsset:[0,0,1],direction:domain==='DC'||domain==='AC_BUNDLE'?'bidirectional':'unspecified',ratedVoltage:null,ratedCurrent:null,pinoutVerified:false,engineeringApproved:false,source:'generated-teaching-interface'});
export const assets=[
{id:'storage-pcs',name:'双向储能PCS',exteriorUrl:'pcs-exterior.glb',interiorUrl:'pcs-interior.glb',preview:'pcs-exterior.png',interiorPreview:'pcs-interior.png',scope,parts:[
{id:'body',name:'机柜与底座',prefixes:['PCS_left','PCS_right','PCS_back','PCS_top','PCS_bottom','PCS_plinth','PCS_port_panel'],layer:'exterior'},
{id:'door',name:'前门与操作界面',prefixes:['PCS_door','PCS_teal','PCS_display','PCS_label','PCS_bidirectional','PCS_handle','PCS_louvre'],layer:'exterior'},
{id:'dc-link',name:'直流母线电容与铜排',prefixes:['DC_bus','Capacitor'],layer:'interior'},
{id:'power-bridge',name:'功率半导体桥与散热器',prefixes:['Power_bridge','Bridge_'],layer:'interior'},
{id:'filter',name:'滤波磁性器件与绕组',prefixes:['Filter_'],layer:'interior'},
{id:'control',name:'控制PCB',prefixes:['Control_','Controller_'],layer:'interior'},
{id:'cooling',name:'风扇与轴',prefixes:['Fan_'],layer:'interior'},
{id:'support',name:'背板、层板与托架',prefixes:['PCS_internal','PCS_shelf','Shelf_bracket','Backplate_mount'],layer:'interior'}],
ports:[port('pcs-dc-positive','储能直流正端','DC','positive'),port('pcs-dc-negative','储能直流负端','DC','negative'),port('pcs-ac','交流束接口','AC_BUNDLE'),port('pcs-pe','保护导体示意接口','PE'),port('pcs-comm','控制通信接口','COMM')],
knowledge:{id:'storage.pcs',summary:'PCS承担电池直流侧与交流侧之间的双向功率转换。充电示意为AC→DC，放电示意为DC→AC；模型中的箭头仅讲解方向，不代表潮流计算。内部电容、功率桥和滤波器用于解释一般组成，并非厂家原理图。器件数量仅为讲解布局，不据此推定相数、桥臂连接或实际电气拓扑。',charge:['AC_BUNDLE','conversion','DC'],discharge:['DC','conversion','AC_BUNDLE'],notClaimed:['并离网能力','黑启动','备电','三相针脚分配','保护配置','额定参数','隔离与绝缘合格']}},
{id:'storage-ems',name:'EMS能量管理控制箱',exteriorUrl:'ems-controller.glb',preview:'ems-controller.png',scope,parts:[{id:'housing',name:'箱体与交互面板',prefixes:['EMS_'],layer:'exterior'}],ports:[port('ems-comm','调度通信示意','COMM'),port('ems-aux','辅助供电示意','AUX')],knowledge:{id:'storage.ems',summary:'EMS协调系统级运行策略与功率指令；不是电池保护器，也不直接承担主功率转换。通信协议和实际接线待产品确认。'}},
{id:'storage-bms',name:'BMS采样控制件',exteriorUrl:'bms-controller.glb',preview:'bms-controller.png',scope,parts:[{id:'base',name:'支承底座与立柱',prefixes:['BMS_base','BMS_standoff'],layer:'exterior'},{id:'board',name:'采样PCB与连接器',prefixes:['BMS_PCB','BMS_monitor','BMS_terminal'],layer:'exterior'}],ports:[port('bms-comm','BMS通信示意','COMM'),port('bms-sense','电芯采样示意束','SENSE')],knowledge:{id:'storage.bms',summary:'BMS关注电池电压、温度与状态等监测及保护协同；采样束和通信线不能等同主功率线。外观仅为控制件示意，不承诺具体采样通道、电池串并数或保护功能。'}}
];
export const sources=[
{id:'EMA-ESS-2020',title:'EMA Handbook for Energy Storage Systems',url:'https://www.ema.gov.sg/content/dam/corporate/resources/educational-materials/handbook/handbook-pdfs/english/EMA-Resources-Educational-Materials-Handbook-Energy-Storage-Systems-20201022.pdf',scope:'一般BESS子系统职责；不作为本模型接线与机械尺寸依据'},
{id:'Delta-ESS',title:'Delta Energy Storage Systems',url:'https://www.delta-singapore.com/en-SG/products/Energy-Storage-Systems/ALL/',scope:'双向功率调节及站点控制的一般系统说明；未复制厂家几何、电路或额定值'}
];
