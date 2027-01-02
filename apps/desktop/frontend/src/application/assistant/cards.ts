import type { Card, CardType } from './registry';
/**
 * Every kind of card is declared here once: its name, and the parts of it from top to bottom. Both looks, 工作台账 and
 * 项目看板, draw a card from this one line. A part without data is left out by itself.
 */
export type Part = 'FIGURES' | 'STAGES' | 'YEARS' | 'BANDS' | 'READINGS' | 'TABLE' | 'REFS' | 'ROWS';
export const cardKinds: Readonly<Record<CardType, { name: string; parts: readonly Part[] }>> = {
  PROJECT: { name: '项目档案', parts: ['STAGES', 'FIGURES', 'ROWS'] },
  LIST: { name: '清单', parts: ['TABLE'] },
  CALCULATION: { name: '测算结果', parts: ['FIGURES', 'YEARS', 'ROWS'] },
  PROPOSAL: { name: '方案', parts: ['FIGURES', 'ROWS', 'TABLE'] },
  DEVICE: { name: '设备', parts: ['FIGURES', 'READINGS', 'ROWS'] },
  ALARM: { name: '告警', parts: ['ROWS', 'TABLE'] },
  BILL: { name: '电费单', parts: ['BANDS', 'FIGURES', 'ROWS'] },
  KNOWLEDGE: { name: '知识库', parts: ['REFS'] },
  MEMORY: { name: '记忆', parts: [] },
  DRAFT: { name: '测算资料', parts: ['ROWS'] },
  NOTICE: { name: '提示', parts: ['ROWS'] },
};
const holds: Readonly<Record<keyof Pick<Card, 'figures' | 'rows' | 'bands' | 'items' | 'readings' | 'stages' | 'years'>, readonly Part[]>> = {
  figures: ['FIGURES'], rows: ['ROWS'], bands: ['BANDS'], items: ['TABLE', 'REFS'], readings: ['READINGS'], stages: ['STAGES'], years: ['YEARS'] };
/** What a card carries that its kind has no place for; it would be lost in both looks. */
export const homeless = (card: Card): string[] => Object.entries(holds).filter(([key, parts]) => card[key as keyof typeof holds]?.length && !parts.some(part => cardKinds[card.type].parts.includes(part))).map(([key]) => key);
