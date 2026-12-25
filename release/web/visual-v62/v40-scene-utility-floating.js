import {utilityScenes} from './v38-scene-utility.js';
// Reuse the verified two-zone electrical graph; floating environment is deliberately
// separate from its electrical nodes/edges, so mooring ropes never become DC lines.
const base=utilityScenes[0],shoreTop=.35,waterLevel=0;
export const floatingUtilityScenes=[{
 ...base,id:'utility-floating',title:'集中式水面光伏 · 浮体分区与岸上升压',
 summary:'A/B 浮体分区的组件经水上直流示意线路接入可达岸基逆变器；分区低压汇集与单元升压后，经中压集电、主升压和高压送出到电网边界。',
 note:base.note.replace('A/B 区为空间分离的地面阵列分区','A/B 区为空间分离的浮体阵列分区')+' 水域为静态教学包络，非实测水深。支架落在承载浮筒上，不落水底；灰色锚泊绳和锚块属于非电气示意，不进入拓扑与接线图。直流汇集保护、逆变器、箱变、集电及送出设备均位于可达岸基平台。仅显示线缆跨水路径，不表示已完成浮式承托、固定、柔性余量、防水或水位适应设计；浮力、稳性、风浪、锚泊、环境许可与安全通道均未工程验证。',
 floatingSite:{waterLevel,shoreTop,waterBounds:{x1:-30,x2:30,z1:-21,z2:-5.2},shoreBounds:{x1:-30,x2:30,z1:-5.2,z2:46},visualFloorY:-.8,visualDraft:.12},routingBaseY:shoreTop,
 nodes:base.nodes.map(n=>n.kind==='array'?{...n,label:n.label.replace('固定支架','浮体低倾角'),position:[n.position[0],.20,n.position[2]],size:[n.size[0],.9,n.size[2]],pitch:10,support:'floating',note:'水面浮体上的低倾角阵列；支座与浮筒顶实际接触，水线穿过浮筒为静态吃水示意，不据此证明浮力。灰色锚泊与发电线路分开。'}:{...n,position:[n.position[0],n.position[1]+shoreTop,n.position[2]],note:n.note+' 本场景安装在高于水面的可达岸基平台。'}),
 edges:base.edges.map(e=>({...e,label:e.type==='dc'&&e.from.includes('-array-')?e.label+' · 跨水至岸基（承托待设计）':e.label}))
}];
