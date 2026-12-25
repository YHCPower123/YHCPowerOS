const reference={title:'美国能源部 · 风机组成与风电场升压功能',url:'https://www.energy.gov/cmei/systems/explore-wind-turbine-text-version'};
export const windScenes=[{
 id:'wind-farm',title:'风电场 · 机组汇集与升压送出',group:'wind',
 summary:'两台三叶片风机分别经塔底交流接口、单元箱变汇入集电系统，再经站级升压送出。',
 note:'中性教学场景，不按可见叶片尺寸推算装机容量或发电量。机组内部发电机与变流环节合并表达；外部线从塔底接口引出，不把机舱机械主轴画成悬空电缆。交流单线表示回路束，不是单相制或实际接线、净距、保护整定与并网方案。低压、中压和送出侧仅表相对层级，未指定额定值。',
 references:[reference,{title:'美国能源部 · 风力发电原理',url:'https://www.energy.gov/cmei/systems/how-do-wind-turbines-work'}],
 nodes:[
  {id:'wind-1',label:'风力发电机组 1',kind:'wind',position:[-5,-5],size:5,note:'锥形塔筒与三叶片转子；机组交流由塔内路径到塔底接口，内部变流与控制未展开。'},
  {id:'wind-2',label:'风力发电机组 2',kind:'wind',position:[5,-5],size:5,note:'独立机组支路，经塔底电气接口到本机单元箱变；不以展示间距代替尾流与安全校核。'},
  {id:'unit-transformer-1',label:'机组 1 单元箱变',kind:'transformer',position:[-5,1],note:'将本机交流升压至集电层级的功能示意。'},
  {id:'unit-transformer-2',label:'机组 2 单元箱变',kind:'transformer',position:[5,1],note:'另一独立支路，不串联两台机组。'},
  {id:'collector',label:'风电场集电开关柜',kind:'switchgear',position:[0,5],note:'汇集两路中压支路；实际保护及电缆敷设未设计。'},
  {id:'station-transformer',label:'升压站主变',kind:'transformer',position:[0,9],note:'区别于机组单元箱变，承担站级升压送出。'},
  {id:'export-switch',label:'送出开关 / 计量功能间隔',kind:'switchgear',position:[0,13],note:'一次送出开关与CT/PT采样位置的概念间隔；电能表是二次设备，不串入高压主回路。'},
  {id:'grid',label:'公用电网送出边界',kind:'grid',position:[0,17],note:'只到接入边界，不代表具体项目获准并网。'}
 ],
 edges:[
  {from:'wind-1',to:'unit-transformer-1',type:'ac',label:'塔底交流输出 · 机组 1',direction:'forward',inactiveIn:['stopped']},
  {from:'wind-2',to:'unit-transformer-2',type:'ac',label:'塔底交流输出 · 机组 2',direction:'forward',inactiveIn:['stopped']},
  {from:'unit-transformer-1',to:'collector',type:'ac',label:'独立中压集电支路 1',direction:'forward',inactiveIn:['stopped']},
  {from:'unit-transformer-2',to:'collector',type:'ac',label:'独立中压集电支路 2',direction:'forward',inactiveIn:['stopped']},
  {from:'collector',to:'station-transformer',type:'ac',label:'集电母线至主变',direction:'forward',inactiveIn:['stopped']},
  {from:'station-transformer',to:'export-switch',type:'ac',label:'主变升压后送出',direction:'forward',inactiveIn:['stopped']},
  {from:'export-switch',to:'grid',type:'ac',label:'电网送出边界',direction:'forward',inactiveIn:['stopped']}
 ],
 modes:[{id:'generation',label:'风电出力与送出示意',note:'仅展示能量方向，不产生实时功率或调度指令。'},{id:'stopped',label:'停机示意',note:'停止转子及发电流向，不表示已执行设备停机、隔离或安全操作。'}]
}];
