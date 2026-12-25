/** Dates, money and counts as the admin pages show them, always in Beijing time. */
type Moment = string | null | undefined;
const zone = { timeZone: 'Asia/Shanghai', hour12: false } as const;
const days = new Intl.DateTimeFormat('zh-CN', { ...zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const minutes = new Intl.DateTimeFormat('zh-CN', { ...zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 3 });

export const day = (value: Moment) => value ? days.format(new Date(value)).replaceAll('/', '-') : '—';
export const minute = (value: Moment) => value ? minutes.format(new Date(value)).replaceAll('/', '-') : '—';
export const yuan = (value: number | string | null | undefined) => value == null ? '—' : currency.format(Number(value));
export const fen = (value: number | null | undefined) => value == null ? '—' : yuan(value / 100);
export const points = (value: number | null | undefined) => value == null ? '—' : `${value.toLocaleString('zh-CN')} 点`;
