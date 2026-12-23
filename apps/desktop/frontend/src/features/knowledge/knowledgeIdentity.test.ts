import { describe, expect, it } from "vitest";
import { articleAnchor, focusArticleText } from "../../../../../../services/platform-api/src/yhcpower_platform/identity_oem/knowledge_identity.js";

const card = {id: "sample", version: 3, sourceVersion: "release", canRead: true, layers: [
  {id: "A", text: "## 同名\n\n同一句。"},
  {id: "B", text: "导语\r\n\r\n## 同名\r\n\r\n同一句。\r\n\r\n> 第二段。"},
]};
const citation = {articleId: "sample", version: 3, sourceVersion: "release", layerId: "B",
  section: "检索标签", text: "## 同名\n\n同一句。\n\n第二段。"};

function focus(data: typeof card, cite: typeof citation, annotated = true) {
  const reader = document.createElement("article");
  reader.innerHTML = '<h4>同名</h4><p>同一句。</p><h4>同名</h4><p>同一句。</p>';
  if (annotated) Array.from(reader.children).forEach((element, index) => {
    element.setAttribute("data-knowledge-layer", index < 2 ? "A" : "B");
    element.setAttribute("data-knowledge-line", String(index * 2 - (index > 1 ? 2 : 0)));
  });
  const anchor = articleAnchor(data, cite);
  if (anchor) focusArticleText(reader, cite, anchor, "h4", true);
  return Array.from(reader.children).findIndex(e => e.hasAttribute("tabindex"));
}

describe("knowledge citation position", () => {
  it("uses the matching source chapter for a multi-block quotation, independent of the search label", () => {
    expect(focus(card, citation)).toBe(2);
    expect(focus(card, citation, false)).toBe(2);
  });
  it("confines identical sentences to the verified layer, also in a combined desktop reader", () => {
    const same = {...citation, text: "同一句。"};
    expect(focus(card, same)).toBe(3);
    expect(focus(card, same, false)).toBe(3);
    expect(focus(card, {...same, layerId: ""})).toBe(-1);
  });
  it("does not select the first occurrence when the same layer is ambiguous", () => {
    const ambiguous = {...card, layers: [card.layers[0]!, {id: "B", text: "## 同名\n\n同一句。\n\n同一句。"}]};
    expect(focus(ambiguous, {...citation, text: "同一句。"})).toBe(-1);
  });
  it("does not follow a stale version, an unrelated layer or a locked card", () => {
    for (const change of [{version: 4}, {sourceVersion: "new"}, {layerId: "A"}, {text: ""}])
      expect(articleAnchor(card, {...citation, ...change})).toBeNull();
    expect(articleAnchor({...card, canRead: false}, citation)).toBeNull();
  });
});
