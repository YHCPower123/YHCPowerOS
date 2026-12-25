import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import type { KnowledgeCard, KnowledgeSnapshot } from "../../../../../../packages/domain/src/platformKnowledge";
import KnowledgeWorkspace from "./KnowledgeWorkspace.vue";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../../infrastructure/desktopBridge", () => ({ invokeDesktopCommand: invoke }));

const text = "逆变器把直流变成交流。";
const full = (version = 1): KnowledgeCard => ({ id: "PV-03", version, title: "逆变器", categoryId: "PV", sourceVersion: "r1", kind: "KNOWLEDGE", summary: "摘要",
  publishedAt: "2026-12-01", externalSource: null, visibility: "LOGIN", canRead: true, sources: [], layers: [{ id: "ARTICLE", text: `${text}第${version}版` }] });
const library = (version = 1): KnowledgeSnapshot => ({ schemaVersion: 1, revision: version, categories: [{ id: "PV", label: "光伏", position: 1 }], retrieval: [],
  cards: [{ ...full(version), layers: [], contents: "OUTLINE" }] });
let version: number, article: () => Promise<KnowledgeCard>;
const asked = () => invoke.mock.calls.filter(([command]) => command === "read_knowledge_article").length;

beforeEach(() => {
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  version = 1;
  article = async () => full(version);
  invoke.mockReset().mockImplementation(async (command: string, input?: { refresh?: boolean }) => {
    if (command === "read_platform_knowledge") return input?.refresh ? library(version) : null;
    if (command === "read_knowledge_article") return article();
    if (command === "read_public_platform_knowledge") return null;
    throw Error("NOT_HERE");
  });
});
async function open(props = {}) {
  const view = mount(KnowledgeWorkspace, { props: { category: "PV", connected: true, available: true, accountEpoch: 1, ...props } });
  await flushPromises();
  return view;
}

it("lists the articles without their text and reads one when it is opened, once", async () => {
  const view = await open();
  expect(asked()).toBe(0);
  await view.get(".knowledge-card").trigger("click");
  await flushPromises();
  expect(view.get(".knowledge-reader").text()).toContain(text);
  (view.vm as unknown as { browse(): void }).browse();
  await flushPromises();
  await view.get(".knowledge-card").trigger("click");
  expect(view.get(".knowledge-reader").text()).toContain(text);
  expect(asked()).toBe(1);
  view.unmount();
});

it("keeps an unchanged article through an update and reads a changed one again", async () => {
  const view = await open();
  await view.get(".knowledge-card").trigger("click");
  await flushPromises();
  const update = async () => { await (view.vm as unknown as { $: { setupState: { load(refresh: boolean): Promise<void> } } }).$.setupState.load(true); await flushPromises(); };
  await update();
  expect(asked()).toBe(1);
  expect(view.get(".knowledge-reader").text()).toContain("第1版");
  version = 2;
  await update();
  expect(view.get(".knowledge-reader").text()).toContain("第2版");
  expect(asked()).toBe(2);
  view.unmount();
});

it("goes back to the list with a word when the article cannot be read", async () => {
  article = async () => { throw Error("WEB_HTTP_503"); };
  const view = await open();
  await view.get(".knowledge-card").trigger("click");
  await flushPromises();
  expect(view.find(".knowledge-reader").exists()).toBe(false);
  expect(view.text()).toContain("这篇文章暂时无法打开");
  view.unmount();
});

it("finds the quoted words after reading the article", async () => {
  const citation = { articleId: "PV-03", version: 1, title: "逆变器", sourceVersion: "r1", excerptId: "C1", section: "正文", text, sources: [] };
  const view = await open({ requestedCitation: citation });
  await flushPromises();
  expect(view.get(".knowledge-reader").text()).toContain(text);
  expect(view.emitted("reference-handled")).toHaveLength(1);
  view.unmount();
});
