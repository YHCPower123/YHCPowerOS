import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const groups = [
  ['CH-01', '基础知识', 2], ['SG-SYSTEM-GUIDE', '系统介绍和使用', 18],
  ['CH-05', '光伏系统', 22], ['SG-STORAGE', '储能系统', 25],
  ['SG-WIND', '风电系统', 25], ['SG-CHARGING', '充电桩系统', 29],
  ['SG-ZERO-VPP', '微电网与耦合系统', 29],
];
const categoryAliases = new Map([['SG-BASICS', 'CH-01'], ['SG-MICROGRID', 'SG-ZERO-VPP']]);
const retained = ['KB-SYS-DELIVER', 'SG-AI', 'SG-REFERENCES', 'SG-DISPATCH'];
const sameTopic = new Map([['PV-ARTICLE-10', 'KN-05-0009']]);

// These guest articles keep their existing content and read permissions.
const successors = {
  'KB-BASIC-POWER': 'BF-ARTICLE-01',
  'KB-PV-CHECK': 'PV-ARTICLE-09', 'KB-PV-COMPARE': 'PV-ARTICLE-16',
  'KB-PV-PROFILE': 'PV-ARTICLE-12', 'KB-PV-SIZING': 'PV-ARTICLE-13',
  'KB-ES-COMPARE': 'ES-ARTICLE-19', 'KB-ES-DURATION': 'ES-ARTICLE-04',
  'KB-ES-PROFILE': 'ES-ARTICLE-13', 'KB-ES-STRATEGY': 'ES-ARTICLE-13',
  'KB-EV-COMBO': 'EVSE-ARTICLE-26', 'KB-EV-RESULT': 'EVSE-ARTICLE-28',
  'KB-EV-SITE': 'EVSE-ARTICLE-12', 'KB-EV-SIZING': 'EVSE-ARTICLE-14',
  'KB-WIND-COMBO': 'WIND-ARTICLE-19', 'KB-WIND-RESOURCE': 'WIND-ARTICLE-07',
  'KB-WIND-YIELD': 'WIND-ARTICLE-11', 'KB-VPP-RESPONSE': 'MG-ARTICLE-27',
  'SG-SERIES-PV': 'PV-GUIDE', 'SG-SERIES-STORAGE': 'ES-GUIDE',
  'SG-SERIES-CHARGE': 'EVSE-GUIDE', 'SG-SERIES-WIND': 'WIND-GUIDE',
};
const visuals = {
  'PV-GUIDE': ['commercial-lv', 'pv-assets'],
  'PV-ARTICLE-20': ['commercial-lv', 'pv-assets'],
  'PV-ARTICLE-09': ['commercial-lv'],
  'PV-ARTICLE-10': ['pv-grid-guide', 'commercial-lv'],
  'PV-ARTICLE-13': ['pv-assets', 'commercial-lv'],
  'ES-GUIDE': ['storage-ci-cabinet', 'ci-cabinet-interior', 'storage-flow'],
  'ES-ARTICLE-04': ['ci-cabinet-interior', 'storage-flow'],
  'EVSE-GUIDE': ['charge-depot', 'ev-vehicle-dc'],
  'EVSE-ARTICLE-12': ['charge-depot'],
  'EVSE-ARTICLE-14': ['charge-depot', 'ev-vehicle-dc'],
  'EVSE-ARTICLE-26': ['microgrid-grid-pv-storage-ev'],
  'WIND-GUIDE': ['wind-farm', 'wind-exterior'],
  'WIND-ARTICLE-19': ['microgrid-grid-wind-pv-storage'],
  'MG-ARTICLE-15': ['microgrid-grid-wind-pv-storage'],
  'MG-ARTICLE-16': ['microgrid-grid-pv-storage-ev'],
};

const idPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const parse = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function planArticleIds(entries, existing) {
  const byId = new Map(existing.map(row => [row.id, row]));
  const ids = new Map();
  const used = new Set();
  for (const entry of entries) {
    const { sourceKey, existingId, proposedArticle } = entry;
    const matching = byId.get(existingId ?? sameTopic.get(sourceKey));
    const replacement = matching?.kind === 'KNOWLEDGE'
      && matching.visibility === proposedArticle.visibility
      && (!matching.activeVersion || matching.publishedVisibility === proposedArticle.visibility);
    if (existingId && matching && !replacement) throw new Error('Existing article permission differs: ' + existingId);
    const stable = replacement ? matching.id : existingId ?? sourceKey;
    assert.ok(idPattern.test(stable), 'Invalid article ID: ' + stable);
    assert.ok(replacement || !byId.has(stable), 'Article ID occupied: ' + stable);
    assert.ok(!used.has(stable) && !ids.has(sourceKey), 'Duplicate article identity: ' + sourceKey);
    used.add(stable);
    ids.set(sourceKey, stable);
  }
  return ids;
}

export function rewriteLinks(text, ids) {
  return text.replace(/\]\(([^)\s]+)\)/g, (link, ref) => {
    const topic = /^(?:\.\.\/)?专题\/(pv|es|ev|wind|mg)\/(\d{2})\/index\.html$/.exec(ref);
    const key = topic ? topic[1] + '-' + topic[2] :
      ref.startsWith('knowledge:') ? ref.slice(10) :
      /^(?:\.\.\/)?articles\/([a-z0-9-]+)\.html$/.exec(ref)?.[1];
    if (key) {
      const id = ids.get(key);
      if (!id) throw new Error('Unknown knowledge target: ' + ref);
      return '](knowledge:' + id + ')';
    }
    if (!/^https:\/\//.test(ref)) throw new Error('Unresolved knowledge URL: ' + ref);
    return link;
  });
}

function prepare(source, handoff, inventory, out) {
  const baselines = parse(inventory);
  const byId = new Map(baselines.articles.map(row => [row.id, row]));
  const sourceJson = name => parse(path.join(source, '接入资料', name + '.json'));
  const articles = sourceJson('原生内容与接入');
  const release = parse(path.join(handoff, '150篇合并接入索引.json'));
  const inOrder = new Map(release.articles.map((row, index) => [row.key, { row, index }]));
  assert.equal(articles.length, 150);
  assert.equal(inOrder.size, articles.length);
  assert.equal(new Set(articles.map(row => row.key)).size, 150);
  const mapped = planArticleIds(articles, baselines.articles);
  const lookup = new Map(baselines.articles.map(row => [row.id, row.id]));
  for (const article of articles) {
    const id = mapped.get(article.sourceKey);
    lookup.set(article.sourceKey, id);
    lookup.set(article.key, id);
  }
  const demos = new Map(sourceJson('动态演示接入索引').map(row => [row.knowledgeId, row]));
  assert.equal(demos.size, 16);
  assert.equal([...demos.values()].reduce((n, demo) => n + demo.inline.length, 0), 102);

  const assetRoot = path.join(out, 'knowledge-v2');
  mkdirSync(out, { recursive: true });
  mkdirSync(assetRoot);
  const files = [];
  function add(file, bytes) {
    const target = path.join(assetRoot, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
    files.push({ path: file, bytes: bytes.length, sha256: digest(bytes) });
  }
  function copy(file, from = file) {
    const bytes = readFileSync(path.join(source, from));
    add(file, bytes);
  }
  function json(file, value) {
    writeFileSync(path.join(out, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  }

  const mappedRows = [];
  const entries = articles.map(article => {
    const { key, sourceKey, proposedArticle } = article;
    const { row, index } = inOrder.get(key);
    const id = mapped.get(sourceKey);
    const prior = byId.get(id);
    assert.ok(!prior?.draftChanged, 'Unpublished edits on reusable ID: ' + id);
    assert.equal(row.sourceKey, sourceKey);
    assert.equal(row.declaredExistingId ?? null, article.existingId ?? null);
    assert.equal(row.title, proposedArticle.title);
    const categoryId = categoryAliases.get(proposedArticle.categoryId) ?? proposedArticle.categoryId;
    assert.ok(groups.some(([key]) => key === categoryId));
    const layers = proposedArticle.layers.map(layer => ({...layer, text: rewriteLinks(layer.text, lookup)}));
    const { image, thumbnail } = article.coverAssets.landscape;
    assert.equal(image, row.knowledgeBaseOverview.image);
    assert.equal(thumbnail, row.knowledgeBaseOverview.thumbnail);
    assert.match(image, /^assets\/covers\/[a-z0-9-]+-landscape\.jpg$/);
    assert.match(thumbnail, /^assets\/thumbs\/[a-z0-9-]+-landscape\.jpg$/);
    const big = readFileSync(path.join(source, image));
    assert.ok(big.length <= 400_000 && big.length === article.coverAssets.landscape.bytes);
    add(image, big);
    copy(thumbnail);
    const cover = proposedArticle.coverImage;
    const b64 = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(cover)?.[1];
    assert.ok(b64 && Buffer.from(b64, 'base64').length <= 48 * 1024);
    const reader = { order: index + 1, thumbnail: '/' + 'knowledge-v2/' + thumbnail, image: '/knowledge-v2/' + image };
    const demo = demos.get(sourceKey);
    if (demo) {
      assert.match(demo.leadPlayer, /^demos\/\d{2}-[a-z0-9-]+\.html$/);
      const body = layers.find(layer => layer.id === 'B').text;
      const inline = demo.inline.map(clip => {
        assert.equal(clip.layer, 'B');
        assert.equal(body.split(clip.anchorText).length, 2);
        assert.match(clip.clipId, /^[a-z][a-z0-9-]{0,31}$/);
        assert.equal(clip.player, demo.leadPlayer + '?clip=' + clip.clipId);
        return { anchor: clip.anchorText, caption: clip.caption, id: clip.clipId };
      });
      const wrapper = readFileSync(path.join(source, demo.leadPlayer), 'utf8');
      assert.equal(wrapper.split('../原始资源/system/H5演示/assets/').length, 3);
      add(demo.leadPlayer, Buffer.from(wrapper.replaceAll('../原始资源/system/H5演示/assets/', '../runtime/')));
      reader.demo = { path: '/knowledge-v2/' + demo.leadPlayer, inline };
    }
    if (visuals[sourceKey]) reader.visualAssets = visuals[sourceKey];
    const replaces = Object.entries(successors).filter(([, preferred]) => preferred === sourceKey)
      .map(([previous]) => previous);
    if (replaces.length) reader.supersedes = replaces;
    mappedRows.push({ key, sourceKey, id, title: proposedArticle.title, categoryId,
      action: prior ? 'update-existing' : 'create', visibility: proposedArticle.visibility });
    return { id, baseRevision: prior?.revision ?? 0, desktop: prior ? prior.desktop : true, ai: prior ? prior.ai : true,
      content: { ...proposedArticle, categoryId, layers, reader } };
  });

  const compatibility = new Map(sourceJson('旧入口路由').map(row => [row.id, row]));
  const links = sourceJson('旧入口衔接草稿').map(({ id, article }) => {
    const row = byId.get(id);
    const route = compatibility.get(id);
    assert.ok(row && route && !row.draftChanged);
    assert.equal(article.visibility, row.publishedVisibility);
    const layers = article.layers.map(layer => ({ ...layer, text: rewriteLinks(layer.text, lookup) }));
    return { id, baseRevision: row.revision, desktop: row.desktop, ai: row.ai,
      content: { ...article, layers, reader: { links: route.targets.map(key => {
        const target = lookup.get(key);
        assert.ok(target);
        return target;
      }), direct: route.kind === 'direct' } } };
  });
  assert.equal(links.length, 7);
  assert.equal(links.filter(row => row.content.reader.direct).length, 3);
  for (const id of retained) assert.ok(byId.get(id)?.activeVersion && !links.some(row => row.id === id));
  const hideWhenReadable = Object.entries(successors).map(([id, target]) => {
    assert.ok(byId.get(id)?.activeVersion && mapped.has(target));
    return { oldId: id, preferredId: mapped.get(target) };
  });
  for (const file of ['runtime.js', 'runtime.css']) {
    copy('runtime/' + file, '原始资源/system/H5演示/assets/' + file);
  }
  const terms = sourceJson('名称与别名索引').entries.map(term => {
    const article = mapped.get('BF-ARTICLE-0' + term.article);
    const related = term.relatedArticles.map(link => {
      const id = mapped.get(link.contentKey);
      assert.ok(id, 'Missing term reference: ' + link.contentKey);
      return { id, title: link.title };
    });
    assert.ok(article);
    return { id: term.id, articleId: article, name: term.name, aliases: term.aliases, related };
  });
  const unitIndex = sourceJson('单位尺度索引');
  const termsById = new Map(terms.map(term => [term.id, term]));
  const units = unitIndex.units.map(unit => {
    assert.ok(termsById.has(unit.termId));
    return { ...unit, articleId: termsById.get(unit.termId).articleId };
  });
  const categories = groups.map(([id, label, count], index) => {
    assert.equal(entries.filter(row => row.content.categoryId === id).length, count);
    const prior = baselines.categories.find(row => row.id === id);
    assert.ok(prior);
    return { id, label, position: (index + 1) * 10, baseRevision: prior.revision };
  });

  const assetBytes = files.reduce((n, file) => n + file.bytes, 0);
  const revision = 'knowledge-150-v2-20261124';
  json('id-map.json', mappedRows);
  json('asset-manifest.json', { revision, assetBytes, files });
  json('content-release.json', { revision, database: baselines.database, expectedHead: baselines.head,
    categories, entries: [...entries, ...links], retained, hideWhenReadable });
  json('reference-index.json', { terms, units });
  console.log(JSON.stringify({ revision, articles: mappedRows.length, updated: mappedRows.filter(row => row.action === 'update-existing').length,
    legacy: links.length, files: files.length, assetBytes, terms: terms.length, units: units.length }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 6) throw new Error('Usage: prepare-knowledge-v2.mjs source handoff inventory output');
  prepare(...process.argv.slice(2));
}
