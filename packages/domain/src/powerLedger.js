// Checks the proof file of one day of the electricity ledger without asking the server. Plain JavaScript without
// imports, because the check page that users download carries this very file. The rules are the ones of
// services/platform-api/src/yhcpower_platform/power_ledger/ledger.py; a test compares both.
const bytes = text => new TextEncoder().encode(text);
const fromHex = hex => Uint8Array.from(hex.match(/../g) ?? [], pair => parseInt(pair, 16));
const toHex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
const digest = async data => new Uint8Array(await crypto.subtle.digest('SHA-256', data));
const join = (...parts) => { const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return all; };
export const fingerprint = async text => toHex(await digest(bytes(text)));

/** Rule R1: where the electricity of one record went, in Wh. */
export function allocate(energy, store, efficiency, capacity) {
  const { PV: pv = 0, IN: bought = 0, OUT: sold = 0, CHARGE: charge = 0, DISCHARGE: discharge = 0 } = energy;
  // Products of two large counts leave the exact range of numbers.
  const part = (a, b, whole) => Number(BigInt(a) * BigInt(b) / BigInt(whole));
  const load = Math.max(0, pv + bought + discharge - sold - charge);
  let pvLoad = Math.min(pv, load), disLoad = Math.min(discharge, load - pvLoad);
  const pvCharge = Math.min(pv - pvLoad, charge);
  let pvOut = pv - pvLoad - pvCharge, disOut = discharge - disLoad;
  const more = Math.max(0, sold - pvOut - disOut), a = Math.min(more, pvLoad), b = Math.min(more - a, disLoad);
  pvLoad -= a; pvOut += a; disLoad -= b; disOut += b;
  const gridCharge = charge - pvCharge;
  let heldPv = store[0] + part(pvCharge, efficiency, 1000), heldGrid = store[1] + part(gridCharge, efficiency, 1000);
  if (heldPv + heldGrid > capacity) { heldPv = part(capacity, heldPv, heldPv + heldGrid); heldGrid = capacity - heldPv; }
  const disPv = heldPv + heldGrid ? Math.min(heldPv, part(discharge, heldPv, heldPv + heldGrid)) : 0, disGrid = Math.min(heldGrid, discharge - disPv);
  return { flows: { pvLoad, pvCharge, pvOut, disLoad, disOut, gridLoad: load - pvLoad - disLoad, gridCharge }, load, disPv, store: [heldPv - disPv, heldGrid - disGrid] };
}

/** One fingerprint over all records of a day. */
export async function rootOf(leaves) {
  const over = async list => {
    if (list.length === 1) return digest(join(Uint8Array.of(0), list[0]));
    let half = 1;
    while (half * 2 < list.length) half *= 2;
    return digest(join(Uint8Array.of(1), await over(list.slice(0, half)), await over(list.slice(half))));
  };
  return toHex(await over(leaves.map(fromHex)));
}

const time = at => new Date((at + 8 * 3600) * 1000).toISOString().slice(11, 16);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = flows => Object.fromEntries(Object.entries(flows).sort(([a], [b]) => a < b ? -1 : 1));

async function keyOf(entry) {
  if (entry.algorithm !== 'Ed25519' || toHex(await digest(fromHex(entry.publicKey))).slice(0, 16) !== entry.id) return null;
  return crypto.subtle.importKey('raw', fromHex(entry.publicKey), 'Ed25519', false, ['verify']);
}

/** Checks one proof file. `ok` is null for what this browser cannot check. */
export async function verifyDay(proof) {
  if (proof?.format !== 'yhc-power-ledger-day' || proof.version !== 1 || !Array.isArray(proof.records) || !proof.records.length) throw Error('POWER_LEDGER_FILE_INVALID');
  const records = await Promise.all(proof.records.map(async r => ({ ...r, value: JSON.parse(r.body), print: await fingerprint(r.body) })));
  const replaced = new Set(records.map(r => r.value.replaces).filter(Boolean));
  const valid = records.filter(r => !replaced.has(r.value.seq)).sort((a, b) => a.value.from - b.value.from);
  const checks = [], add = (key, title, wrong, good) => checks.push({ key, title, ok: wrong === null ? null : !wrong.length, detail: wrong === null ? '这个浏览器不能核对签名，请换用新版的 Edge 或 Chrome。' : wrong.length ? wrong.slice(0, 5).join('；') : good });

  let unsigned = [];
  try {
    const keys = new Map();
    for (const k of proof.keys) keys.set(k.id, await keyOf(k));
    for (const r of records) {
      const key = keys.get(r.key);
      if (!key || !await crypto.subtle.verify('Ed25519', key, fromHex(r.signature), bytes('YHC-POWER-LEDGER-1\n' + r.body))) unsigned.push(`${time(r.value.from)} 的记录签名不对`);
    }
  } catch { unsigned = null; }
  add('signature', '签名', unsigned, `${records.length} 条记录都由登记的设备签名，内容没有改动`);

  const broken = [], start = Date.parse(proof.day + 'T00:00:00+08:00') / 1000, bySeq = new Map(records.map(r => [r.value.seq, r]));
  for (const { value: v } of records) {
    if (v.project !== proof.project) broken.push(`${time(v.from)} 的记录属于别的项目`);
    if (v.from < start || v.to > start + 86400 || v.to <= v.from) broken.push(`${time(v.from)} 的记录不在这一天`);
    const before = bySeq.get(v.seq - 1);
    const old = v.replaces ? bySeq.get(v.replaces)?.value : v;
    if (!old || old.from !== v.from || old.to !== v.to) broken.push(`${time(v.from)} 的更正找不到原来的记录`);
    if (before && before.print !== v.previous) broken.push(`${time(v.from)} 的记录和前一条接不上`);
  }
  valid.forEach(({ value: v }, i) => {
    const last = valid[i - 1]?.value;
    if (v.from !== (last ? last.to : start)) broken.push(`${time(v.from)} 之前缺少记录`);
    if (last) for (const role of Object.keys(v.meters)) if (v.meters[role][0] !== last.meters[role]?.[1]) broken.push(`${time(v.from)} 的电表读数和前一条接不上`);
  });
  if (proof.root && valid.at(-1).value.to !== start + 86400) broken.push('这一天的记录不完整');
  add('chain', '连续', broken, '时间没有缺口，电表读数首尾相接');

  const wrong = [];
  for (const { value: v } of records) {
    const energy = Object.fromEntries(Object.entries(v.meters).map(([role, [a, b]]) => [role, b - a]));
    const again = v.rule === 'R1' && Object.values(energy).every(e => e >= 0) ? allocate(energy, v.storeBefore, v.efficiency, v.capacity) : null;
    if (!again || !same(sorted(again.flows), sorted(v.flows)) || again.load !== v.load || again.disPv !== v.disPv || !same(again.store, v.storeAfter)) wrong.push(`${time(v.from)} 的去向和电表读数算出来的不一样`);
  }
  add('flows', '电量去向', wrong, '按电表读数重新计算，自用、储能和上网的电量都一致');

  const unowned = [], rights = new Map();
  for (const text of proof.rights) {
    const right = JSON.parse(text);
    if (right.project !== proof.project || Object.values(right.energy).some(p => p.parties.reduce((n, [, share]) => n + share, 0) !== 10000)) unowned.push('权属的比例合计不是 100%');
    rights.set(await fingerprint(text), right);
  }
  for (const { value: v } of records) if (!rights.has(v.right) || rights.get(v.right).from > v.from) unowned.push(`${time(v.from)} 的记录没有对应的权属`);
  add('right', '权属', unowned, '每条记录都对应当时有效的权属');

  if (proof.root) add('root', '当日指纹', await rootOf(records.map(r => r.print)) === proof.root ? [] : ['记录有增减或改动，和封存时不一致'], '和封存时完全一致');
  return { ok: checks.some(c => c.ok === false) ? false : checks.every(c => c.ok) ? true : null, project: proof.project, day: proof.day, closed: !!proof.root,
    devices: proof.keys.map(k => k.id), root: proof.root, records: records.length, checks,
    kwh: valid.reduce((sum, { value: v }) => sum + (v.meters.PV ? v.meters.PV[1] - v.meters.PV[0] : 0), 0) / 1000 };
}

// Carbon. The rules are the ones of carbon.py beside ledger.py. Amounts are whole grams, electricity whole Wh.
const MWH = 1000000n;
const columns = { use: 2, onSite: 3, sold: 4 };
const certified = (body, kind) => body.green.filter(use => use[0] === kind).reduce((sum, use) => sum + use[1], 0);
const gramsOf = (wh, factor) => Number(BigInt(Math.max(0, wh)) * BigInt(factor) / MWH);
const totalOf = (body, amount) => body.days.reduce((sum, day) => sum + day[columns[amount]], 0);

/** Which days a tonne of a booked month came from. Tonnes are counted in the order of time; the last one may be a part. */
export function tonneOf(body, gramsPerMwh, amount, number) {
  // Electricity whose certificate was sold comes off at the beginning of the month.
  const skipped = amount === 'sold' ? certified(body, 'CERT_SOLD') : 0, grams = body.grams[amount];
  if (!Number.isInteger(number) || number < 1 || (number - 1) * 1e6 >= grams) return null;
  const wh = tonnes => Number((BigInt(tonnes) * 1000000n * MWH + BigInt(gramsPerMwh) - 1n) / BigInt(gramsPerMwh));
  const first = skipped + wh(number - 1), last = Math.min(skipped + wh(number), totalOf(body, amount)), days = [];
  let at = 0;
  for (const day of body.days) {
    const next = at + day[columns[amount]], part = Math.min(next, last) - Math.max(at, first);
    if (part > 0) days.push({ day: day[0], wh: part });
    at = next;
  }
  return { grams: Math.min(1e6, grams - (number - 1) * 1e6), wh: last - first, days };
}

/** Checks the file of one month's carbon. With the proof files of its days it also checks the electricity behind it. */
export async function verifyMonth(proof, days = []) {
  if (proof?.format !== 'yhc-carbon-month' || proof.version !== 1 || typeof proof.body !== 'string' || !Array.isArray(proof.factors)) throw Error('POWER_LEDGER_FILE_INVALID');
  const body = JSON.parse(proof.body), checks = [], add = (key, title, wrong, good) => checks.push({ key, title, ok: !wrong.length, detail: wrong.length ? wrong.slice(0, 5).join('；') : good });
  const print = await fingerprint(proof.body), factors = new Map();
  for (const text of proof.factors) factors.set(await fingerprint(text), JSON.parse(text));
  add('root', '当月指纹', print === proof.fingerprint ? [] : ['内容有改动，和记账时不一致'], '和记账时完全一致');
  const average = factors.get(body.average), market = factors.get(body.market);
  add('factor', '排放因子', average && market ? [] : ['排放因子和记账时用的不一样'], [average, market].filter(Boolean).map(f => `${f.area}${f.year ? ` ${f.year} 年` : ''} ${f.gramsPerMwh / 1e6} kgCO₂/kWh`).join('，'));
  const wrong = [], length = new Date(Date.UTC(+body.month.slice(0, 4), +body.month.slice(5, 7), 0)).getUTCDate();
  if (body.days.some((d, i) => d[0] !== `${body.month}-${String(length - body.days.length + i + 1).padStart(2, '0')}`)) wrong.push('日期有缺口');
  const bought = totalOf(body, 'use'), used = certified(body, 'CERT_USED'), out = totalOf(body, 'sold'), sold = certified(body, 'CERT_SOLD');
  if (used > bought || sold > out) wrong.push('绿证对应的电量比实际电量还多');
  if (average && market) {
    const again = { use: gramsOf(bought, average.gramsPerMwh), market: gramsOf(bought - used, market.gramsPerMwh), onSite: gramsOf(totalOf(body, 'onSite'), average.gramsPerMwh), sold: gramsOf(out - sold, average.gramsPerMwh) };
    if (body.rule !== 'C1' || !same(sorted(again), sorted(body.grams))) wrong.push('按电量和排放因子算出来的碳量不一样');
  }
  add('amount', '碳量', wrong, '按每天的电量和排放因子重新计算，结果一致');
  const own = days.filter(d => d.project === body.project && d.day.startsWith(body.month));
  if (own.length) add('days', '对应的电量', own.filter(d => body.days.find(x => x[0] === d.day)?.[1] !== d.root).map(d => `${d.day} 的电量凭证和记账时用的不是同一份`), `${own.length} 天的电量凭证和记账时用的是同一份`);
  return { ok: checks.every(c => c.ok), project: body.project, day: body.month, closed: true, devices: [], root: print, records: body.days.length, kwh: 0, checks };
}
