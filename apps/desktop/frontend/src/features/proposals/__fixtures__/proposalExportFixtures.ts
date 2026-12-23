// Deterministic rendering fixtures only. Never imported by a product business entry.
import { emptyBill } from '../../../application/couplingProjection';
import { emptyProposalSettings, type OpenProposal, type ProposalCompany } from '../proposalModels';
import { makeProposalDocument, type projectProposalData } from '../proposalDocument';
import { newProductDraft, type ProductRecord } from '../../../application/productCatalog';
import { couplingProductKey } from '../../../application/couplingCatalog';
import { equipmentIllustration } from './equipmentIllustration';
import type { ProposalDocument } from '../proposalRender';

// Test-owned 360x60 geometric stripe image; never a default or a company trademark.
export const SYNTHETIC_WIDE_LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAWgAAAA8CAIAAADE77fXAAABdElEQVR4nO3UMRHAIAAEQVzEGhZwHAVpsYCGmxQ0O3MG9osfz5pXevd3JV5e3v8NQ/Py8tYcBy8vb85x8PLy5hwHLy9vznHw8vLmHAcvL2/OcfDy8uYcBy8vb85x8PLy5hwHLy9vznHw8vLmHAcvL2/OcfDy8uYcBy8vb85x8PLy5hwHLy9vznHw8vLmHAcvL2/OcfDy8uYcBy8vb85x8PLy5hwHLy9vznHw8vLmHAcvL2/OcfDy8uYcBy8vb85x8PLy5hwHLy9vznHw8vLmHAcvL2/OcfDy8uYcBy8vb85x8PLy5hwHLy9vznHw8vLmHAcvL2/OcfDy8uYcBy8vb85x8PLy5hwHLy9vznHw8vLmHAcvL2/OcfDy8uYcBy8vb85x8PLy5hwHLy9vznHw8vLmHAcvL2/OcfDy8uYcBy8vb85x8PLy5hwHLy9vznHw8vLmHAcvL2/OcfDy8uYcBy8vb85x8PLy5hwHLy9vznHw8vLmDvO/7KY2Z6HsAAAAAElFTkSuQmCC';

export function proposalExportFixtures(qa = true) {
  const timestamps = Array.from({ length: 8760 }, (_, hour) => new Date(Date.UTC(2026, 0, 1, hour)).toISOString().slice(0, 19));
  const company: ProposalCompany = { id: 'synthetic-issuer', version: 1,
    name: '合成验收专用超长中文企业品牌名称与新能源综合服务能力展示有限责任公司（仅供版式测试）',
    logo: SYNTHETIC_WIDE_LOGO, introduction: '确定性渲染夹具，不是客户方案。',
    address: '', website: '', phone: '', cases: [{ name: '合成案例 A', description: '仅供渲染验收，不代表真实交付。' }], contacts: [] };
  return [false, true].map(coupled => {
    const key = coupled ? 'pv-storage' : 'storage';
    const bill = emptyBill('2027-01');
    bill.userEnergyEntered = true;
    bill.months = bill.months.map(row => ({ ...row, totalKwh: '100000', reportedTotalKwh: '100000',
      bandKwh: ['0', '30000', '40000', '30000', null], bandPrices: ['1.2', '1', '0.5', '0.25', null] }));
    const models = [{ modelCode: 'STORAGE', physical: { capacityKw: '125', capacityKwh: '261' } },
      ...(coupled ? [{ modelCode: 'PV', physical: { capacityKw: '200', capacityKwh: null } }] : [])];
    const exact = (value: string) => ({ numerator: value, denominator: '1' });
    const physical = { models: models.map(model => ({ modelCode: model.modelCode, input: model.modelCode === 'PV' ? {
      timestamps, radiation: { reference: { countryCode: 'CN', regionObjectId: 'SYNTHETIC-SOLAR-REGION', sourceYear: 2024,
        resourceVersion: 'a'.repeat(64), artifactSha256: 'b'.repeat(64) }, unit: 'W/m2', ghi: timestamps.map(stamp => {
          const hour = Number(stamp.slice(11, 13)); return hour >= 6 && hour < 18 ? 400 : 0;
        }) },
    } : {} })) };
    const draft = newProductDraft('STORAGE');
    Object.assign(draft, { name: '合成储能设备（示意）', brand: '合成验收品牌', model: 'LAYOUT-S-A（合成）' });
    draft.parameters = { kind: 'STORAGE', ratedEnergyKwh: '261', ratedOutputPowerKw: '125' };
    const product: ProductRecord = { productId: 'fixture-storage', revision: 1, ownership: 'PLATFORM', status: 'PUBLISHED', configurationVersion: 'fixture-v1', priceVersion: 'fixture-price-v1', draft };
    const opened = {
      proposal: { number: 1, basis: 'INVESTOR', projectVersionId: 'SYNTHETIC-' + key },
      archive: { content: { projectName: coupled ? '合成光储耦合项目' : '合成单储能项目', couplingWorkspace: {
        input: { bill, modelInputs: { STORAGE: { productId: couplingProductKey(product) }, ...(coupled ? { PV: { moduleId: null } } : {}) }, common: { annualEnergyKwh: '1200000', monthlyEnergyKwh: Array(12).fill('100000'), transformerCapacityKva: '630' } },
        adopted: { sources: { products: [product] } },
      } }, calculation: { selection: { actual: { financeRequestId: 'finance', physicalRequestId: 'physical' } },
        records: { physical: { boundRequest: { payload: physical } } } } },
    } as unknown as OpenProposal;
    const result = {
      actual: { models, projection: { years: [{ year: 1, months: bill.months.map((month, index) => ({ month: month.month,
        generationKwh: { PV: exact(coupled ? String((index + 1) * 1000) : '0'), WIND: exact('0'), DIESEL: exact('0') },
        totals: { storageChargeKwh: exact(String(200 + index * 7)), storageDischargeKwh: exact(index === 0 ? '0' : String(150 + index * 3)) },
      })) }] } }, finance: { views: [], evaluation: { operatingYears: 1, discountRate: '0.08' } },
    } as unknown as ReturnType<typeof projectProposalData>;
    const settings = { ...emptyProposalSettings(), owner: 'SYNTHETIC 业主', introduction: '由固定合成归档输入生成；不登录、不保存项目、不执行专业测算。', selectedMonth: 1 };
    const document = makeProposalDocument(opened, result, settings, { id: 'v6-content-fixture', version: 1, name: 'V6 共用内容验收' }, company);
    if (qa) document.sections.push({ title: '合成口径与明细核验', metrics: [{ label: '零值', value: '0.00' }, { label: '负值', value: '-12.3400' }],
      afterMetrics: { title: '口径说明', lines: ['只核对渲染口径，不代表原生验收。'] },
      details: [{ title: '可编辑明细', table: { columns: ['名称', '值'], rows: [['字面文本', '=SYNTHETIC'], ['空值', '']] } }],
      charts: [{ title: '合成单日功率与电价', unit: 'kW', labels: ['00:00', '01:00', '02:00'], series: [{ name: '负荷', values: [0, null, 100] }],
        simulationTimeline: { colors: ['#1b54a1'], keys: ['load'], hourLabels: ['00:00', '01:00', '02:00'],
          bands: [{ label: '谷', parts: [{ color: '#7caed2', share: 1 }] }, { label: '谷', parts: [{ color: '#7caed2', share: 1 }] }, { label: '峰', parts: [{ color: '#c97e37', share: 1 }] }], price: { name: '购电价格', values: [0.25, 0.25, 0.75] } } },
        { title: '合成月度分档与次数', unit: 'kWh', labels: ['2026-01'], series: [], monthlyAnalysis: { bands: [{ key: 'VALLEY', label: '谷', color: '#7caed2' }],
          months: [{ month: '2026-01', measures: [{ key: 'charge', label: '充电', total: '100', bands: ['80'], bandLabel: '市电充电量',
            sources: [{ key: 'PV', label: '充光伏电量', color: '#c97e37', value: '20' }] }], metric: { kind: 'CYCLES', value: '1.2345' } }] } }],
    });
    if (qa) document.sections.push({ title: '合成宽表核验', table: {
      columns: ['计量点', '来源版本', '原始字段甲', '原始字段乙', '原始字段丙', '原始字段丁', '原始字段戊', '原始字段己'],
      rows: Array.from({ length: 4 }, (_, row) => ['合成表' + row, 'SYNTHETIC-v1', '0.00', '-12.3400', '待补', '原文本', '字段戊-' + row, '字段己-' + row]),
    } });
    return { key, models: models.map(model => model.modelCode), document };
  });
}

export const proposalBusinessFixtures = () => proposalExportFixtures(false);

// Embedded synthetic archive only. This fixture never reads a product gallery.
export async function loadFixtureEquipmentImages(document: ProposalDocument):Promise<ProposalDocument> {
  return {...document,sections:document.sections.map(section=>({...section,...(section.equipment?{
    equipment:section.equipment.map(item=>item.media?{...item,image:equipmentIllustration}:item)
  }:{})}))};
}
