// Match the UTF-8, sorted-key JSON input of knowledge.reading.source_fingerprint.
// Keep transport-only metadata out of the existing offline snapshot.
export function articleDigest(card) {
  const sort = value => Array.isArray(value) ? value.map(sort)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key,sort(value[key])]))
    : value;
  const fields = ['id','version','title','categoryId','sourceVersion','kind','summary','layers','sources','externalSource'];
  const data = JSON.stringify(sort(Object.fromEntries(fields.map(key => [key,card[key] ?? null]))));
  return Promise.resolve().then(() => crypto.subtle.digest('SHA-256',new TextEncoder().encode(data)))
    .then(digest => Array.from(new Uint8Array(digest),value => value.toString(16).padStart(2,'0')).join(''));
}

// Locate the exact quotation in the verified source. A search label need not
// be a rendered heading. Keep line numbers stable when stripping quote marks.
export function articleAnchor(card, citation) {
  if(!card || card.canRead===false || card.id!==citation.articleId || card.version!==citation.version ||
    card.sourceVersion!==citation.sourceVersion) return null;
  const plain = value => value.replace(/\r\n/g,'\n').replace(/^> /gm,'');
  const text = plain(citation.text || '').trim();
  if (!text) return null;
  const chapters = [];
  let found = null;
  for (const layer of card.layers) {
    const body = plain(layer.text);
    const offset = !citation.layerId || citation.layerId === layer.id ? body.indexOf(text) : -1;
    if (offset >= 0 && (found || body.indexOf(text, offset + 1) >= 0)) {
      // The article is readable, but choosing one of several hits would mislead.
      return {layerId: citation.layerId || '', section: '', ordinal: 0, line: null};
    }
    if (found) continue;
    const lines = layer.text.replace(/\r\n/g,'\n').split('\n');
    const line = offset < 0 ? lines.length - 1 : body.slice(0,offset).split('\n').length - 1;
    let section = '', headingLine = -1, fenced = false;
    for (let i = 0; i <= line; i++) {
      const raw = lines[i].trim();
      if (/^\x60{3,}/.test(raw)) fenced = !fenced;
      const heading = !fenced && /^##[ \t]+(.+)$/.exec(raw);
      if (heading) {
        section = heading[1];
        headingLine = i;
        chapters.push(section);
      }
    }
    if (offset >= 0) {
      const ordinal = section ? chapters.filter(title => title === section).length - 1 : 0;
      found = {layerId: layer.id, section, ordinal, line, headingLine};
    }
  }
  return found;
}

export function focusArticleText(root, citation, anchor, headingSelector, combined) {
  if (!root || anchor.line == null) return false;
  const rendered = [...root.querySelectorAll('[data-knowledge-layer]')];
  let target;
  if (rendered.length) {
    // Web retains source coordinates during Markdown rendering, including
    // the cover introduction. Ignore navigation, headings added by a demo, etc.
    const blocks = rendered.filter(el => el.dataset.knowledgeLayer === anchor.layerId);
    const hits = blocks.filter(el => Number(el.dataset.knowledgeLine) <= anchor.line &&
      anchor.line < Number(el.dataset.knowledgeEnd ?? Number(el.dataset.knowledgeLine) + 1));
    if (hits.length !== 1) return false;
    target = hits[0];
    if (target.matches('table, .catalog-table, ul, ol') && anchor.headingLine >= 0) {
      const title = blocks.find(el => Number(el.dataset.knowledgeLine) === anchor.headingLine);
      if (title?.matches(headingSelector)) target = title;
    }
  } else {
    // Desktop may render all chapters or just the selected layer.
    const headings = [...root.querySelectorAll(headingSelector)];
    const matches = headings.filter(el => el.textContent.trim() === anchor.section);
    const heading = matches[combined ? anchor.ordinal : 0];
    if (anchor.section && !heading) return false;
    const next = heading && headings[headings.indexOf(heading) + 1];
    const text = citation.text.replace(/\r\n/g,'\n').replace(/^> /gm,'').trim();
    const paragraphs = [...root.querySelectorAll('p, li, pre, blockquote')].filter(el =>
      el.textContent.trim() === text && (!heading || (heading.compareDocumentPosition(el) & 4)) &&
      (!next || (el.compareDocumentPosition(next) & 4)));
    target = paragraphs.length === 1 ? paragraphs[0] : heading;
  }
  if (!target) return false;
  target.tabIndex = -1;
  target.scrollIntoView?.({block:'start'});
  target.focus?.({preventScroll:true});
  return true;
}
