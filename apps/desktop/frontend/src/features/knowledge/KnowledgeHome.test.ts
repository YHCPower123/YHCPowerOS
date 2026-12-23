import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KnowledgeCard, KnowledgeSnapshot } from "../../../../../../packages/domain/src/platformKnowledge";
import KnowledgeWorkspace from "./KnowledgeWorkspace.vue";
import { knowledgeHomeOf, readKnowledgeHome } from "./knowledgeHome";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../../infrastructure/desktopBridge", () => ({ invokeDesktopCommand: invoke }));

const card = (id: string, categoryId: string, order: number): KnowledgeCard => ({
  id, version: 1, title: `文章 ${id}`, summary: `简介 ${id}`, categoryId, sourceVersion: "1", kind: "KNOWLEDGE", publishedAt: "2026-12-01T00:00:00Z",
  layers: [{ id: "ARTICLE", text: `正文 ${id}` }], sources: [], externalSource: null, visibility: "LOGIN", canRead: true, reader: { order },
});
const library: KnowledgeSnapshot = {
  schemaVersion: 1, revision: 9, retrieval: [], featured: ["PV-3", "ES-2"],
  categories: [{ id: "PV", label: "光伏系统", position: 1 }, { id: "ES", label: "储能系统", position: 2 }],
  cards: [...Array.from({ length: 8 }, (_, n) => card(`PV-${n}`, "PV", n + 1)), ...Array.from({ length: 6 }, (_, n) => card(`ES-${n}`, "ES", n + 20))],
};
const names = (view: ReturnType<typeof mount>) => view.findAll(".knowledge-card").map(item => item.attributes("aria-label"));
const page = (connected = true) => mount(KnowledgeWorkspace, { props: { category: "", connected, available: true } });

describe("first page of the knowledge library", () => {
  beforeEach(() => { localStorage.clear(); invoke.mockReset(); });
  afterEach(() => localStorage.clear());

  it("shows categories and the chosen articles, and the whole list on request", async () => {
    invoke.mockResolvedValue(library);
    const view = page();
    await flushPromises();
    expect(view.findAll(".knowledge-category-card").map(item => item.text())).toEqual([
      expect.stringContaining("8 篇"), expect.stringContaining("6 篇")]);
    expect(names(view)).toEqual(["查看文章 PV-3", "查看文章 ES-2"]);
    await view.findAll("button").find(item => item.text() === "查看全部文章")!.trigger("click");
    expect(names(view)).toHaveLength(14);
    await view.findAll("button").find(item => item.text() === "知识库首页")!.trigger("click");
    expect(names(view)).toHaveLength(2);
    await view.get(".knowledge-category-card").trigger("click");
    expect(view.emitted("category")).toEqual([["PV"]]);
    await view.get('input[aria-label="搜索文章"]').setValue("文章 ES-5");
    expect(names(view)).toEqual(["查看文章 ES-5"]);
    view.unmount();
  });

  it("is there at once on the next visit and opens a chosen article when the text arrives", async () => {
    invoke.mockResolvedValue(library);
    const first = page();
    await flushPromises();
    first.unmount();
    expect(localStorage.getItem("yhcpower.knowledge.home.v1")).not.toContain("正文");

    let deliver = (_: KnowledgeSnapshot) => {};
    const later = new Promise<KnowledgeSnapshot>(resolve => { deliver = resolve; });
    invoke.mockReset().mockImplementation(() => later);
    const view = page();
    expect(names(view)).toEqual(["查看文章 PV-3", "查看文章 ES-2"]);
    expect(view.text()).not.toContain("正在读取");
    expect(view.emitted("navigation")?.[0]?.[0]).toHaveLength(2);
    await view.get(".knowledge-card").trigger("click");
    expect(view.get(".knowledge-reader").text()).toContain("正在打开正文");
    deliver(library);
    await flushPromises();
    expect(view.get(".knowledge-reader").text()).toContain("正文 PV-3");
    view.unmount();
  });

  it("asks a visitor to sign in when the library cannot be read, and never keeps the page waiting", async () => {
    invoke.mockResolvedValue(library);
    const first = page();
    await flushPromises();
    first.unmount();
    invoke.mockReset().mockRejectedValue(new Error("offline"));
    const view = page(false);
    await flushPromises();
    expect(names(view)).toHaveLength(2);
    await view.get(".knowledge-card").trigger("click");
    await flushPromises();
    expect(view.emitted("login")).toHaveLength(1);
    expect(view.find(".knowledge-reader").exists()).toBe(false);
    view.unmount();
  });

  it("keeps a small library as one list and ignores a damaged saved page", () => {
    expect(knowledgeHomeOf({ ...library, cards: library.cards.slice(0, 5) })).toBeNull();
    expect(knowledgeHomeOf({ schemaVersion: 1, revision: 9, retrieval: [], categories: library.categories, cards: library.cards })?.featured.map(item => item.id)).toEqual(["PV-0", "ES-0"]);
    for (const saved of ["{", "{}", '{"schemaVersion":1,"revision":1,"categories":[{}],"featured":[]}']) {
      localStorage.setItem("yhcpower.knowledge.home.v1", saved);
      expect(readKnowledgeHome()).toBeNull();
    }
  });
});
