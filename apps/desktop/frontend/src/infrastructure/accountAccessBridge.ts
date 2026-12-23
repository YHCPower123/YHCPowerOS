import { invokeDesktopCommand } from './desktopBridge';

/** What the present account may use on this client; without an account, what a visitor may use. */
export const readAccountAccess = (accountEpoch: number | null): Promise<unknown> =>
  invokeDesktopCommand('read_account_access', { accountEpoch });
