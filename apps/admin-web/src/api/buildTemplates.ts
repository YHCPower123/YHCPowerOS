import { catalogFetch } from '../lib/acceptanceSession';

/** A list of steps that the 工程记录 of a project starts from. */
/** For 工程记录, or for 运维工单. */
export type TemplateUse = 'BUILD' | 'ORDER';
export type StepField = { label: string; type: 'TEXT' | 'NUMBER' | 'DATE' };
export type TemplateStep = { name: string; hint: string; mark: 'SIGN' | 'GRID' | null; photos: boolean; fields: StepField[] };
export type BuildTemplate = Readonly<{ id: string; name: string; kind: string; use: TemplateUse; steps: readonly TemplateStep[]; own: boolean; updatedAt: string }>;
export type TemplateInput = { name: string; kind: string; use: TemplateUse; steps: TemplateStep[] };

export const projectKinds: Readonly<Record<string, string>> = { CI: '工商业光伏', HOUSEHOLD: '户用光伏', GROUND: '地面电站', WIND: '风电', STORAGE: '储能', CHARGING: '充电站', MIXED: '多种组合' };
const refusals: Readonly<Record<string, string>> = {
  BUILD_TEMPLATE_NAME_TAKEN: '已经有同名的模板了，请换一个名称。',
  BUILD_TEMPLATE_UNKNOWN: '没有找到这个模板，请刷新页面。',
  BUILD_UNAVAILABLE: '暂时读不到模板，请稍后再试。',
  ADMIN_OWNER_REQUIRED: '模板由负责人修改。',
};

async function request(path: string, method = 'GET', body?: unknown): Promise<BuildTemplate[]> {
  let response: Response;
  try {
    response = await catalogFetch('/api/v2/admin/build-templates' + path, method === 'GET' ? undefined : { method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch (reason) { throw reason instanceof TypeError ? new Error('暂时连不上服务器，请稍后再试。') : reason; }
  const value = await response.json().catch(() => null) as { detail?: unknown; templates?: BuildTemplate[] } | null;
  if (response.ok && value?.templates) return value.templates;
  throw new Error((typeof value?.detail === 'string' && refusals[value.detail]) || (response.status === 422 ? '有内容没有填对，请核对后再试。' : '没有成功，请稍后再试。'));
}

export const buildTemplates = {
  load: () => request(''),
  add: (input: TemplateInput) => request('', 'POST', input),
  save: (id: string, input: TemplateInput) => request('/' + id, 'PUT', input),
  drop: (id: string) => request('/' + id, 'DELETE'),
};
