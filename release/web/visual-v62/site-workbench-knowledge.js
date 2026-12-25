/** Bounded local teaching lookup, not an LLM or production knowledge service. */
import {chargeScenes} from './v47-charge-scenes.js';
import {microgridScenes} from './v47-microgrid-scenes.js';
import {gridScenes} from './v47-grid-scenes.js';
const scenes=[...chargeScenes,...microgridScenes,...gridScenes];
const views=['3d','topology','wiring'];
export function buildKnownSceneTarget(sceneId,mode,view='3d'){
 const scene=scenes.find(s=>s.id===sceneId);
 if(!scene||!scene.modes.some(m=>m.id===mode)||!views.includes(view))throw new Error('Unknown scene, mode or view');
 return 'energy-systems.html?'+new URLSearchParams({scene:sceneId,mode,view}).toString();
}
const defs=[
 ['pv-grid','光储并网与公共连接点','microgrid-grid-pv-storage','grid-connected','公用电网经 PCC 接入；图示是教学运行快照，不是实际出力或最优调度，不能据此操作设备。'],
 ['pv-island','光储孤网稳态的前提','microgrid-island-pv-storage','island-stable','假定已安全隔离且具备电压频率参考、保护和供需协调。PCC 两侧电气边断开，不证明黑启动、无缝切换或可持续时长。'],
 ['wind-pv-grid','风光储并网协作','microgrid-grid-wind-pv-storage','grid-connected','风、光和储能在交流系统中协作，公用电网经 PCC 接入；本图不计算容量和最优策略。'],
 ['wind-pv-island','风光储孤网稳态','microgrid-island-wind-pv-storage','island-stable','孤网示意需假定隔离、参考电源及保护条件已满足；风光出力波动需要供需协调，图示不保证供电能力。'],
 ['dc-fast','普通直流快充不是 V2G','charge-depot','fast','普通快充将交流转换为直流向车辆充电；不能因为使用直流接口就认定车辆能反向放电。'],
 ['v2g-charge','选配 V2G 的充电方向','charge-depot','v2g-charge','需要兼容车辆及双向设备。此模式展示车辆充电，不代表所有普通快充设备支持 V2G。'],
 ['v2g-support','V2G 支撑站内负荷','charge-depot','support','兼容车辆经双向设备向站内低压母线放电，电网补足差额；该样例不演示向公共电网反送。'],
 ['traditional','传统电力系统的供电结构','grid-traditional','generation','展示电源、输变配电和用户关系。传统系统也有通信，不能用有无通信区分传统与新型系统。','BAS-06 / KN-02-0001'],
 ['modern','新型电力系统的多源与灵活性','grid-modern','normal','展示多源供电和灵活资源结构，当前储能与 V2G 待机；不假定所有电源满发或所有车辆支持双向放电。','BAS-07 / KN-02-0002']
];
function card(d,view){const [id,title,sceneId,mode,text,source]=d;return {id,title,text,sceneId,mode,view,url:buildKnownSceneTarget(sceneId,mode,view),scope:'local-teaching',sourceRefs:source?[{id:source,status:'historical-candidate',note:'历史课程候选，尚未核对现行正文或从生产知识库获取。'}]:[]};}
export function validateKnowledgeCard(c){
 if(!c||!views.includes(c.view))return false;
 const d=defs.find(x=>x[0]===c.id);if(!d)return false;
 const expected=card(d,c.view);
 return Object.keys(expected).every(k=>JSON.stringify(expected[k])===JSON.stringify(c[k]));
}
const result=(status,message,cards=[])=>({status,message,cards});
export function findKnowledge(question){
 if(typeof question!=='string'||!question.trim())return result('no-match','请输入知识问题。');
 const q=question.toLowerCase().replace(/\s+/g,'');
 const view=/接线|wiring/.test(q)?'wiring':/拓扑|topology/.test(q)?'topology':'3d';
 const pv=/光储|光伏.*储能|pv.*storage/.test(q),wind=/风|wind/.test(q),traditional=/传统|traditional/.test(q),modern=/新型|modern/.test(q),v2g=/v2g|车网互动/.test(q),fast=/快充|fastdc|直流充电/.test(q);
 const known=pv||traditional||modern||v2g||fast;
 if(!known)return result('no-match','当前本地试点没有匹配知识点，未生成场景链接。');
 // Reject unsupported extensions rather than silently substituting a smaller system.
 if(/柴油|柴|光储充|风光储充|光伏.*储能.*充电|删除|修改参数|下发|控制命令/.test(q))return result('no-match','当前试点未覆盖该组合或操作，不替换成其它场景。');
 if(/比较|对比|区别/.test(q)||(/拓扑|topology/.test(q)&&/接线|wiring/.test(q))||/不|不要|并非|排除|除了|别|not|without|except/.test(q)||[pv,traditional||modern,v2g||fast].filter(Boolean).length>1||traditional&&modern||v2g&&fast||/并.?离网|并网.*离网|离网.*并网/.test(q))return result('ambiguous','存在否定、比较或多个目标，请明确一个场景及运行模式。');
 if(/收益|回本|造价|容量多少|多少千瓦|计算|反送|售电|黑启动|无缝|抽水|pumping/.test(q))return result('no-match','所问能力或模式不在当前匹配范围，不以默认模式代替。');
 let id;
 if(pv){const island=/离网|孤网|island/.test(q),grid=/并网|grid/.test(q);if(!island&&!grid)return result('ambiguous','请选择并网还是孤网稳态。');id=(wind?'wind-pv':'pv')+(island?'-island':'-grid');}
 else if(traditional)id='traditional';else if(modern)id='modern';
 else if(v2g){if(/支撑|放电|support/.test(q))id='v2g-support';else if(/充电|charge/.test(q))id='v2g-charge';else return result('ambiguous','请选择 V2G 充电还是支撑站内负荷；本试点不展示对公网反送。');}
 else if(fast)id='dc-fast';
 return result('matched','本地教学知识匹配，非生产知识库检索。',[card(defs.find(d=>d[0]===id),view)]);
}
