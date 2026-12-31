import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import TeamSection from './TeamSection.vue';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: invoke }));
const person = (id: string, role: string, me = false) => ({ id, name: id, role, joinedAt: '2026-12-31T00:00:00Z', me });
const team = (role: string, members: unknown[]) => ({ canCreate: false, team: { id: 't', name: '示例队', role, seats: 20, active: true, members, invites: [] } });

const alone = { stubs: { TeamWallet: true, TeamLibrary: true } };

it('says what happens to shared projects before somebody leaves or is taken out', async () => {
  invoke.mockResolvedValue(team('MEMBER', [person('boss', 'OWNER'), person('own', 'MEMBER', true)]));
  const leaving = mount(TeamSection, { props: { epoch: 1, connected: true }, global: alone });
  await flushPromises();
  await leaving.get('[data-team-remove]').trigger('click');
  expect(leaving.get('[data-team-asking]').text()).toContain('退出后，您共享给团队的项目会留在团队，由负责人接手。');
  expect(invoke).toHaveBeenCalledTimes(1);
  invoke.mockResolvedValue(team('OWNER', [person('own', 'OWNER', true), person('member', 'MEMBER')]));
  const removing = mount(TeamSection, { props: { epoch: 1, connected: true }, global: alone });
  await flushPromises();
  await removing.get('[data-team-remove]').trigger('click');
  expect(removing.get('[data-team-asking]').text()).toContain('这位成员共享给团队的项目会留在团队，由负责人接手。');
  await removing.get('[data-team-sure]').trigger('click');
  expect(invoke).toHaveBeenLastCalledWith('account_team', { accountEpoch: 1, method: 'DELETE', tail: '/members/member', body: null });
});
