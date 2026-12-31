import { catalogFetch } from '../lib/acceptanceSession';

/** A team of the team edition: who opened it, how many people are in it and how many seats it has. */
export type Team = Readonly<{ id: string; name: string; owner: string; members: number; seats: number; extraSteps: number; active: boolean; createdAt: string }>;
export type Teams = Readonly<{ teams: readonly Team[]; more: boolean; page: number; included: number; step: number }>;

const refusals: Readonly<Record<string, string>> = {
  TEAM_UNKNOWN: '没有找到这个团队，请刷新页面。',
  TEAM_SEATS_IN_USE: '团队里现在的人数比这个名额多，请先让对方减少成员。',
  TEAM_UNAVAILABLE: '暂时读不到团队，请稍后再试。',
  ADMIN_OWNER_REQUIRED: '名额由负责人调整。',
};

async function request(path: string, method = 'GET', body?: unknown): Promise<Teams> {
  let response: Response;
  try {
    response = await catalogFetch('/api/v2/admin/teams' + path, method === 'GET' ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (reason) { throw reason instanceof TypeError ? new Error('暂时连不上服务器，请稍后再试。') : reason; }
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  if (response.ok && value) return value as Teams;
  throw new Error((typeof value?.detail === 'string' && refusals[value.detail]) || '没有成功，请稍后再试。');
}

export const teams = {
  load: (search: string, page: number) => request(`?search=${encodeURIComponent(search)}&page=${page}`),
  seats: (id: string, extraSteps: number) => request('/' + id, 'PUT', { extraSteps }),
};
