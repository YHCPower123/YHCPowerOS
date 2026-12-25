// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { guardDesktopOnly, guardPreview, usableOnWeb } from './webEdition';

function page(html: string, guard: (event: Event) => void) {
  document.body.innerHTML = `<main>${html}</main>`;
  const main = document.querySelector('main')!;
  for (const type of ['click', 'mousedown', 'keydown']) main.addEventListener(type, guard, true);
  return (selector: string, event: Event = new MouseEvent('click', { bubbles: true, cancelable: true })) =>
    document.querySelector(selector)!.dispatchEvent(event);
}

it('opens the simulations and keeps management pages as layouts', () => {
  for (const screen of ['start', 'ai-chat', 'library', 'price-library', 'knowledge', 'products', 'coupling-workspace', 'pv-simulation-tool', 'storage-simulation-tool', 'project-workspace', 'project-ai'] as const) expect(usableOnWeb(screen)).toBe(true);
  for (const screen of ['iot-operations', 'scene-tools', 'optimization-tool', 'finance-tool'] as const) expect(usableOnWeb(screen)).toBe(false);
});

it('guides from every control of a layout page while tabs and return still work', () => {
  const open = vi.fn(), acted = vi.fn();
  const press = page('<button id="save">保存</button><select id="pick"></select><input id="text"><nav><button id="tab">储能</button></nav><button id="back">返回工具库</button><p id="copy">说明</p>',
    event => guardPreview(event, open));
  for (const id of ['save', 'tab', 'back']) document.getElementById(id)!.addEventListener('click', acted);
  press('#save');
  expect(open).toHaveBeenCalledTimes(1);
  expect(acted).not.toHaveBeenCalled();
  press('#tab'); press('#back'); press('#copy');
  expect(open).toHaveBeenCalledTimes(1);
  expect(acted).toHaveBeenCalledTimes(2);
  press('#pick', new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  expect(open).toHaveBeenCalledTimes(2);
  const typed = new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true });
  press('#text', typed);
  expect(typed.defaultPrevented).toBe(true);
  expect(open).toHaveBeenCalledTimes(3);
  press('#text', new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  expect(open).toHaveBeenCalledTimes(3);
});

it('stops only the marked controls of a usable page', () => {
  const open = vi.fn(), acted = vi.fn();
  const press = page('<button id="mine" data-desktop-only="我的产品">我的产品</button><button id="query">查询</button>', event => guardDesktopOnly(event, open));
  for (const id of ['mine', 'query']) document.getElementById(id)!.addEventListener('click', acted);
  press('#mine');
  expect(open).toHaveBeenCalledWith('我的产品');
  expect(acted).not.toHaveBeenCalled();
  press('#query');
  expect(acted).toHaveBeenCalledTimes(1);
});
