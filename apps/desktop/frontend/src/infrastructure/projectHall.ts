import type { HallPort } from '../application/projectHall';
import { isWebEdition } from '../application/webEdition';
import { base64 } from './buildRecords';
import { invokeDesktopCommand } from './desktopBridge';

export function createHallPort(accountEpoch: number, web = isWebEdition()): HallPort {
  const ask = <T>(method: string, tail: string, body?: object) => invokeDesktopCommand<T>('account_build', { accountEpoch, method, path: `/api/v2/account/hall${tail}`, body: body ?? null });
  return {
    epoch: accountEpoch,
    overview: () => ask('GET', ''),
    points: () => ask('GET', '/map'),
    read: listing => ask('GET', `/listings/${listing}`),
    publish: (projectId, terms) => ask('POST', '/listings', { projectId, ...terms }),
    accept: code => ask('POST', '/accept', { code }),
    change: (listing, method, tail, body) => ask(method, `/listings/${listing}${tail}`, body),
    add: async (listing, to, { name, mime, data }) => invokeDesktopCommand('add_hall_file', { accountEpoch, listing, quote: 'quote' in to ? to.quote : null, kind: 'kind' in to ? to.kind : null, name, mime, ...(web ? { data } : { base64: await base64(data) }) }),
    file: (listing, file) => invokeDesktopCommand('read_hall_file', { accountEpoch, listing, file }),
  };
}
