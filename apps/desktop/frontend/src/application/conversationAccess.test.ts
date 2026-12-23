import {expect,it} from 'vitest';
import {conversationAccessCode,conversationAccessPrompt} from './conversationAccess';
it('only offers recharge for the authoritative insufficient-points reason',()=>{
 expect(conversationAccessCode(Error('SOURCE_POINTS_INSUFFICIENT'))).toBe('TOP_UP');
 for(const reason of ['402','HTTP 402','BILLING_UNAVAILABLE','NETWORK_FAILED','AI_PROVIDER_HTTP_401',undefined,{sourcePointsLow:true}])
  expect(conversationAccessCode(reason)).toBeNull();
 expect(conversationAccessCode('ACCOUNT_SESSION_REQUIRED')).toBe('LOGIN');
 expect(conversationAccessPrompt('TOP_UP')?.description).not.toMatch(/1,000|未扣|自动/);
 expect(conversationAccessPrompt(null)).toBeNull();
});
