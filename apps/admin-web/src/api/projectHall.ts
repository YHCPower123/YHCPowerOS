import { catalogFetch } from '../lib/acceptanceSession';

/** 项目大厅: single accounts that see it while it is hidden from everybody else. */
export type HallGrant = Readonly<{ userId: string; name: string; until: string | null; ended: boolean; note: string; changedBy: string }>;

async function request(path = '', method = 'GET', body?: object): Promise<readonly HallGrant[]> {
  const response = await catalogFetch(`/api/v2/admin/project-hall/grants${path}`, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
  const answer = await response.json().catch(() => null) as { grants?: HallGrant[]; detail?: { message?: string } } | null;
  if (response.ok && answer?.grants) return answer.grants;
  throw new Error(answer?.detail?.message || (response.status === 401 || response.status === 403 ? '当前账号不能修改，请用负责人账号登录。' : '操作没有完成，请稍后重试。'));
}
export const projectHallApi = {
  grants: () => request(),
  give: (userId: string, grant: { until: string | null; note: string }) => request(`/${encodeURIComponent(userId)}`, 'PUT', grant),
  take: (userId: string) => request(`/${encodeURIComponent(userId)}`, 'DELETE'),
};
