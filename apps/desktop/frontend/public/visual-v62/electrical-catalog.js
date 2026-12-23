/** Teaching asset semantics checked against source GLB nodes/build scripts.
 * No manufacturer terminal numbering, rated voltage, phase order or certification inferred.
 */
const caution='仅概念/教学资产，不是厂家接线说明；额定电压、电流、相序、保护、接地、线径和施工条件均未核验。';
const surface=(id,name,type,node,extra={})=>({id,name,type,node,geometryBinding:{kind:'mesh-surface',axis:'y',side:'min'},physicalStatus:'actual-mesh-outlet',sourceEvidence:'existing GLB geometry / source build script',...extra});
const anchor=(id,name,type,node,extra={})=>({id,name,type,node,geometryBinding:{kind:'anchor'},physicalStatus:'conceptual-anchor-not-terminal',sourceEvidence:'GLB ANCHOR extras: conceptual external attachment point, not terminal specification',...extra});
export const electricalCatalog=[
 {id:'dc-combiner',name:'直流汇流箱',url:'assets/dc-combiner.glb',symbolId:null,ports:[
  surface('dc-positive','直流正极接头（源模型标注）','DC+','Cable gland',{domain:'DC',polarityEvidence:'source-label-and-build-script',sourceAnchor:'ANCHOR_dc_positive'}),
  surface('dc-negative','直流负极接头（源模型标注）','DC-','Cable gland.001',{domain:'DC',polarityEvidence:'source-label-and-build-script',sourceAnchor:'ANCHOR_dc_negative'})
 ],knowledge:{summary:'源模型有六个电缆接头及正负标注，本批标定首对接头真实出口。其余输入输出回路和内部汇流结构未建立；不推断设备额定参数。',cautions:[caution,'源概念锚点与接头出口相距约7.5mm，本批用真实接头出口表面绑定替代固定锚点。','端口有正负示意，不代表已确认回路方向或可把两台汇流箱直接并联。']}},
 {id:'inverter',name:'组串逆变器',url:'inverter.glb',symbolId:'converter',ports:[
  surface('dc-1','DC口1（极性待核；可教学分配+）','unknown','Inverter / DC cable tail',{domain:'DC',teachingType:'DC+',requiresTeachingConsent:true,polarityEvidence:'teaching-assignment-not-manufacturer-fact'}),
  surface('dc-2','DC口2（极性待核；可教学分配−）','unknown','Inverter / DC cable tail.001',{domain:'DC',teachingType:'DC-',requiresTeachingConsent:true,polarityEvidence:'teaching-assignment-not-manufacturer-fact'}),
  surface('dc-3','DC口3（极性未定义）','unknown','Inverter / DC cable tail.002',{domain:'DC',polarityEvidence:'unverified'}),
  surface('dc-4','DC口4（极性未定义）','unknown','Inverter / DC cable tail.003',{domain:'DC',polarityEvidence:'unverified'}),
  surface('ac','交流出线束（未分相）','AC','Inverter / AC cable tail',{domain:'AC',polarityEvidence:'source-build-script'}),
  {id:'communication',name:'通信接口外形（协议/针脚待核）',type:'unknown',domain:'COMM',node:'Inverter / Communication port',geometryBinding:{kind:'mesh-center'},physicalStatus:'connector-body-only',sourceEvidence:'source node name, not pinout'}
 ],knowledge:{summary:'源模型DC尾线未逐口给出正负极，默认禁止连线。仅在显式允许教学分配后，将第1/2口用作+/-演示；其他DC口仍保持未知。',cautions:[caution,'AC为整束交流示意，不能从该模型得出L/N/PE或三相端序。','通信外形不是已确认协议或针脚，不允许强配。']}},
 {id:'ac-distribution',name:'交流配电柜',url:'assets/ac-distribution.glb',symbolId:'breaker',symbolScope:'仅用保护器件符号解释功能，非整柜标准图符号',ports:[
  anchor('ac-input','交流输入区域（概念）','AC','ANCHOR_ac_input',{domain:'AC',direction:'input'}),
  anchor('ac-output','交流输出区域（概念）','AC','ANCHOR_ac_output',{domain:'AC',direction:'output'})
 ],knowledge:{summary:'进出区域来自源GLB概念ANCHOR，不存在已确认的实体接头或厂家接线柱。可用于交流束状关系展示，不代表逐芯接线。',cautions:[caution,'没有L/N/PE分立端子证据，不能自动生成相线、中性线及保护接地接线。']}},
 {id:'energy-meter',name:'电能计量表',url:'assets/energy-meter.glb',symbolId:'meter',ports:[
  anchor('measurement','测量概念点（端序未知）','unknown','ANCHOR_measurement',{domain:'AC',polarityEvidence:'unverified-terminal-order'})
 ],knowledge:{summary:'模型有五根尾线，但源资料未给出端子功能；测量ANCHOR不能替代电表端序。未知状态不生成连接。',cautions:[caution,'未确定直入式/互感器式、CT/PT、相制、极性及计量边界，禁止由外观猜测接线。']}},
 {id:'box-transformer',name:'箱式变压器',url:'assets/box-transformer.glb',symbolId:'transformer',ports:[
  anchor('medium-voltage','中压侧接入区域（概念）','AC','ANCHOR_medium_voltage',{domain:'AC',voltageClass:'MV'}),
  anchor('low-voltage','低压侧接入区域（概念）','AC','ANCHOR_low_voltage',{domain:'AC',voltageClass:'LV'})
 ],knowledge:{summary:'MV/LV仅来自源模型侧别命名，不代表已知额定电压、变比或接线组别。接口位置为概念区域，未标定实物端子。',cautions:[caution,'中压/低压侧不可直接外部短接；本批类型检查会拒绝不同侧别。','同为AC不表示具备可直接连接的电压、相制或保护条件。']}}
];
export const getElectricalAsset=id=>electricalCatalog.find(a=>a.id===id);
