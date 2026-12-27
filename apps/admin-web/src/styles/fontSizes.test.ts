import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

// Every page takes its text sizes from admin-pages.css. These few draw their own: the frame of the admin, dense tables, a chart, old pages without a menu entry.
const own = new Set(['App.vue', 'components/DailyBars.vue', 'components/tools/LoadPreview.vue', 'components/catalog-import/TariffMonthlyMatrix.vue',
  'components/catalog-import/TouReviewMatrix.vue',
  'views/CatalogCapabilitiesView.vue', 'views/BaseDataManagementView.vue']);
const root = resolve(import.meta.dirname, '..');

it('lets pages use only the shared text sizes', () => {
  const wrong = (readdirSync(root, { recursive: true }) as string[]).map(name => name.replaceAll('\\', '/'))
    .filter(name => name.endsWith('.vue') && !own.has(name))
    .filter(name => /font-size:(?!\s*(?:var\(--yhc-text-|inherit))/.test(readFileSync(resolve(root, name), 'utf8')));
  expect(wrong).toEqual([]);
});
