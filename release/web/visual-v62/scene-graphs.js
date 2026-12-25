// What is connected to what in each scene; drawn by topology.js. A node is
// [id, name, picture, column, row], and `at` names the device (or the label in the scene) that it stands for.
// The streams of the lines are those of the cables in scene-plans.js, so every mode shows in both views.
export const graphs = {
  house: {
    nodes: [['pv', '光伏组件', 'pv', 0, 0], ['inv', '逆变器', 'inverter', 1, 0], ['meter', '并网箱和电表', 'meter', 2, 0], ['grid', '公共电网', 'grid', 3, 0], ['home', '家里用电', 'house', 2, 1]],
    lines: [['pv', 'inv', 'DC', 'pv'], ['inv', 'meter', 'AC', 'ac'], ['grid', 'meter', 'AC', 'grid'], ['meter', 'home', 'AC', 'home']],
    at: {pv: 'PV-', inv: 'INV-', meter: '并网箱和电表'},
  },
  'house-storage': {
    nodes: [['pv', '光伏组件', 'pv', 0, 1], ['inv', '光储一体机', 'inverter', 1, 1], ['box', '配电箱', 'switch', 2, 1], ['grid', '公共电网', 'grid', 2, 0], ['bat', '家用电池', 'battery', 1, 2], ['home', '家里用电', 'house', 2, 2], ['post', '家用充电桩', 'charger', 3, 1], ['car', '电动汽车', 'car', 4, 1]],
    lines: [['pv', 'inv', 'DC', 'pv'], ['inv', 'bat', 'DC', 'bat'], ['inv', 'box', 'AC', 'ac'], ['grid', 'box', 'AC', 'grid'], ['box', 'home', 'AC', 'home'], ['box', 'post', 'AC', 'car'], ['post', 'car', 'AC', 'car']],
    at: {pv: 'PV-', inv: 'INV-', bat: 'ESS-', post: 'AC-', box: '配电箱'},
  },
  roof: {
    nodes: [['pv1', '西坡 96 块组件', 'pv', 0, 0], ['pv2', '东坡 96 块组件', 'pv', 1, 0], ['inv1', '1 号逆变器', 'inverter', 0, 1], ['inv2', '2 号逆变器', 'inverter', 1, 1], ['com', '通信柜', 'brain', 2, 1], ['bus', '并网柜母线', 'bar', 0, 2, 1], ['out', '出线柜', 'switch', 0, 3], ['bx', '箱式变电站', 'transformer', 1, 3], ['grid', '公共电网', 'grid', 2, 3]],
    lines: [['pv1', 'inv1', 'DC', 'all'], ['pv2', 'inv2', 'DC', 'all'], ['inv1', 'bus', 'AC', 'all'], ['inv2', 'bus', 'AC', 'all'], ['bus', 'out', 'AC', 'all'], ['out', 'bx', 'AC', 'all'], ['bx', 'grid', 'MV', 'all'], ['com', 'inv2', 'SIG', 'all']],
    at: {pv1: 'PV-', pv2: 'PV-', inv1: 'INV-', inv2: 'INV-', com: 'MAT-SECONDARY', out: 'MAT-PRIMARY-0006', bx: 'BX-'},
  },
  'ci-storage': {
    nodes: [['grid', '公共电网', 'grid', 0, 0], ['bx', '变压器', 'transformer', 0, 1], ['ess', '储能柜', 'battery', 1, 0], ['cab', '并网柜', 'switch', 1, 1], ['ems', '能量管理', 'brain', 2, 0], ['bus', '厂区低压母线', 'bar', 0, 2, 2], ['work', '生产车间', 'factory', 0, 3]],
    lines: [['grid', 'bx', 'MV', 'grid'], ['bx', 'bus', 'AC', 'bus'], ['ess', 'cab', 'AC', 'bat'], ['cab', 'bus', 'AC', 'bat'], ['ems', 'ess', 'SIG', 'always'], ['ems', 'bus', 'SIG', 'always'], ['bus', 'work', 'AC', 'load']],
    at: {bx: 'BX-', ess: 'ESS-', cab: 'MAT-PRIMARY', work: '生产车间'},
  },
  charge: {
    nodes: [['grid', '公共电网', 'grid', 0, 0], ['bx', '箱式变电站', 'transformer', 0, 1], ['pv', '光伏车棚', 'pv', 1, 0], ['inv', '光伏逆变器', 'inverter', 1, 1], ['ess', '储能柜', 'battery', 2, 1], ['bus', '低压母线', 'bar', 0, 2, 2], ['post', '快充桩', 'charger', 1, 3], ['car', '电动汽车', 'car', 2, 3]],
    lines: [['grid', 'bx', 'MV', 'grid'], ['bx', 'bus', 'AC', 'grid'], ['pv', 'inv', 'DC', 'pv'], ['inv', 'bus', 'AC', 'pv'], ['bus', 'ess', 'AC', 'bat'], ['bus', 'post', 'AC', 'feed'], ['post', 'car', 'DC', 'car']],
    at: {bx: 'BX-', pv: 'PV-', inv: 'INV-', ess: 'ESS-', post: 'DC-'},
  },
  field: {
    nodes: [['pv', '光伏组件', 'pv', 0, 0], ['inv', '组串逆变器', 'inverter', 1, 0], ['bx', '箱变 升到 35 千伏', 'transformer', 2, 0], ['room', '开关室', 'switch', 2, 1], ['main', '主变压器', 'transformer', 1, 1], ['grid', '高压电网', 'grid', 0, 1]],
    lines: [['pv', 'inv', 'DC', 'pv'], ['inv', 'bx', 'AC', 'ac'], ['bx', 'room', 'MV', 'grid'], ['room', 'main', 'MV', 'grid'], ['main', 'grid', 'MV', 'grid']],
    at: {pv: 'PV-', inv: 'INV-', bx: 'BX-', room: '开关室', main: '主变压器'},
  },
  'big-storage': {
    nodes: [['ess', '储能集装箱', 'battery', 0, 0], ['bx', '变流升压舱', 'transformer', 1, 0], ['room', '开关室', 'switch', 2, 0], ['ems', '能量管理', 'brain', 0, 1], ['main', '主变压器', 'transformer', 2, 1], ['grid', '高压电网', 'grid', 1, 1]],
    lines: [['ess', 'bx', 'DC', 'bat'], ['bx', 'room', 'MV', 'mv'], ['room', 'main', 'MV', 'grid'], ['main', 'grid', 'MV', 'grid'], ['ems', 'ess', 'SIG', 'always']],
    at: {ess: 'ESS-', bx: 'BX-', room: '开关室', main: '主变压器'},
  },
  wind: {
    nodes: [['wt', '风机', 'wind', 0, 0], ['bx', '塔底箱变', 'transformer', 1, 0], ['room', '开关室', 'switch', 2, 0], ['main', '主变压器', 'transformer', 2, 1], ['grid', '高压电网', 'grid', 1, 1]],
    lines: [['wt', 'bx', 'AC', 'mv'], ['bx', 'room', 'MV', 'mv'], ['room', 'main', 'MV', 'grid'], ['main', 'grid', 'MV', 'grid']],
    at: {wt: 'WT-', bx: 'BX-', room: '开关室', main: '主变压器'},
  },
  'grid-solar': {
    gap: 34,
    nodes: [['grid', '公共电网', 'grid', 0, 0], ['bx', '箱式变电站', 'transformer', 0, 1], ['cut', '并离网开关', 'switch', 0, 2], ['pv', '光伏组件', 'pv', 1, 1], ['inv', '光伏逆变器', 'inverter', 1, 2], ['form', '离网变流器', 'inverter', 2, 2], ['ess', '储能柜', 'battery', 3, 2], ['bus', '微电网母线', 'bar', 0, 3, 3], ['work', '生产车间', 'factory', 0, 4], ['office', '办公楼', 'office', 1, 4], ['post', '快充桩', 'charger', 2, 4], ['car', '电动汽车', 'car', 3, 4]],
    lines: [['grid', 'bx', 'MV', 'grid'], ['bx', 'cut', 'AC', 'grid'], ['cut', 'bus', 'AC', 'grid'], ['pv', 'inv', 'DC', 'pv'], ['inv', 'bus', 'AC', 'pvac'], ['form', 'bus', 'AC', 'form'], ['ess', 'bus', 'AC', 'bat'], ['bus', 'work', 'AC', 'load'], ['bus', 'office', 'AC', 'load'], ['bus', 'post', 'AC', 'evac'], ['post', 'car', 'DC', 'car']],
    at: {bx: 'BX-', cut: '配电房和并离网切换', pv: 'PV-', inv: 'INV-C', form: 'INV-OFF', ess: 'ESS-', post: 'DC-', office: '办公楼'},
  },
  'grid-wind': {
    gap: 28,
    nodes: [['grid', '公共电网', 'grid', 0, 0], ['bx', '箱式变电站', 'transformer', 0, 1], ['cut', '并离网开关', 'switch', 0, 2], ['pv', '光伏组件', 'pv', 1, 1], ['inv', '光伏逆变器', 'inverter', 1, 2], ['wt', '风机', 'wind', 2, 1], ['cab', '并网柜', 'switch', 2, 2], ['form', '离网变流器', 'inverter', 3, 2], ['ess', '储能柜', 'battery', 4, 2], ['bus', '微电网母线', 'bar', 0, 3, 4], ['work', '仓库', 'factory', 1, 4], ['office', '办公楼', 'office', 2, 4]],
    lines: [['grid', 'bx', 'MV', 'grid'], ['bx', 'cut', 'AC', 'grid'], ['cut', 'bus', 'AC', 'grid'], ['pv', 'inv', 'DC', 'pv'], ['inv', 'bus', 'AC', 'pvac'], ['wt', 'cab', 'AC', 'wind'], ['cab', 'bus', 'AC', 'wind'], ['form', 'bus', 'AC', 'form'], ['ess', 'bus', 'AC', 'bat'], ['bus', 'work', 'AC', 'load'], ['bus', 'office', 'AC', 'load']],
    at: {bx: 'BX-', cut: '配电房和并离网切换', pv: 'PV-', inv: 'INV-C', wt: 'WT-', cab: 'MAT-PRIMARY', form: 'INV-OFF', ess: 'ESS-', office: '办公楼'},
  },
  island: {
    gap: 34,
    nodes: [['ess', '储能柜', 'battery', 0, 0], ['form', '离网变流器', 'inverter', 0, 1], ['pv', '光伏组件', 'pv', 1, 0], ['inv', '光伏逆变器', 'inverter', 1, 1], ['wt', '小风机', 'wind', 2, 1], ['dg', '柴油发电机', 'diesel', 3, 1], ['bus', '海岛电网', 'bar', 0, 2, 3], ['home', '5 户人家', 'house', 1, 3], ['public', '储水和水泵', 'office', 2, 3]],
    lines: [['ess', 'form', 'DC', 'bat'], ['form', 'bus', 'AC', 'out'], ['pv', 'inv', 'DC', 'pv'], ['inv', 'bus', 'AC', 'pv'], ['wt', 'bus', 'AC', 'wind'], ['dg', 'bus', 'AC', 'diesel'], ['bus', 'home', 'AC', 'load'], ['bus', 'public', 'AC', 'load']],
    at: {ess: 'ESS-', form: 'INV-OFF', pv: 'PV-', inv: 'INV-C', wt: 'WT-', dg: 'DG-'},
  },
  smart: {
    gap: 22,
    nodes: [['grid', '公共电网', 'grid', 0, 0], ['bx', '箱式变电站', 'transformer', 0, 1], ['pv', '光伏组件', 'pv', 1, 1], ['wt', '风机', 'wind', 2, 1], ['ems', '能源调度中心', 'brain', 4, 1], ['net', '监控通信', 'bar', 0, 2, 5],
      ['cut', '并离网开关', 'switch', 0, 3], ['inv', '光伏逆变器', 'inverter', 1, 3], ['cab', '风电并网柜', 'switch', 2, 3], ['form', '离网变流器', 'inverter', 3, 3], ['ess', '储能柜', 'battery', 4, 3], ['dg', '柴油发电机', 'diesel', 5, 3], ['bus', '微电网母线', 'bar', 0, 4, 5], ['work', '生产车间', 'factory', 1, 5], ['office', '办公和宿舍', 'office', 2, 5], ['post', '快充桩', 'charger', 3, 5], ['car', '电动汽车', 'car', 4, 5]],
    lines: [['ems', 'net', 'SIG', 'sig'], ...['cut', 'inv', 'form', 'ess', 'dg'].map(id => ['net', id, 'SIG', 'sig']), ['grid', 'bx', 'MV', 'grid'], ['bx', 'cut', 'AC', 'grid'], ['cut', 'bus', 'AC', 'grid'], ['pv', 'inv', 'DC', 'pv'], ['inv', 'bus', 'AC', 'pvac'], ['wt', 'cab', 'AC', 'wind'], ['cab', 'bus', 'AC', 'wind'], ['form', 'bus', 'AC', 'form'], ['ess', 'bus', 'AC', 'bat'], ['dg', 'bus', 'AC', 'diesel'], ['bus', 'work', 'AC', 'load'], ['bus', 'office', 'AC', 'load'], ['bus', 'post', 'AC', 'evac'], ['post', 'car', 'DC', 'car']],
    at: {bx: 'BX-', cut: '微电网配电房', pv: 'PV-', inv: 'INV-C', wt: 'WT-', cab: 'MAT-PRIMARY', form: 'INV-OFF', ess: 'ESS-', dg: 'DG-', post: 'DC-', ems: '能源调度中心'},
  },
  cabinet: {
    nodes: [['cool', '液冷温控', 'cool', 0, 0], ['log', '监控与通信', 'brain', 2, 0], ['packs', '4 个电池包', 'battery', 0, 1], ['rc', '机架控制', 'switch', 1, 1], ['pcs', '变流器', 'inverter', 2, 1], ['q', '交流开关', 'switch', 3, 1], ['grid', '厂区配电', 'factory', 4, 1]],
    lines: [['packs', 'rc', 'DC', 'dc'], ['rc', 'pcs', 'DC', 'dc'], ['pcs', 'q', 'AC', 'ac'], ['q', 'grid', 'AC', 'ac'], ['cool', 'packs', 'COOL', 'always'], ['log', 'rc', 'SIG', 'sig'], ['log', 'pcs', 'SIG', 'sig']],
    parts: {cool: ['tm'], log: ['log'], packs: ['p0', 'p1', 'p2', 'p3'], rc: ['rc'], pcs: ['pcs'], q: ['q']},
  },
  charging: {
    nodes: [['grid', '配电箱', 'switch', 0, 0], ['q', '进线开关', 'switch', 1, 0], ['pfc', '整流', 'inverter', 2, 0], ['iso', '隔离变换', 'inverter', 3, 0], ['ctrl', '充电控制', 'brain', 2, 1], ['bms', '车上电池管理', 'brain', 1, 1], ['k', '接触器和计量', 'meter', 3, 1], ['gun', '充电枪', 'charger', 3, 2], ['port', '车上充电口', 'car', 2, 2], ['pack', '动力电池', 'battery', 1, 2]],
    lines: [['grid', 'q', 'AC', 'ac'], ['q', 'pfc', 'AC', 'ac'], ['pfc', 'iso', 'DC', 'dc'], ['iso', 'k', 'DC', 'dc'], ['k', 'gun', 'DC', 'dc'], ['gun', 'port', 'DC', 'dc'], ['port', 'pack', 'DC', 'dc'], ['ctrl', 'bms', 'SIG', 'sig'], ['ctrl', 'k', 'SIG', 'sig'], ['ctrl', 'pfc', 'SIG', 'sig'], ['bms', 'pack', 'SIG', 'sig']],
    at: {grid: '配电箱', port: '车上的充电口', pack: '动力电池'}, parts: {q: ['q'], pfc: ['pfc'], iso: ['iso'], ctrl: ['ctrl', 'com'], k: ['k', 'measure'], gun: ['gun']},
  },
  turbine: {
    nodes: [['hub', '叶片和桨毂', 'wind', 0, 0], ['gear', '主轴和增速箱', 'gear', 1, 0], ['gen', '发电机', 'generator', 2, 0], ['ctrl', '机组控制', 'brain', 1, 1], ['conv', '变流器', 'inverter', 2, 1], ['bx', '塔底箱变', 'transformer', 2, 2], ['grid', '集电线路', 'grid', 1, 2]],
    lines: [['hub', 'gear', 'MECH', 'always'], ['gear', 'gen', 'MECH', 'always'], ['gen', 'conv', 'AC', 'ac'], ['conv', 'bx', 'AC', 'ac'], ['bx', 'grid', 'MV', 'ac'], ['ctrl', 'hub', 'SIG', 'always'], ['ctrl', 'conv', 'SIG', 'always']],
    at: {bx: 'BX-'}, parts: {hub: ['hub'], gear: ['shaft', 'gear'], gen: ['gen'], conv: ['conv', 'out'], ctrl: ['control']},
  },
  connect: {
    gap: 30,
    nodes: [['hpv', '户用光伏', 'pv', 0, 0], ['hinv', '逆变器', 'inverter', 0, 1], ['hbox', '并网箱和电表', 'meter', 0, 2], ['home', '家里用电', 'house', 1, 2], ['low', '低压线路 220/380 伏', 'bar', 0, 3, 0],
      ['fpv', '工商业光伏', 'pv', 2, 0], ['finv', '逆变器', 'inverter', 2, 1], ['fbox', '并网柜', 'switch', 2, 2], ['work', '车间用电', 'factory', 3, 2], ['fbus', '厂区低压母线', 'bar', 2, 3, 3], ['fbx', '厂区变压器', 'transformer', 2, 4], ['mid', '10 千伏线路', 'bar', 2, 5, 3],
      ['spv', '集中式光伏', 'pv', 5, 0], ['sinv', '组串逆变器', 'inverter', 5, 1], ['sbx', '箱变', 'transformer', 5, 2], ['sbus', '35 千伏母线', 'bar', 5, 3, 5], ['smain', '主变压器', 'transformer', 5, 4], ['high', '110 千伏线路', 'bar', 5, 5, 5]],
    lines: [['hpv', 'hinv', 'DC', 'h_pv'], ['hinv', 'hbox', 'AC', 'h_ac'], ['hbox', 'home', 'AC', 'h_home'], ['low', 'hbox', 'AC', 'h_grid'], ['fpv', 'finv', 'DC', 'f_pv'], ['finv', 'fbox', 'AC', 'f_ac'], ['fbox', 'fbus', 'AC', 'f_ac'], ['fbus', 'work', 'AC', 'f_load'], ['fbx', 'fbus', 'AC', 'f_grid'], ['mid', 'fbx', 'MV', 'f_grid'], ['spv', 'sinv', 'DC', 's_pv'], ['sinv', 'sbx', 'AC', 's_ac'], ['sbx', 'sbus', 'MV', 's_grid'], ['sbus', 'smain', 'MV', 's_grid'], ['smain', 'high', 'MV', 's_grid']],
    at: {hpv: '光伏组件', hbox: '并网箱和电表', hinv: 'INV-H', fpv: '厂房屋顶光伏', finv: 'INV-C', fbox: 'MAT-PRIMARY', fbx: 'BX-D', spv: '光伏方阵', sinv: 'INV-G', sbx: 'BX-R', smain: '主变压器'},
  },
};
