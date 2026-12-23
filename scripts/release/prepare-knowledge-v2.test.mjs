import assert from 'node:assert/strict';
import test from 'node:test';
import { planArticleIds, rewriteLinks } from './prepare-knowledge-v2.mjs';

test('existing IDs are reused only at the same visibility and reserved source IDs cannot collide', () => {
  const entry = { key: 'pv-10', sourceKey: 'PV-ARTICLE-10', existingId: null, proposedArticle: { visibility: 'LOGIN' } };
  const exact = { id: 'KN-05-0009', kind: 'KNOWLEDGE', visibility: 'LOGIN', publishedVisibility: 'LOGIN', activeVersion: 1 };
  assert.equal(planArticleIds([entry], [exact]).get(entry.sourceKey), exact.id);
  assert.equal(planArticleIds([entry], [{ ...exact, visibility: 'GUEST', publishedVisibility: 'GUEST' }]).get(entry.sourceKey), entry.sourceKey);
  assert.throws(() => planArticleIds([entry], [{ ...exact, id: entry.sourceKey }]), /occupied/);
});

test('inline links in tables resolve to stable article IDs and unknown internal targets fail', () => {
  const ids = new Map([['pv-10', 'KN-05-0009'], ['SG-FINANCE', 'SG-FINANCE']]);
  assert.equal(rewriteLinks('| [并网计量](../专题/pv/10/index.html) | [财务](knowledge:SG-FINANCE) |', ids),
    '| [并网计量](knowledge:KN-05-0009) | [财务](knowledge:SG-FINANCE) |');
  assert.throws(() => rewriteLinks('[遗漏](../专题/pv/99/index.html)', ids), /Unknown knowledge target/);
});
