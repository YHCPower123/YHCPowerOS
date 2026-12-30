import { expect, it } from 'vitest';
import { pictureCame, pictureFailed, refusal } from './refusal';

const times = async (n: number, work: () => unknown) => { for (let i = 0; i < n; i++) await work(); };
it('speaks up after several refusals and stops when pictures come again', async () => {
  await times(9, () => pictureFailed(undefined));
  await times(9, () => pictureFailed({ status: 404 }));
  await times(9, () => pictureFailed({ status: 502 }));
  await times(3, () => pictureFailed({ status: 403 }));
  expect(refusal.value).toBeNull();
  await pictureFailed({ status: 403, body: new Blob(['{"msg":"no"}']) });
  expect(refusal.value).toEqual({ sure: false });
  await pictureFailed({ status: 403, body: new Blob(['{"msg":"配额超限"}']) });
  expect(refusal.value).toEqual({ sure: true });
  await times(11, pictureCame); expect(refusal.value).toEqual({ sure: true });
  await pictureFailed({ status: 403 }); await times(11, pictureCame); expect(refusal.value).not.toBeNull();
  pictureCame(); expect(refusal.value).toBeNull();
});
it('is sure about 429', async () => { await times(4, () => pictureFailed({ status: 429 })); expect(refusal.value).toEqual({ sure: true }); });
