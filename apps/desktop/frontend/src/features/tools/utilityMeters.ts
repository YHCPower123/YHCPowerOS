// The first 18 engineering slots remain the v1 gateway layout. MQTT utility
// transmitters occupy three groups of three, in the same order as mapped.py.
export const utilityMeters=[
 {label:'天然气',name:'调压站总表',volume:'Nm³',color:'#ffca73',tags:[
  ['进气流量','Nm³/h','flow','gas'],['锅炉支路','Nm³/h','boiler','boiler'],['管网压力','kPa','pressure','gasKpa']
 ]},
 {label:'压缩空气',name:'空压站总表',volume:'Nm³',color:'#5be4c4',tags:[
  ['供气流量','Nm³/min','flow','air'],['空压机功率','kW','power','compressor'],['母管压力','MPa','pressure','airMPa']
 ]},
 {label:'蒸汽',name:'蒸汽母管表',volume:'kg',color:'#f69eb1',tags:[
  ['供汽流量','kg/h','flow','steam'],['出口温度','℃','temp','temp'],['供汽压力','MPa','pressure','steamMPa']
 ]}
] as const;
export const primaryCount=9+utilityMeters.length;
export const parkWidth=18+utilityMeters.reduce((n,d)=>n+d.tags.length,0);
