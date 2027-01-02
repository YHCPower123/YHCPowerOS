import type { AlarmReading, Powers, SiteReading } from '../powers';
import { ActionFault, fact, type Action, type ActionModule, type Card, type Ground } from '../registry';
import { allRecords, oneRecord } from './projects';

const two = (value: number) => String(value).padStart(2, '0');
/** The time of this computer, as a person reads it. */
export const momentText = (at: string) => { const date = new Date(at); return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`; };
const project = { type: 'string', description: '项目或厂区名称；在项目对话里说的是当前项目时不填', maxLength: 60 } as const;
const screen = { to: 'SCREEN', screen: 'iot-operations' } as const;
const notConnected = '这台电脑还没有接入设备，所以没有读数，也没有告警可查。可以到能碳管理里新增项目、接入设备。';
/** Not a single device anywhere, and that is known for certain. */
const noDevices = (sites: readonly SiteReading[]) => sites.every(row => !row.devices.length && !row.unread);
/** The plants that are meant: those of this project, those of that name, or all of this computer. */
async function plants(powers: Powers, given: unknown, ground: Ground): Promise<readonly SiteReading[]> {
  const all = await powers.sites(), text = String(given ?? '').trim();
  if (!all.length) throw new ActionFault(notConnected);
  if (!ground.project) { const named = text ? all.filter(row => row.name.includes(text)) : all; if (named.length) return named; }
  const record = oneRecord(await allRecords(powers), given, ground), own = all.filter(row => row.record === record.id);
  if (own.length) return own;
  throw new ActionFault(`“${record.name}”还没有关联这台电脑上的厂区。可以到能碳管理，打开这个厂区的运维工单页面，选择项目档案。`);
}

export function deviceModule(powers: Powers): ActionModule {
  const read: Action<{ project?: string; device?: string }> = {
    id: 'device_read', module: 'devices', title: '查看设备', doing: '正在读取设备的最新读数', impact: 'READ', where: ['DESKTOP'], needs: 'iot-operations', cost: null, card: 'DEVICE',
    when: '用户问设备是不是在线、现在的功率或读数、采集是否正常时用', covers: ['plant_status', 'point_feed'],
    facts: { name: '设备的状态和读数', words: /(?:设备|逆变器|电表|储能柜|采集).{0,8}(?:在线|离线|掉线|正常|状态|读数|功率|多少|运行)|(?:现在|实时|当前).{0,8}功率/u, not: /怎么|如何|怎样|什么是|为什么|设置|一般|通常/u, elsewhere: '请在采集数据的那台电脑上，打开桌面程序的能碳管理查看。' },
    input: { type: 'object', properties: { project, device: { type: 'string', description: '设备名称里的字；看全部时不填', maxLength: 40 } } }, output: { type: 'object', properties: { 厂区: { type: 'array' } } },
    async run(input, ground) {
      const words = input.device?.trim() ?? '', rows = (await plants(powers, input.project, ground)).map(row => ({ ...row, devices: words ? row.devices.filter(item => item.name.includes(words)) : row.devices }));
      if (rows.every(row => row.unread && !row.devices.length)) throw new ActionFault('没有读到设备数据：这台电脑的采集没有回应，现在不知道设备的状态。请打开能碳管理查看采集是否在运行。');
      if (noDevices(rows) && !words) throw new ActionFault(rows.length === 1 ? `“${rows[0]!.name}”还没有接入设备，所以没有读数。可以到能碳管理里接入设备。` : notConnected);
      if (words && !rows.some(row => row.devices.length)) throw new ActionFault(`没有找到名称里有“${words}”的设备。`);
      const cards = rows.slice(0, 4).map((row): Card => { const wrong = row.devices.filter(item => item.tone === 'WARN').length, latest = row.devices.flatMap(item => item.at ?? []).sort().at(-1);
        return { type: 'DEVICE', title: row.name, status: row.state, tone: row.good ? 'GOOD' : 'WARN', readings: row.devices.slice(0, 30).map(item => ({ device: item.name, state: item.state, ...(item.tone ? { tone: item.tone } : {}), values: item.values.slice(0, 4), at: item.at })),
          rows: [['设备', row.devices.length ? `${row.devices.length} 台${wrong ? `，${wrong} 台要检查` : ''}` : row.unread ? '没有读到' : '还没有接入'], ['最新读数', latest ? momentText(latest) : row.unread ? '没有读到' : '还没有收到']],
          ...(row.devices.length > 30 ? { note: '只列出前 30 台，其余请到能碳管理查看。' } : {}), source: '本机采集', open: screen, openLabel: '打开能碳管理' }; });
      return { cards, data: { 厂区: rows.slice(0, 4).map(row => ({ 名称: row.name, 采集: row.state, 设备: row.devices.slice(0, 20).map(item => ({ 名称: item.name, 状态: item.state,
        读数: item.values.slice(0, 4).map(([label, text]) => fact(`${item.name}${label}`, text, `${row.name}，本机采集`)), ...(item.at ? { 读数时间: fact(`${item.name}读数时间`, momentText(item.at), `${row.name}，本机采集`) } : {}) })) })), ...(rows.length > 4 ? { 说明: '厂区较多，只列出前几个' } : {}) } };
    },
  };
  return { module: 'devices', title: '设备', actions: [read], notForAi: { plant_start: '开始和停止采集会影响现场数据，第 3 步再接入', plant_stop: '开始和停止采集会影响现场数据，第 3 步再接入', plant_policy: '保存间隔在能碳管理里设置，第 3 步再接入', point_history: '历史曲线第 4 步和分析一起接入' } };
}

export function alarmModule(powers: Powers): ActionModule {
  const open = screen, openLabel = '到能碳管理处理';
  const one = (row: AlarmReading): Card => ({ type: 'ALARM', title: row.title, status: row.level, ...(row.ended ? {} : { tone: 'WARN' as const }), rows: [['情况', row.text], ...(row.point ? [['点位', row.point] as const] : []), ['开始', momentText(row.started)], ['状态', row.ended ? `${row.state}，${momentText(row.ended)}` : row.state], ['处理', row.stage]], source: '本机采集', open, openLabel });
  const read: Action<{ project?: string; all?: boolean }> = {
    id: 'alarm_read', module: 'alarms', title: '查看告警', doing: '正在查看告警', impact: 'READ', where: ['DESKTOP'], needs: 'iot-operations', cost: null, card: 'ALARM',
    when: '用户问有没有告警、哪里有故障、告警处理了没有时用。默认只看没有恢复的', covers: ['alarm_query'],
    facts: { name: '告警', words: /告警|报警|警报/u, not: /怎么|如何|怎样|什么是|为什么|设置|一般|通常/u, elsewhere: '请在采集数据的那台电脑上，打开桌面程序的能碳管理查看。' },
    input: { type: 'object', properties: { project, all: { type: 'boolean', description: '已经恢复的也要看时填 true' } } }, output: { type: 'object', properties: { 告警: { type: 'array' } } },
    async run(input, ground) {
      const rows = await powers.alarms(!input.all);
      // Nothing read, nothing connected and truly no alarm are three different answers.
      if (!rows) throw new ActionFault('没有读到告警数据，现在不知道有没有告警。请打开能碳管理查看采集是否在运行。');
      const all = await powers.sites(), several = all.length > 1;
      if (!rows.length && noDevices(all)) throw new ActionFault(notConnected);
      const sites = ground.project || input.project ? await plants(powers, input.project, ground) : all;
      const name = sites.length === 1 ? sites[0]!.name : '本机全部厂区', which = several ? { 说明: '告警没有写明属于哪个厂区，这里是这台电脑上的全部告警' } : {}, note = several ? '告警没有写明属于哪个厂区，这里列出这台电脑上的全部告警。' : undefined;
      if (!rows.length) return { data: { 告警: input.all ? '没有告警记录' : '没有还在持续的告警', ...which }, cards: [{ type: 'ALARM', title: several ? '本机全部厂区' : name, status: '没有告警', tone: 'GOOD', ...(note ? { note } : {}), source: '本机采集', open, openLabel: '打开能碳管理' }] };
      const data = { 共有: fact('告警', `${rows.length} 条`, '本机采集'), 告警: rows.slice(0, 15).map(row => ({ 名称: row.title, 级别: row.level, 情况: fact(row.title, row.text, '本机采集'), 开始: fact(`${row.title}开始`, momentText(row.started), '本机采集'), 状态: row.state, 处理: row.stage })), ...which };
      const card = one(rows[0]!);
      return { data, cards: [rows.length === 1 ? { ...card, ...(note ? { note } : {}) } : { type: 'ALARM', title: several ? '本机全部厂区' : name, status: `${rows.length} 条`, tone: 'WARN', rows: [['最早开始', momentText(rows.map(row => row.started).sort()[0]!)], ['还没确认', `${rows.filter(row => row.stage === '待确认').length} 条`]],
        items: rows.slice(0, 20).map(row => ({ title: row.title, text: [row.level, row.text, momentText(row.started), row.stage].join('，') })), ...(note ? { note } : {}), source: '本机采集', open, openLabel }] };
    },
  };
  return { module: 'alarms', title: '告警', actions: [read], notForAi: { alarm_action: '确认和处理告警要留下是谁做的，第 3 步再接入', alarm_save: '告警条件第 3 步再接入，现在在能碳管理里设置', alarm_settings: '告警条件第 3 步再接入，现在在能碳管理里设置',
    alarm_wx_bind: '绑定微信要由用户扫码', alarm_wx_open: '绑定微信要由用户扫码', alarm_notice_status: '提醒的发送情况在告警设置页面查看' } };
}
