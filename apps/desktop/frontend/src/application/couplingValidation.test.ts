import { expect, it } from 'vitest';
import { couplingIssueMessage, unreadReason } from './couplingValidation';

it('tells data that did not arrive from data that nobody published', () => {
  const said = (cause: unknown) => couplingIssueMessage([{ model: 'PV', field: 'capacityTier', reason: unreadReason(cause) }]);
  for (const cause of ['WEATHER_HTTP_409', 'WEATHER_NETWORK_UNAVAILABLE', new Error('HTTP_503'), new TypeError('Failed to fetch')]) expect(said(cause)).toContain('这次没有取到，请检查网络后再试');
  expect(said('PV_RUNTIME_IDENTITY_INVALID')).toContain('请重新安装电脑版');
  for (const cause of [new Error('PV_TARIFF_MISSING'), undefined]) expect(said(cause)).toBe('光伏：装机容量推荐暂无适用的资料。');
});
