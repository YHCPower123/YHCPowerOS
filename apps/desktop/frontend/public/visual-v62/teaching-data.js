/** Shared teaching semantics, not a manufacturer netlist or engineering drawing. */
export const teachingData = {
 version:'V5', scope:'通用教学示意，非厂家电路或工程接线图', manufacturerVerified:false,
 connections:[
  {from:'M1/+',to:'M2/−',color:'#9676bb'},
  {from:'M2/+',to:'M3/−',color:'#9676bb'},
  {from:'M3/+',to:'INV/DC+',color:'#cc5144'},
  {from:'INV/DC−',to:'M1/−',color:'#26313e'},
  {from:'INV/AC',to:'用户交流母线',color:'#168ed0'}
 ],
 internalParts:[
  {id:'1',name:'直流端子 / 熔断保护示意'},
  {id:'2',name:'电感 / DC-DC功率级示意'},
  {id:'3',name:'直流母线电容组'},
  {id:'4',name:'功率半导体 / 散热组件'},
  {id:'5',name:'控制板 / 采样与驱动示意'},
  {id:'6',name:'交流滤波 / 继电器示意'}
 ],
 omitted:['实际厂家拓扑、元器件型号与引脚定义待补齐','保护接地、保护配合、并网开关与计量待补齐','电压电流、启动电压、线径及端子规格未校核'],
 electricalSizingValidated:false, capacityWriteback:false
};
