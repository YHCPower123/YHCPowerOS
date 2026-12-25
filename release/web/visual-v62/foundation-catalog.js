/** Verified against GLB JSON node names. Coordinates/specifications are intentionally absent.
 * match contains original GLB name prefixes; loaders may replace spaces with underscores.
 * All interfaces are semantic teaching anchors, NOT engineered mounting coordinates.
 */
const part=(id,name,match,meaning)=>({id,name,match,meaning});
const face=(id,name,partId,description)=>({id,name,role:'mechanical',partId,description});
const rails=()=>[
 part('rails','组件承托导轨',['Module bearing rail'],'承托组件并把荷载传至下部支承；真实跨距和截面需按产品及结构计算确定。'),
 part('clamps','组件端压块',['Module end clamp'],'压紧组件边框的示意夹具；夹持区、数量与紧固要求以组件和支架厂家资料为准。'),
 part('fasteners','六角紧固件',['Hex fastener'],'表示夹具连接紧固件，不从外观推断螺纹规格、等级或扭矩。')
];
const commonCautions=[
 '本模型为讲解与场景组合素材，不是结构设计、加工图或施工依据。',
 '界面标注通过部件包围盒计算，仅用于教学定位；不是螺栓孔位、受力节点或认证安装坐标。',
 '外观缩放不等同通过荷载、抗风、抗震、腐蚀或防水校核；安装前应依据实际项目与厂家资料。'
];
const commonInterfaces=()=>[
 face('module-bearing','组件承托区域','rails','组件与导轨组合时的承托语义；不表示任意位置都允许夹持。'),
 face('module-clamping','组件边框夹持位置','clamps','用于突出压块与组件边框关系，具体夹持区另按组件说明书确定。')
];
export const foundationCatalog=[
 {id:'flat-mount',name:'低位平铺支架',url:'assets/flat-mount.glb',summary:'导轨、端压块、紧固件、短支腿、底板与混凝土配重组成的低位安装示意。',
  parts:[...rails(),part('legs','短支腿',['Leg'],'连接导轨与底板，表达低位承托关系；不预设支腿长度。'),part('feet','支腿底板',['Foot plate'],'支腿与下部配重之间的承接部件；模型未表达完整锚固细节。'),part('ballast','混凝土配重块',['Concrete ballast'],'表达压载式基础概念，不给出重量或抗滑抗倾覆能力。')],
  interfaces:[...commonInterfaces(),face('base-contact','基础接触区域','ballast','与屋面或场地的接触语义；隔离垫、防水保护和屋面承载需另行设计。')],
  knowledge:{principle:'以较低高度的支承结构托起组件，由导轨、支腿及配重向安装面传递荷载。平铺不表示组件必须绝对水平，也不替代排水与清洁设计。',uses:['平屋面低位布置概念讲解','比较低位支架与倾角支架的结构差异'],cautions:[...commonCautions,'不得按配重块外观估算所需配重；屋面承载、风揭与排水通道需专项校核。']},
  video:{shots:[{id:'overview',title:'完整支架',parts:[],note:'先展示整体，再说明导轨承托组件。'},{id:'bearing',title:'承托与压紧',parts:['rails','clamps','fasteners'],note:'弱化其他部件，展示承托与夹持的不同作用。'},{id:'load-path',title:'支承至基础',parts:['legs','feet','ballast'],note:'用讲解箭头表达荷载传递，不能称为结构计算结果。'}]}
 },
 {id:'tilt-mount',name:'倾角支架',url:'assets/tilt-mount.glb',summary:'带斜梁和斜撑的倾角安装示意，沿用导轨、压块及配重基础。',
  parts:[...rails(),part('legs','前后支腿',['Leg'],'支承倾斜构架，前后高差形成安装姿态。'),part('feet','支腿底板',['Foot plate'],'表达支腿与基础间的承接。'),part('rafters','倾斜承托梁',['Inclined rafter'],'连接支腿并承托上部导轨；名称是模型分组，不宣称具体型材。'),part('braces','斜撑',['Diagonal brace'],'表达构架稳定连接；不据此承诺结构稳定性。'),part('ballast','混凝土配重块',['Concrete ballast'],'表示压载式基础，不包含配重计算。')],
  interfaces:[...commonInterfaces(),face('frame-support','倾斜框架支承','rafters','用于说明导轨与斜梁的连接关系。'),face('base-contact','基础接触区域','ballast','场地挂接语义，不包含防水或锚固方案。')],
  knowledge:{principle:'通过不同高度的支腿与倾斜承托梁形成安装倾角，斜撑表达构架稳定关系。倾角会影响排布与遮挡，不能仅凭模型判断最佳倾角。',uses:['倾角支架构成讲解','与平铺方案比较','组件、支架和基础的场景组合'],cautions:[...commonCautions,'排间距、前后排遮挡、检修及消防通道应结合场地确定。','模型的初始角度不代表推荐安装角度或项目测算参数。']},
  video:{shots:[{id:'overview',title:'倾角从何而来',parts:['legs','rafters'],note:'突出前后支承和倾斜承托梁。'},{id:'stability',title:'斜撑的作用',parts:['braces'],note:'展示稳定连接概念，不播放未经计算的受力值。'},{id:'complete',title:'完整安装关系',parts:[],note:'恢复全体部件并与组件组合。'}]}
 },
 {id:'slope-mount',name:'直立锁边屋面夹具支架',url:'assets/slope-mount.glb',summary:'导轨通过直立锁边夹具安装的示意；不是适用于全部坡屋面的通用支架。',
  parts:[...rails(),part('seam-clamps','直立锁边夹具',['Standing seam clamp'],'夹持匹配的金属屋面锁边；模型未给出夹具兼容型号和承载能力。')],
  interfaces:[...commonInterfaces(),face('roof-seam-clamping','屋面锁边夹持区域','seam-clamps','与兼容屋面锁边挂接的语义锚点；不是任意屋面位置均可安装。')],
  knowledge:{principle:'夹具与适配的金属屋面锁边连接，上部导轨承托组件。该模型没有配重、支腿或独立斜撑，不应套用平屋面压载解释。',uses:['直立锁边金属屋面光伏安装讲解','展示屋面锁边、夹具、导轨、组件的层级关系'],cautions:[...commonCautions,'不得推广为水泥瓦、沥青瓦或所有彩钢屋面的安装方案。','需确认锁边形式、板材、夹具认证、紧固要求及屋面结构；是否穿孔和防水处理以实际方案为准。']},
  video:{shots:[{id:'seam-interface',title:'先看屋面接口',parts:['seam-clamps'],note:'与屋面锁边一起突出显示。'},{id:'rail-interface',title:'夹具承托导轨',parts:['rails','seam-clamps'],note:'展示安装层级，不虚构紧固孔位。'},{id:'module-interface',title:'固定组件',parts:['clamps','fasteners'],note:'解释组件端部夹持。'}]}
 },
 {id:'industrial-roof',name:'工商业金属屋顶片段',url:'assets/industrial-roof.glb',summary:'双坡金属屋面片段，包含锁边、屋脊盖板、钢屋面梁和局部排水构件；不是完整厂房。',
  parts:[part('roof-panels','金属屋面板',['Color steel roof'],'表示建筑屋面围护表面，不预设板厚、涂层、承载或防水等级。'),part('standing-seams','直立锁边',['Standing seam'],'屋面板纵向接合外形，也为兼容夹具示意提供语义位置。'),part('ridge','屋脊盖板',['Ridge flashing'],'屋脊交界处覆盖构件；模型不表达完整防水收边层次。'),part('rafters','钢屋面梁',['Steel rafter'],'现有节点表达屋面支承梁；不能标为未建模的檩条或柱。'),part('gutters','檐沟',['Eave gutter'],'示意汇集屋面排水的檐口沟槽。'),part('downpipes','短落水管',['Downpipe stub'],'示意排水出口，未完整建模至地面或雨水系统。')],
  interfaces:[face('roof-placement','屋面布置区域','roof-panels','用于组件排布参考，不意味着整个屋面都可安装或承载。'),face('seam-interface','锁边夹具挂接区域','standing-seams','与兼容夹具的教学挂接语义；需按实际板型和夹具资料核验。'),face('drainage-clearance','排水保护区域','gutters','提示排布不得遮挡檐沟及排水检修，不自动生成合规退让距离。')],
  knowledge:{principle:'屋面板与锁边形成金属屋面表层，屋脊盖板覆盖屋脊接缝，钢梁提供可见支承，檐沟和短落水管表达排水方向。光伏安装需同时考虑屋面结构与排水维护。',uses:['金属屋面光伏场景底座','屋面锁边夹具组合演示','结构层次与排水关系科普'],cautions:[...commonCautions,'当前模型没有墙体、门窗、柱、完整檩条或完整排水系统，不能作为整栋厂房的建筑还原。','屋面实际尺寸、坡度、障碍物、结构承载、通道与可安装范围需用户或项目资料确认。']},
  video:{shots:[{id:'roof-envelope',title:'屋面与锁边',parts:['roof-panels','standing-seams','ridge'],note:'说明屋面表层，不播放未经核验的防水性能。'},{id:'roof-structure',title:'隐藏屋面看支承',parts:['rafters'],note:'弱化屋面板突出已有钢屋面梁；不补画未建模构件。'},{id:'drainage',title:'排水不能被遮挡',parts:['gutters','downpipes'],note:'展示檐沟和局部落水出口。'},{id:'pv-assembly',title:'组合光伏安装',parts:['standing-seams','roof-panels'],note:'复用锁边夹具支架，保持参考布局与测算容量独立。'}]}
 }
];
