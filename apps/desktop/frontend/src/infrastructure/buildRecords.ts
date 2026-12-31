import type { BuildPort } from '../application/buildRecords';
import { isWebEdition } from '../application/webEdition';
import { invokeDesktopCommand } from './desktopBridge';

export const base64 = (data: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '');
  reader.onerror = () => reject(Error('BUILD_LOCAL_FAILED'));
  reader.readAsDataURL(data);
});

/** The desktop program keeps every file on this computer (build_files.rs); the browser only asks the website. */
export function createBuildPort(accountEpoch: number, web = isWebEdition()): BuildPort {
  const ask = <T>(command: string, args: Record<string, unknown>) => invokeDesktopCommand<T>(command, { accountEpoch, ...args });
  const build = (project: string) => `/api/v2/account/projects/${project}/build`, orders = (project: string) => `/api/v2/account/projects/${project}/orders`, upkeep = (project: string) => `/api/v2/account/projects/${project}/upkeep`, sale = (project: string) => `/api/v2/account/projects/${project}/sale`;
  return {
    epoch: accountEpoch,
    record: (project, order) => ask('account_build', { method: 'GET', path: order ? `${orders(project)}/${order}` : build(project), body: null }),
    orders: (project, method = 'GET', id, body) => ask('account_build', { method, path: orders(project) + (id ? `/${id}` : ''), body: body ?? null }),
    upkeep: (project, method = 'GET', tail = '', body) => ask('account_build', { method, path: upkeep(project) + tail, body: body ?? null }),
    serials: (project, device) => ask('account_build', { method: 'GET', path: `${upkeep(project)}/devices/${device}`, body: null }),
    sale: (project, method = 'GET', tail = '', body) => ask('account_build', { method, path: sale(project) + tail, body: body ?? null }),
    review: (project, method = 'GET', tail = '', body) => ask('account_build', { method, path: `/api/v2/account/projects/${project}/review${tail}`, body: body ?? null }),
    packs: (project, method = 'GET', tail = '', body) => ask('account_build', { method, path: `/api/v2/account/projects/${project}/financing${tail}`, body: body ?? null }),
    green: (project, method = 'GET', tail = '', body) => ask('account_build', { method, path: `/api/v2/account/projects/${project}/green${tail}`, body: body ?? null }),
    addGreen: async (project, use, { name, mime, data }) => ask('add_green_file', { project, certificate: use, name, mime, ...(web ? { data } : { base64: await base64(data) }) }),
    readGreen: (project, file) => ask('read_green_file', { project, file: file.id, sha256: file.sha256 }),
    saleBill: (project, bill) => ask('account_build', { method: 'GET', path: `${sale(project)}/bills/${bill}`, body: null }),
    salePrices: (project, month) => ask('account_build', { method: 'GET', path: `${sale(project)}/prices/${month}`, body: null }),
    ownShares: (tail = '', code) => ask('account_build', { method: tail ? 'POST' : 'GET', path: `/api/v2/account/project-shares${tail}`, body: tail ? { code } : null }),
    change: (project, method, tail, body) => ask('account_build', { method, path: build(project) + tail, body: body ?? null }),
    templates: (method = 'GET', id, body) => ask('account_build', { method, path: `/api/v2/account/build-templates${id ? `/${id}` : ''}`, body: body ?? null }),
    add: async (project, step, { data, ...file }) => ask('add_build_file', { project, step, ...file, ...(web ? { data } : { base64: await base64(data) }) }),
    read: (project, file) => ask('read_build_file', { project, file: file.id, sha256: file.sha256 }),
    local: web ? null : {
      list: (project, sha256) => ask('build_files_here', { project, sha256 }),
      keep: (project, file) => ask('keep_build_file', { project, file: file.id, sha256: file.sha256 }),
      send: (project, id) => ask('send_build_file', { project, id }),
      drop: (project, id) => ask('drop_build_file', { project, id }),
    },
  };
}
