// Functional teaching diagrams, not installation drawings or a charging simulation.
export const chargeScenes = [
  {
    id: 'charge-ac', title: '交流慢充 · 转换发生在车内', group: 'charging',
    summary: '交流供电经 EVSE 进入车辆，由车载充电机 OBC 转为直流，再给动力电池充电。交流桩本身不是大功率整流器。',
    note: '车载充电机与电池为从车辆中拆出的教学节点，不是停车位旁另装两台设备。功率取决于供电、EVSE、车辆 OBC 与电池允许值；此处不指定额定功率或标准针脚。普通交流充电不因此具备反送电能力。',
    nodes: [
      {id:'grid', label:'低压交流供电', kind:'grid', position:[-8,-3], size:2.4, note:'公用配电到站边界，额定和接入条件由具体项目确认。'},
      {id:'protection', label:'充电专用配电 / 保护', kind:'switchgear', position:[-4,-3], size:2, note:'过流、漏电及接地等为功能位置示意，不给出设计整定。'},
      {id:'evse', label:'交流慢充 EVSE', kind:'ac-evse', position:[0,-3], size:2, note:'控制供电接触器与安全握手；输出仍为交流。枪缆为外观示意，协议与针脚未定义。'},
      {id:'obc', label:'车载充电机 OBC', kind:'obc', position:[5,-3], size:2.2, note:'位于车内，将交流变为适合电池的受控直流；独立展示便于识别转换位置。'},
      {id:'battery', label:'车辆动力电池', kind:'ev-battery', position:[9,1], size:3, note:'受 BMS 管理的车载电池包；不等同于场站储能。'},
      {id:'vehicle', label:'电动汽车 · 车内组件归属', kind:'ev', position:[3,4], size:4.3, note:'OBC 和动力电池属于本车；虚线为集成关系，不是第二条输电回路。'}
    ],
    edges: [
      {from:'grid',to:'protection',type:'ac',label:'低压交流',direction:'forward',inactiveIn:['idle']},
      {from:'protection',to:'evse',type:'ac',label:'受保护交流支路',direction:'forward',inactiveIn:['idle']},
      {from:'evse',to:'obc',type:'ac',label:'交流枪缆 → 车辆入口',direction:'forward',inactiveIn:['idle']},
      {from:'obc',to:'battery',type:'dc',label:'车内 AC/DC 转换后充电',direction:'forward',inactiveIn:['idle']},
      {from:'vehicle',to:'obc',type:'integrated',label:'车载充电机属于车辆'},
      {from:'vehicle',to:'battery',type:'integrated',label:'动力电池属于车辆'}
    ],
    modes: [
      {id:'charge',label:'交流充电',note:'显示交流到 OBC、再到直流电池的能量方向；不表示实际设备已通电。'},
      {id:'idle',label:'待机 / 未充电',note:'保留设备与所属关系，充电能量路径不激活；不等于检修隔离。'}
    ]
  },
  {
    id:'charge-depot', title:'工商业充电场站 · 直流快充与选配 V2G', group:'charging',
    summary:'站外交流在功率柜中整流，经直流终端送入车辆。选配双向 V2G 支路可在授权调度下支撑站内负荷，普通快充支路保持单向。',
    note:'这是分体式直流充电场站示意，一体式快充会把功率模块与终端合在同一设备。V2G 必须同时具备双向充放电设备、兼容车辆、通信、保护与接入许可；不能由普通充电枪或所有电动汽车直接实现。支撑模式只演示降低站内净负荷，不假定对公用电网反送，更不表示离网或备电能力。',
    nodes:[
      {id:'grid',label:'公用交流电网',kind:'grid',position:[-9,-4],size:2.5,note:'仅表达接入边界；按具体容量确定电压等级与接入方案。'},
      {id:'transformer',label:'场站配电变压器',kind:'transformer',position:[-5,-4],size:2.3,note:'中压接入场站的示例；已具备合适低压电源的小场站可能不单独设置。'},
      {id:'bus',label:'低压配电母线 / 开关柜',kind:'switchgear',position:[0,-4],size:2.4,note:'充电功率柜、V2G 与站内负荷为并联支路；不是串联设备。'},
      {id:'rectifier',label:'直流整流功率柜',kind:'charge-cabinet',position:[5,-4],size:2.2,note:'交流输入，模块化 AC/DC 整流和功率分配；普通单向功率柜不能反送。'},
      {id:'dispenser',label:'直流快充终端',kind:'charger',position:[9,-4],size:2.1,note:'HMI、计量/控制、充电枪与缆线；本分体式终端不再重复表达主整流功能。'},
      {id:'fast-ev',label:'直流充电车辆',kind:'ev',position:[13,-4],size:3.5,note:'直流通过车辆充电接触器等进入动力电池，绕过车载 OBC 的 AC/DC 环节；BMS 负责请求与限值。'},
      {id:'v2g',label:'选配双向 V2G 充放电机',kind:'v2g',position:[5,2],size:2.3,note:'专门支持双向 AC/DC 的设备，且车辆必须兼容。不是普通充电终端的默认能力。'},
      {id:'v2g-ev',label:'支持 V2G 的车辆',kind:'ev',position:[10,2],size:3.5,note:'须获得车主授权并满足 SOC、离场需求和电池限制；此处仅为一辆兼容车辆的示例。'},
      {id:'site-load',label:'场站照明 / 办公等负荷',kind:'commercial',position:[-5,3],size:3,note:'一直与低压母线并联。V2G 支撑可减少购电，仍需电网补足差额，不凭示意图判断能量平衡。'},
      {id:'ems',label:'场站能量管理 EMS',kind:'charge-ems',position:[0,7],size:1.8,note:'仅传递限功率、调度和状态信号；数据线不运送电能。需电网侧功率反馈与防反送策略。'}
    ],
    edges:[
      {from:'grid',to:'transformer',type:'ac',label:'场站交流接入',direction:'forward'},
      {from:'transformer',to:'bus',type:'ac',label:'低压配电',direction:'forward'},
      {from:'bus',to:'rectifier',type:'ac',label:'功率柜交流输入',direction:'forward',inactiveIn:['support']},
      {from:'rectifier',to:'dispenser',type:'dc',label:'受控直流母线',direction:'forward',inactiveIn:['support']},
      {from:'dispenser',to:'fast-ev',type:'dc',label:'直流枪缆 → 车辆电池',direction:'forward',inactiveIn:['support']},
      {from:'bus',to:'v2g',type:'ac',label:'双向设备交流侧',direction:'forward',inactiveIn:['fast'],reverseIn:['support']},
      {from:'v2g',to:'v2g-ev',type:'dc',label:'兼容车辆双向直流',direction:'forward',inactiveIn:['fast'],reverseIn:['support']},
      {from:'bus',to:'site-load',type:'ac',label:'站内交流用电',direction:'forward'},
      {from:'ems',to:'bus',type:'data',label:'总表功率 / 防反送监测',direction:'both'},
      {from:'ems',to:'rectifier',type:'data',label:'场站充电功率限值',direction:'both'},
      {from:'ems',to:'v2g',type:'data',label:'授权调度 / SOC 状态',direction:'both',inactiveIn:['fast']}
    ],
    modes:[
      {id:'fast',label:'普通直流快充',note:'仅普通快充支路工作，选配 V2G 支路不激活；站内负荷由电网供电。'},
      {id:'v2g-charge',label:'选配 V2G 车辆充电',note:'V2G 装置处于充电方向；普通快充可同时充电，实际功率须受站端容量约束。'},
      {id:'support',label:'V2G 支撑站内负荷',note:'示意暂停普通快充，兼容车辆经双向设备向低压母线放电以支撑站内负荷；电网补足差额，不演示向电网反送。'}
    ]
  }
];
