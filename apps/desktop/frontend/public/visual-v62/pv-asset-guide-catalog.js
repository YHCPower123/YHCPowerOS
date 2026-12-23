import {foundationCatalog} from './foundation-catalog.js';
import {environmentCatalog} from './environment-catalog.js';
import {electricalCatalog} from './electrical-catalog.js';
import {assetGuideHashes} from './pv-asset-guide-source-records.js';
export const guideGroups=[
 {id:'mount',label:'支架与屋面接口',intro:'先分清配重、锁边夹持、地面支承、转动机构与浮体。外观相近，不代表安装方式可互换。'},
 {id:'site',label:'屋顶与场地底座',intro:'建筑、屋面片段、地形与水域是布置背景。可看见的面积，不等于工程可安装面积。'},
 {id:'product',label:'单个产品与电气接口',intro:'把真实几何出口、概念接入区与未知针脚分开看。没有证据的相线、极性和 PE 端子不补画。'}
];
const mechanism={
 'flat-mount':'低位导轨＋短支腿＋配重基础；不是穿屋面固定。',
 'tilt-mount':'前后支腿高差、斜梁和斜撑形成倾角；配重与安装面另行核验。',
 'slope-mount':'兼容直立锁边的金属屋面夹持；不是瓦钩，也不是所有彩钢瓦通用夹具。',
 'industrial-roof':'双坡金属屋面片段、锁边、梁与排水构件；不是整栋厂房。',
 'ground-mount':'地面支架、立柱底板和基础块；模型不证明打桩深度或抗拔能力。',
 'tracker-concept':'轴承座、扭矩管及驱动电机外形组成跟踪概念；本页不做跟踪控制或收益计算。',
 'floating-mount':'浮筒承托与轨道支撑；不等于锚固系泊、水位适应及浮力稳定已完成。',
 'flat-building':'平屋面建筑体量与围护；屋面承载、防水和维护通道尚未核定。',
 'pitched-building':'双坡建筑体量；坡度和外包络来自数字资产，不是项目勘测。',
 'rural-house':'瓦屋面住宅外观；本批未提供已核验瓦钩，不拿锁边夹具替代瓦钩。',
 'terrain':'地面起伏参考；不是有地理坐标和土工参数的测绘地形。',
 'water':'静态水域表面；不模拟波浪、水位、锚固或浮体运动。',
 'dc-combiner':'源模型首对接头带 DC＋/− 标注；仅出口几何可定位，内部汇流及回路方向未建立。',
 'inverter':'直流转交流的单品外观；DC 尾线逐口极性未知，AC 是未分相线束，通信外形非功率端口。',
 'ac-distribution':'交流进出区域是源模型概念锚点；不是已知 L/N/PE 或三相接线柱。',
 'energy-meter':'计量表外形与测量概念点；不能凭五根尾线推测端序、CT/PT 或计量方案。',
 'box-transformer':'箱体外观与 MV/LV 接入区域；不凭外观确定变比、相制或接线组别。',
 'module':'连续组件板面与边框外观；当前 GLB 未拆出可核验正负接头，不能从板面猜测针脚。'
};
const commonScope='只读模型导览，不编辑屋顶、不改变原资产、不回写项目或测算。尺寸是 GLB 数字包络，非实物测量、厂家规格或工程认证。';
const normalized=(entry,group,catalog,legacyHref)=>({
 id:entry.id,name:entry.name,url:entry.url,group,
 mechanism:mechanism[entry.id],summary:entry.summary||entry.knowledge?.summary||'',scope:commonScope+' '+(entry.id==='slope-mount'?'锁边夹具不得套用瓦屋面。':''),
 parts:entry.parts||[],interfaces:entry.interfaces||[],ports:entry.ports||[],
 cautions:entry.knowledge?.cautions||[],principle:entry.knowledge?.principle||entry.knowledge?.summary||'',
 provenance:{catalog,recordId:entry.id,sha256:assetGuideHashes[entry.url],basis:'既有数字资产与语义目录；文件指纹只证明当前文件版本，不证明厂家参数。'},
 legacyHref,legacyLabel:catalog==='electrical-catalog.js'?'打开原电气端口实验（可另选设备）':catalog==='foundation-catalog.js'?'打开原支架查看器（可另选元素）':'打开原场地查看器（可另选元素）'
});
export const assetGuide=[
 ...foundationCatalog.map(e=>normalized(e,e.id==='industrial-roof'?'site':'mount','foundation-catalog.js','foundations.html')),
 ...environmentCatalog.map(e=>normalized(e,['ground-mount','tracker-concept','floating-mount'].includes(e.id)?'mount':'site','environment-catalog.js','environment.html')),
 normalized({id:'module',name:'光伏组件外观',url:'module.glb',parts:[{id:'laminate-frame',name:'连续板面与边框',match:['PV continuous laminate and frame'],meaning:'当前源 GLB 的整体可视网格，未拆出正负接头。'}],knowledge:{cautions:['没有独立可核验端口，不生成 DC+/−、PE 或接地孔位置。']}},'product','source-asset-provenance.json','index.html?asset=module'),
 ...electricalCatalog.map(e=>normalized(e,'product','electrical-catalog.js','electrical.html'))
];
const moduleEntry=assetGuide.find(e=>e.id==='module');moduleEntry.legacyLabel='打开组件标准样板（教学组合）';
export function resolveGuideAsset(id,group){return assetGuide.find(e=>e.id===id)||assetGuide.find(e=>e.group===group)||assetGuide[0]}
export const guideCoverage={
 stage:'首批伴随资产 · 18 项只读 3D 导览',
 ready:['6 类支架机制','6 类屋顶/场地底座','6 项单产品与接口证据卡','按模型网格定位、机械语义位置、未知电气端序分开显示'],
 missing:['瓦钩、具体板型适配与屋面防水固定尚无已核验模型。','本批没有已核验 PE 端子；PE 是保护接地，不是有功电能流回路。','没有逐相 AC 端子证据，不生成 L1/L2/L3/N/PE 的实物针脚。','模型导览不提供屋顶几何编辑；标准样板只编辑其副本，并非任意屋顶模型编辑器。']
};
