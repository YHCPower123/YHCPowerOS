import {expect, it, vi} from 'vitest';
import {createSiteVisualAiTransport} from './siteVisualAi';

it('sends only the visual operation and selected image with the active account epoch', async () => {
  const invoke = vi.fn(async () => ({}));
  const transport = createSiteVisualAiTransport(7, invoke);
  const image = 'data:image/png;base64,AAAA';
  await transport.status();
  await transport.recognize({view: 'top', image});
  await transport.render({image});
  expect(invoke.mock.calls).toEqual([
    ['request_desktop_site_visual_ai', {accountEpoch: 7, operation: 'site-visual-status'}],
    ['request_desktop_site_visual_ai', {accountEpoch: 7, operation: 'site-recognize', image}],
    ['request_desktop_site_visual_ai', {accountEpoch: 7, operation: 'site-render', image}],
  ]);
});

it('forwards the confirmed quote, request ID, and equipment positions to the visual command', async () => {
  const invoke = vi.fn(async () => ({image: 'result', deductedPoints: 240}));
  const transport = createSiteVisualAiTransport(7, invoke);
  const billing = {ruleRevision: 3, requestId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'};
  const sceneDevices = [{kind: 'inverter' as const, x: 68, y: 64}];
  const viewContext = {view: 'left' as const, background: 'split' as const, horizonY: 58};
  await expect(transport.render({image: 'image', billing, sceneDevices, viewContext})).resolves.toMatchObject({deductedPoints: 240});
  expect(invoke).toHaveBeenCalledWith('request_desktop_site_visual_ai', {
    accountEpoch: 7, operation: 'site-render', image: 'image', billing, sceneDevices, viewContext,
  });
});

it('forwards the geometry references beside the main render image', async () => {
  const status = {renderGeometryReferences: true, renderDestination: 'test renderer'};
  const invoke = vi.fn(async (_command: string, {operation}: Record<string, unknown>) => (
    operation === 'site-visual-status' ? status : {image: 'result'}
  ));
  const transport = createSiteVisualAiTransport(7, invoke);
  const framing = {
    standardView: 'data:image/png;base64,AQ==',
    regions: 'data:image/png;base64,Ag==',
    photo: 'data:image/jpeg;base64,Aw==',
  };
  const image = 'data:image/png;base64,AA==';
  expect((await transport.status()).renderGeometryReferences).toBe(true);
  await transport.render({image, framing});
  expect(invoke).toHaveBeenLastCalledWith('request_desktop_site_visual_ai', {
    accountEpoch: 7, operation: 'site-render', image, framing,
  });
});
