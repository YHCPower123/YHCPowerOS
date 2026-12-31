import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { KnowledgeSnapshot } from "../../../../../../packages/domain/src/platformKnowledge";
import KnowledgeWorkspace from "./KnowledgeWorkspace.vue";
import { membershipKey } from '../../application/membership';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../../infrastructure/desktopBridge", () => ({ invokeDesktopCommand: invoke }));

const reference = { id: "SRC-0001", title: "国际单位制手册", locator: "表 4", url: null };
const identity = { id: "KN-01-0003", title: "MW和MWh有什么区别", categoryId: "CH-01", version: 3, sourceVersion: "1.0.1" };
const snapshot: KnowledgeSnapshot = {
  schemaVersion: 1, revision: 4, categories: [{ id: "CH-01", label: "基础知识", position: 1 }],
  cards: [{ ...identity, kind: "KNOWLEDGE", summary: "功率和能量", sources: [reference], externalSource: null,
    layers: [{ id: "A", text: "完整正文" }], publishedAt: "2026-11-09T00:00:00Z" }],
  retrieval: [{ ...identity, aliases: ["MW", "MWh"], excerpts: [
    { id: "KN-01-0003-C01", section: "论断矩阵", text: "MW 是功率单位，MWh 是能量单位。", sources: [reference] },
  ] }],
};

describe("knowledge library", () => {
  it('waits for live member authorization, locates the published layer and refuses another edition',async()=>{
    HTMLDialogElement.prototype.close=function(){this.open=false;};
    HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    const locked={...snapshot.cards[0]!,visibility:'MEMBER' as const,canRead:false,layers:[],sources:[],sourceVersion:null};
    const basic={...snapshot,cards:[locked],retrieval:[]};
    const paid={...locked,canRead:true,sourceVersion:'release-03',layers:[
      {id:'A',text:'## 原文\n\n合成导读'},{id:'B',text:'## 原文\n\n有效会员合成摘录二。'}]};
    const citation={articleId:paid.id, version:paid.version, title:paid.title, sourceVersion:paid.sourceVersion,
      excerptId:'tide-e',section:'原文 · 要点', text:'有效会员合成摘录二。',sources:[]};
    invoke.mockReset().mockImplementation(async(command:string)=>{
      if(command==='read_pending_knowledge_export')return null;
      if(command==='read_member_knowledge_articles')return {...basic,cards:[paid],validUntilEpochSeconds:Math.floor(Date.now()/1000)+45};
      return basic;
    });
    const view=mount(KnowledgeWorkspace,{props:{category:'',connected:true,available:true,accountEpoch:1,requestedCitation:citation}});
    try{
      await flushPromises();
      expect(view.emitted('reference-handled')).toHaveLength(1);
      expect(view.get('.knowledge-reader').text()).toContain(citation.text);
      expect(view.get('.knowledge-reader p[tabindex]').text()).toBe(citation.text);
      for(const mismatch of [{sourceVersion:'release-02'},{text:'缺少正文依据'},{version:99},{sourceSha256:'a'.repeat(64)}]){
        await view.setProps({requestedCitation:{...citation,...mismatch}});
        await flushPromises();
        expect(view.find('.knowledge-reader').exists()).toBe(false);
        expect(view.text()).toContain('这篇引用文章暂时无法查看');
      }
    }finally{view.unmount();}
  });

  it('keeps curated member text live-only and restores the exact basic card at expiry',async()=>{
    vi.useFakeTimers();
    HTMLDialogElement.prototype.close=function(){this.open=false;};
    HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    const locked={...snapshot.cards[0]!,id:'TEST-MEMBER',title:'合成会员精选',visibility:'MEMBER' as const,canRead:false,layers:[],sources:[],sourceVersion:null};
    const basic={...snapshot,cards:[locked],retrieval:[]};
    const paid={...locked,canRead:true,sourceVersion:'curated-only',layers:[{id:'ARTICLE',text:'仅此会话的合成精选正文'}]};
    invoke.mockReset().mockImplementation(async(command:string)=>{
      if(command==='read_pending_knowledge_export')return null;
      if(command==='read_member_knowledge_articles')return {...basic,cards:[paid],validUntilEpochSeconds:Math.floor(Date.now()/1000)+1};
      return basic;
    });
    const ask=vi.fn();
    const view=mount(KnowledgeWorkspace,{props:{category:'',connected:true,available:true,accountEpoch:1},global:{provide:{[membershipKey as symbol]:ask}}});
    try{
      await flushPromises();await view.get('.knowledge-card').trigger('click');
      expect(view.text()).toContain('仅此会话的合成精选正文');
      await vi.advanceTimersByTimeAsync(1100);await flushPromises();
      expect(view.text()).not.toContain('仅此会话的合成精选正文');
      expect(view.find('.knowledge-reader').exists()).toBe(false);
      HTMLDialogElement.prototype.showModal=function(){this.open=true;};
      await view.get('.knowledge-card').trigger('click');
      expect(ask).toHaveBeenCalledOnce();
      ask.mock.calls[0]![0].done();await flushPromises();
      expect(view.text()).toContain('仅此会话的合成精选正文');
    }finally{view.unmount();vi.useRealTimers();}
  });
  it('shows the articles of the own team as a group of their own, reads them from the team and keeps none for the next person',async()=>{
    HTMLDialogElement.prototype.close=function(){this.open=false;};
    HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    localStorage.clear();
    const id='TEAM-00000000-0000-4000-8000-000000000001';
    let library:object|null={manages:false,active:true,most:500,mostFiles:20,articles:[
      {id,title:'示例源和储验收要求',summary:'',shown:true,version:2,updatedAt:'2026-12-31T00:00:00Z',files:1},
      {id:id.replace(/1$/,'2'),title:'已经隐藏的文章',summary:'',shown:false,version:1,updatedAt:'2026-12-31T00:00:00Z',files:0}]};
    invoke.mockReset().mockImplementation(async(command:string,args:{tail?:string}={})=>{
      if(command==='read_pending_knowledge_export')return null;
      if(command!=='account_team')return snapshot;
      if(!library)throw 'TEAM_NONE';
      return args.tail==='/knowledge'?library:{shown:true,files:[{id:'f',name:'示例.pdf',mime:'application/pdf',bytes:9}],
        card:{...snapshot.cards[0]!,id,version:2,title:'示例源和储验收要求',summary:'',categoryId:'TEAM',layers:[{id:'ARTICLE',text:'只有团队看得到的正文'}],sources:[]}};
    });
    const view=mount(KnowledgeWorkspace,{props:{category:'',connected:true,available:true,accountEpoch:1,brandName:'示例品牌'}});
    try{
      await flushPromises();
      expect(view.findAll('.knowledge-filters button').map(button=>button.text())).toContain('团队知识库');
      expect(view.get('[data-cover-theme="team"]').text()).toContain('团队知识库');
      expect(view.emitted('navigation')!.at(-1)![0]).toEqual([expect.objectContaining({id:'TEAM',label:'团队知识库'}),expect.objectContaining({id:'CH-01'})]);
      // The platform library has no reader edition here, and its articles stay.
      expect(view.findAll('.knowledge-card').map(card=>card.attributes('aria-label')).join()).toContain('MW和MWh');
      expect(view.text()).not.toContain('已经隐藏的文章');
      await view.findAll('.knowledge-card').find(card=>card.attributes('aria-label')!.includes('验收要求'))!.trigger('click');
      await flushPromises();
      const reader=view.get('.knowledge-reader');
      // What a team wrote is not renamed to the brand.
      expect(reader.get('h2').text()).toBe('示例源和储验收要求');
      expect(reader.text()).toContain('只有团队看得到的正文');
      expect(reader.text()).toContain('示例.pdf');
      expect(JSON.stringify(localStorage)).not.toMatch(/TEAM-|验收要求|正文/);
      // Out of the team: gone with the next reading.
      library=null;
      await view.setProps({accountEpoch:2});
      await flushPromises();
      expect(view.html()).not.toContain('验收要求');
      expect(view.text()).not.toContain('团队知识库');
    }finally{view.unmount();}
  });

  it("keeps earlier articles out of the new-edition grid and navigation while retaining deep links", async () => {
    const old = { ...snapshot.cards[0]!, visibility: "GUEST" as const };
    const curated = { ...old, id: "BF-ARTICLE-01", title: "必须记住的单位和名词", reader: { order: 1 } };
    const curatedMember = { ...curated, id: "BF-ARTICLE-02", title: "设备及名称地图", visibility: "LOGIN" as const, canRead: false };
    invoke.mockReset().mockResolvedValue({ ...snapshot, audience: "GUEST", cards: [old, curated, curatedMember] });
    const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: false, available: true } });
    await flushPromises();
    expect(wrapper.findAll(".knowledge-card").map(item => item.attributes("aria-label")))
      .toEqual(["查看必须记住的单位和名词", "查看设备及名称地图"]);
    expect(wrapper.emitted("navigation")?.at(-1)?.[1]).toEqual([
      expect.objectContaining({ id: curated.id }), expect.objectContaining({ id: curatedMember.id }),
    ]);
    await wrapper.setProps({ requestedCitation: {
      articleId: old.id, version: old.version, title: old.title, sourceVersion: old.sourceVersion,
      excerptId: "old-point", section: "摘要", text: "完整正文", sources: [],
    } });
    expect(wrapper.get(".knowledge-reader h2").text()).toBe(old.title);
    wrapper.unmount();
  });

  it("uses the active brand for legacy guides and authored placeholders without renaming external articles or sources", async () => {
    const legacy = { ...snapshot.cards[0]!, id: "SG-READ-PRODUCT", visibility: "GUEST" as const,
      title: "源和储产品介绍", summary: "认识源和储", layers: [{ id: "A" as const,
        text: "## 认识源和储\n\n| 功能 | 操作 |\n| --- | --- |\n| 查询 | 打开源和储 |\n\n- [源和储使用教程](knowledge:tutorial)" }],
      sources: [{ ...reference, title: "源和储原始文档", url: "https://example.com/original" }] };
    const authored = { ...legacy, id: "tutorial", title: "{{brandName}}使用教程", summary: "查看{{brandName}}用法" };
    const external = { ...legacy, id: "wechat", kind: "WECHAT" as const, title: "源和储公众号文章",
      externalSource: { account: "源和储", originalUrl: "https://mp.weixin.qq.com/s/example", publishedOn: null } };
    const guest = { ...snapshot, audience: "GUEST", cards: [legacy, authored, external], retrieval: [] };
    invoke.mockReset().mockImplementation((command: string) => Promise.resolve(command === 'read_public_platform_knowledge' ? guest : null));
    const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: false, available: true } });
    await flushPromises();
    expect(wrapper.get('[aria-label="查看源和储产品介绍"]').text()).toContain("源和储指南");
    await wrapper.setProps({ brandName: "星河能源" });
    expect(wrapper.emitted('navigation')?.at(-1)?.[1]).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: legacy.id, title: "星河能源产品介绍" }),
      expect.objectContaining({ id: authored.id, title: "星河能源使用教程" }),
    ]));
    await wrapper.get('input[aria-label="搜索文章"]').setValue("星河能源产品介绍");
    expect(wrapper.findAll('.knowledge-card')).toHaveLength(1);
    expect(wrapper.get('[aria-label="查看星河能源产品介绍"]').text()).toContain("星河能源指南");
    await wrapper.get('[aria-label="查看星河能源产品介绍"]').trigger('click');
    expect(wrapper.get('h2').text()).toBe('星河能源产品介绍');
    expect(wrapper.get('table').text()).toContain('打开星河能源');
    expect(wrapper.text()).toContain('源和储原始文档');
    await wrapper.get('.article-reference').trigger('click');
    expect(wrapper.get('h2').text()).toBe('星河能源使用教程');
    await wrapper.get('.knowledge-reader-bar > button').trigger('click');
    await wrapper.get('input[aria-label="搜索文章"]').setValue("源和储公众号文章");
    await wrapper.get('[aria-label="查看源和储公众号文章"]').trigger('click');
    expect(wrapper.get('.wechat-source').text()).toContain('源和储');
    expect(legacy.title).toBe('源和储产品介绍');
    wrapper.unmount();
  });

  it("puts a category guide first and shows article tables as charts from the same source", async () => {
    const thumbnail = '/knowledge-v2/assets/thumbs/pv-guide-landscape.jpg';
    const reading = { ...snapshot.cards[0]!, id: 'intro', title: '光伏系统：从入门到精通', visibility: 'GUEST' as const,
      reader: { thumbnail },
      summary: '光伏与用电对照', layers: [{ id: 'A' as const, text: '## 看时序\n\n| 时序示意（相对强度） | 上午 | 午间 |\n| --- | --- | --- |\n| 光伏 | 10 | 80 |\n\n| 流程阶段 | 看什么 |\n| --- | --- |\n| 核对 | 负荷 |' }] };
    const guest = { ...snapshot, audience: 'GUEST', cards: [{ ...snapshot.cards[0]!, title: '光伏+储能', summary: '项目' }, reading] };
    invoke.mockReset().mockImplementation((command: string) => Promise.resolve(command === 'read_public_platform_knowledge' ? guest : null));
    const wrapper = mount(KnowledgeWorkspace, { props: { category: 'CH-01', connected: false, available: true } });
    await flushPromises();
    expect(wrapper.findAll('.knowledge-card').map(card => card.attributes('aria-label'))).toEqual(['查看光伏系统：从入门到精通', '查看光伏+储能']);
    expect(wrapper.get('[aria-label="查看光伏系统：从入门到精通"] img').attributes('src')).toBe(thumbnail);
    expect(wrapper.get('[aria-label="查看光伏+储能"] [data-cover-theme]').attributes('data-cover-theme')).toBe('pv-storage');
    await wrapper.get('[aria-label="查看光伏系统：从入门到精通"]').trigger('click');
    expect(wrapper.get('figure[aria-label="时序示意（相对强度）"]').text()).toContain('光伏');
    expect(wrapper.get('figure[aria-label="流程阶段"]').text()).toContain('负荷');
    expect(wrapper.text()).toContain('80');
    wrapper.unmount();
  });
  it.each([
    ["intro before chapter 01", "看方案时，先认清单位。\n\n", ""],
    ["chapter 01 first with prose in the second layer", "", "下面说明另一组单位。\n\n"],
  ])("keeps all chapters and their tables below the landscape overview (%s)", async (_, intro, bridge) => {
    const entry = { ...snapshot.cards[0]!, id: "BF-ARTICLE-01", title: "必须记住的单位和名词",
      reader: { order: 1, thumbnail: "/knowledge-v2/assets/thumbs/basics-01-landscape.jpg",
        image: "/knowledge-v2/assets/covers/basics-01-landscape.jpg" },
      layers: [
        { id: "A" as const, text: intro + "## 01 功率和电量\n\n| 单位 | 用途 |\n| --- | --- |\n| kW | 功率 |" },
        { id: "B" as const, text: bridge + "## 02 电流和电压\n\n核对额定值。" },
      ] };
    invoke.mockReset().mockResolvedValue({ ...snapshot, cards: [entry] });
    const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: true, available: true } });
    await flushPromises();
    await wrapper.get('[aria-label="查看必须记住的单位和名词"]').trigger("click");

    const lead = wrapper.get(".knowledge-lead");
    const body = wrapper.get(".knowledge-reader > .knowledge-markdown");
    expect(lead.get('[aria-label="放大横版总览图"] img').attributes("src")).toBe(entry.reader.thumbnail);
    expect(lead.text()).toBe(intro.trim());
    expect(lead.element.nextElementSibling).toBe(body.element);
    expect(body.findAll("h3.chapter-title").map(heading => heading.text())).toEqual(["01 功率和电量", "02 电流和电压"]);
    expect(body.get("table").text()).toContain("kW");
    expect(body.get('[aria-label="文章目录"]').text()).toContain("功率和电量");
    if (bridge) expect(body.text()).toContain(bridge.trim());
    wrapper.unmount();
  });

  it("opens a cached article and its sources after a disconnected start, then locks it at expiry", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const expiresAt = Math.floor(Date.now() / 1000) + 5;
    invoke.mockReset().mockResolvedValueOnce({ ...snapshot, accessUntil: expiresAt });
    const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: false, available: true } });
    try {
      await flushPromises();
      expect(invoke).toHaveBeenCalledExactlyOnceWith("read_platform_knowledge", { refresh: false });
      await wrapper.get('input[aria-label="搜索文章"]').setValue("MW 和 MWh 有什么区别？");
      await wrapper.get('button[aria-label="查看MW和MWh有什么区别"]').trigger("click");
      expect(wrapper.text()).toContain("国际单位制手册");
      await vi.advanceTimersByTimeAsync(5000);
      expect(wrapper.text()).not.toContain("国际单位制手册");
      expect(wrapper.text()).toContain("离线阅读时间已到");
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("finds related articles by title or keyword, without exposing internal excerpts or requesting a refresh", async () => {
    invoke.mockReset().mockResolvedValueOnce(snapshot).mockRejectedValueOnce("LOOPBACK_REQUEST_FAILED")
      .mockResolvedValueOnce(snapshot);
    const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: true, available: true } });
    await flushPromises();
    expect(wrapper.text()).toContain("当前显示上次更新的内容");
    await wrapper.get('button[aria-label="查看MW和MWh有什么区别"]').trigger("click");
    expect(wrapper.text()).toContain("完整正文");
    invoke.mockClear();
    await wrapper.get('.knowledge-reader-bar > button').trigger('click');
    expect(wrapper.text()).not.toMatch(/读取本机快照|AI 引用检索|知识库发布修订/);
    await wrapper.get("input").setValue("MWh");
    expect(wrapper.findAll('.knowledge-card')).toHaveLength(1);
    expect(wrapper.text()).not.toContain("MW 是功率单位，MWh 是能量单位。");
    expect(wrapper.text()).not.toContain("完整正文");
    expect(invoke).not.toHaveBeenCalled();
    await wrapper.get("input").setValue("某地现行电价");
    expect(wrapper.text()).toContain("没有找到相关的文章");
    expect(wrapper.text()).not.toContain("国际单位制手册");
  });

  it("combines category and topic filters, reads chapters in order, and opens related articles through the same access gate", async () => {
    const guide = { ...snapshot.cards[0]!, id: 'guide', title: '光伏使用教程', summary: '光伏和储能', visibility: 'GUEST' as const,
      layers: [{ id: 'A' as const, text: '## 建项\n正文\n- [进阶阅读](knowledge:private)' }, { id: 'B' as const, text: '## 测算\n结果' }, { id: 'C' as const, text: '## 交付\n方案' }] };
    const guest = { ...snapshot, audience: 'GUEST', retrieval: [], cards: [guide,
      { ...snapshot.cards[0]!, id: 'private', visibility: 'LOGIN', canRead: false, layers: [], sources: [] }] };
    invoke.mockReset().mockImplementation((command: string) => Promise.resolve(command === 'read_public_platform_knowledge' ? guest : null));
    const wrapper = mount(KnowledgeWorkspace, { props: { category: '', connected: false, available: true } });
    await flushPromises();
    await wrapper.get('[aria-label="文章分类"] button:last-child').trigger('click');
    expect(wrapper.emitted('category')).toEqual([['CH-01']]);
    await wrapper.setProps({ category: 'CH-01' });
    await wrapper.findAll('[aria-label="文章关键词"] button').find(button => button.text() === '光伏')!.trigger('click');
    expect(wrapper.findAll('.knowledge-card')).toHaveLength(1);
    await wrapper.get('[aria-label="查看光伏使用教程"]').trigger('click');
    expect(wrapper.findAll('h3.chapter-title').map(heading => heading.text())).toEqual(['建项', '测算', '交付']);
    await wrapper.get('.article-reference').trigger('click');
    expect(wrapper.emitted('login')).toHaveLength(1);
    expect(wrapper.text()).not.toContain('完整正文');
    wrapper.unmount();
  });

  it("clears cached content after a permission denial", async () => {
    invoke.mockReset().mockResolvedValueOnce(snapshot).mockRejectedValueOnce("LOOPBACK_HTTP_403");
    const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: true, available: true } });
    await flushPromises();
    expect(wrapper.text()).not.toContain("MW和MWh有什么区别");
    expect(wrapper.text()).toContain("暂时无法读取知识库");
  });

  it("lets a visitor refresh an older offline view and read newly published public articles", async () => {
    const accessUntil = Math.floor(Date.now() / 1000) + 180;
    const fresh = { ...snapshot, audience: 'GUEST', cards: [{ ...snapshot.cards[0]!, id: 'new', title: '公开教程', visibility: 'GUEST' }], retrieval: [] };
    invoke.mockReset().mockResolvedValueOnce({ ...snapshot, accessUntil }).mockResolvedValueOnce(null).mockResolvedValueOnce(fresh);
    const wrapper = mount(KnowledgeWorkspace, { props: { category: '', connected: false, available: true } });
    await flushPromises();
    await wrapper.findAll('button').find(button => button.text() === '同步知识库')!.trigger('click');
    await flushPromises();
    expect(invoke).toHaveBeenLastCalledWith('read_public_platform_knowledge', { refresh: true });
    await wrapper.get('[aria-label="查看公开教程"]').trigger('click');
    expect(wrapper.text()).toContain('完整正文');
    wrapper.unmount();
  });

  it("lists locked cards to guests while opening only public details", async () => {
    const coverImage = "data:image/jpeg;base64,/9j/2Q==";
    const publicCard = { ...snapshot.cards[0]!, visibility: "GUEST" as const, canRead: true, coverImage };
    const guest = {
      ...snapshot, audience: "GUEST", cards: [publicCard,
        { ...publicCard, id: "login-card", title: "登录条目", visibility: "LOGIN", canRead: false, layers: [], sources: [] },
        { ...publicCard, id: "oem-card", title: "OEM 条目", visibility: "OEM", canRead: false, layers: [], sources: [] }],
    };
    invoke.mockReset().mockImplementation((command: string) => command === "read_public_platform_knowledge"
      ? Promise.resolve(guest) : Promise.reject("KNOWLEDGE_AUTHORIZATION_REQUIRED"));
    const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: false, available: true } });
    await flushPromises();
    expect(wrapper.text()).toContain("登录条目");
    expect(wrapper.findAll(".knowledge-card")).toHaveLength(3);
    expect(wrapper.get('.knowledge-card img').attributes('src')).toBe(coverImage);
    const card = wrapper.get('button[aria-label="查看MW和MWh有什么区别"]');
    const caption = card.get('.knowledge-card-content');
    expect(caption.find('small').exists()).toBe(false);
    expect(caption.get('strong').text()).toBe(publicCard.title);
    expect(caption.get('.knowledge-card-summary > span').text()).toBe(publicCard.summary);
    expect(card.attributes('aria-description')).toBe(`游客可见 · ${publicCard.summary}`);
    expect(wrapper.findAll('.knowledge-card [title]').map(icon => icon.attributes('title')))
      .toEqual(['游客可见', '登录可见', 'OEM 付费会员可见']);
    expect(wrapper.text()).not.toContain("阅读全文");
    await wrapper.get('button[aria-label="查看登录条目"]').trigger("click");
    expect(wrapper.emitted("login")).toHaveLength(1);
    await wrapper.get('button[aria-label="查看OEM 条目"]').trigger("click");
    expect(wrapper.emitted("login")).toHaveLength(2);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    await wrapper.get('button[aria-label="查看MW和MWh有什么区别"]').trigger("click");
    expect(wrapper.text()).toContain("完整正文");
    wrapper.unmount();
  });

  it("offers the membership only to a signed-in reader without entitlement", async () => {
    const card = { ...snapshot.cards[0]!, visibility: "OEM" as const, canRead: false, layers: [], sources: [] };
    const member = { ...snapshot, cards: [card] };
    const guest = { ...member, audience: "GUEST", retrieval: [] };
    invoke.mockReset().mockImplementation((command: string) => command === 'read_public_platform_knowledge'
      ? Promise.resolve(guest) : Promise.reject('KNOWLEDGE_AUTHORIZATION_REQUIRED'));
    const ask = vi.fn();
    const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: false, available: true }, global: { provide: { [membershipKey as symbol]: ask } } });
    await flushPromises();
    await wrapper.get('button[aria-label="查看MW和MWh有什么区别"]').trigger('click');
    expect(wrapper.emitted('login')).toHaveLength(1);
    expect(ask).not.toHaveBeenCalled();
    invoke.mockImplementation((command: string) => Promise.resolve(command === 'read_public_platform_knowledge' ? guest : member));
    await wrapper.setProps({ connected: true });
    await flushPromises();
    expect(ask).toHaveBeenCalledOnce();
    expect(wrapper.text()).not.toContain('完整正文');
    expect(wrapper.emitted('login')).toHaveLength(1);
    wrapper.unmount();
  });
});


const scenePageText = readFileSync("public/visual-v62/typical-scenes.html", "utf8");
it("opens the linked V62 resource from the article header and unloads it on close", async () => {
  const resource = { articleId: identity.id, articleVersion: identity.version, assetId: "commercial-lv",
    assetVersion: "V62", label: "工商业光伏并网", path: "/visual-v62/typical-scenes.html?scene=roof" };
  const alternate = { ...resource, assetId: "pv-assets", label: "光伏资产导览", path: "/visual-v62/typical-scenes.html?scene=field" };
  const guest = { ...snapshot, audience: "GUEST",
    cards: [{ ...snapshot.cards[0]!, visibility: "GUEST", visualReferences: [
      { ...resource, articleVersion: identity.version - 1 },
      { ...resource, path: "https://example.com/foreign.html" },
      { ...resource, path: "/visual-v62/site-canvas.html" },
      { ...resource, path: "/visual-v62/pv-systems.html?scene=commercial-lv" },
      resource, alternate,
    ] }, { ...snapshot.cards[0]!, id: "plain", title: "没有互动资源", visibility: "GUEST" }] };
  invoke.mockReset().mockImplementation((command: string) => Promise.resolve(command === "read_public_platform_knowledge" ? guest : null));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(scenePageText)));
  const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: false, available: true } });
  try {
    await flushPromises();
    await wrapper.get('[aria-label="查看MW和MWh有什么区别"]').trigger("click");
    expect(wrapper.find("iframe").exists()).toBe(false);
    expect(wrapper.get(".knowledge-visual-entry img").attributes("src")).toBe("/visual-v62/previews/commercial-lv.webp");
    expect(wrapper.get(".knowledge-visual-entry").text()).toBe(resource.label);
    const dialog = wrapper.get<HTMLDialogElement>(".knowledge-visual-dialog");
    dialog.element.showModal = () => { dialog.element.open = true; };
    dialog.element.close = () => { dialog.element.open = false; };
    await wrapper.get(".knowledge-reader-title button[aria-haspopup=dialog]").trigger("click");
    expect(dialog.element.open).toBe(true);
    await flushPromises();
    expect(dialog.get("iframe").attributes("src")).toBe(resource.path);
    const choices = dialog.findAll('[aria-pressed]');
    expect(choices.map(button => button.text())).toEqual([resource.label, alternate.label]);
    await choices[1]!.trigger("click");
    await flushPromises();
    expect(dialog.get("iframe").attributes("src")).toBe(alternate.path);
    await dialog.get('[aria-label="关闭互动图解"]').trigger("click");
    expect(dialog.element.open).toBe(false);
    expect(wrapper.find("iframe").exists()).toBe(false);
    expect(wrapper.find('[aria-label="下一张 3D 场景"]').exists()).toBe(false);
  } finally {
    wrapper.unmount();
  }
});

it("loops five scene previews every three seconds and opens the visible scene", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const guest = { ...snapshot, audience: "GUEST",
    cards: [{ ...snapshot.cards[0]!, id: "plain", title: "没有互动资源", visibility: "GUEST" }] };
  invoke.mockReset().mockImplementation((command: string) => Promise.resolve(command === "read_public_platform_knowledge" ? guest : null));
  const assets = readFileSync("public/visual-v62/knowledge-demo-groups.json", "utf8");
  vi.stubGlobal("fetch", vi.fn(async (path: string) => new Response(path.includes("typical-scenes.html") ? scenePageText : assets)));
  const wrapper = mount(KnowledgeWorkspace, { props: { category: "", connected: false, available: true } });
  try {
    await flushPromises();
    await wrapper.get('[aria-label="查看没有互动资源"]').trigger("click");
    await flushPromises();
    const entry = () => wrapper.get(".knowledge-visual-entry");
    const first = entry().text();
    const seen = new Set([first]);
    await vi.advanceTimersByTimeAsync(2999);
    expect(entry().text()).toBe(first);
    await vi.advanceTimersByTimeAsync(1);
    expect(entry().text()).not.toBe(first);
    seen.add(entry().text());
    for (let index = 2; index < 5; index++) {
      await vi.advanceTimersByTimeAsync(3000);
      seen.add(entry().text());
    }
    expect(seen.size).toBe(5);
    await vi.advanceTimersByTimeAsync(3000);
    expect(entry().text()).toBe(first);
    await wrapper.get('[aria-label="下一张 3D 场景"]').trigger("click");
    expect(entry().text()).toContain("充电桩和汽车");
    const dialog = wrapper.get<HTMLDialogElement>(".knowledge-visual-dialog");
    dialog.element.showModal = () => { dialog.element.open = true; };
    await entry().trigger("click");
    await flushPromises();
    expect(dialog.get("iframe").attributes("src")).toBe("/visual-v62/typical-scenes.html?scene=charging");
  } finally {
    wrapper.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('recovers an unavailable embedded article thumbnail and full image through the native reader', async () => {
  const originalURL = globalThis.URL;
  const makeURL = vi.fn(() => 'blob:knowledge-r81-image');
  const revokeURL = vi.fn();
  vi.stubGlobal('URL', class extends originalURL { static createObjectURL = makeURL; static revokeObjectURL = revokeURL; });
  const entry = {...snapshot.cards[0]!, visibility:'GUEST' as const, canRead:true,
    reader:{thumbnail:'/knowledge-v2/assets/thumbs/public-landscape.jpg',image:'/knowledge-v2/assets/covers/public-landscape.jpg'}};
  const current = {...snapshot,audience:'GUEST',cards:[entry]};
  invoke.mockReset().mockImplementation(async (command:string) => command==='read_knowledge_image'
    ? new Uint8Array([255,216,255,224,255,217]).buffer : current);
  const wrapper=mount(KnowledgeWorkspace,{props:{category:'',connected:false,available:true}});
  try {
    await flushPromises();await wrapper.get('[aria-label="查看MW和MWh有什么区别"]').trigger('click');
    await wrapper.get('[aria-label="放大横版总览图"] img').trigger('error');await flushPromises();
    expect(wrapper.get('[aria-label="放大横版总览图"] img').attributes('src')).toBe('blob:knowledge-r81-image');
    const dialog=wrapper.get<HTMLDialogElement>('.knowledge-image-dialog');dialog.element.showModal=()=>{dialog.element.open=true;};
    await wrapper.get('[aria-label="放大横版总览图"]').trigger('click');await flushPromises();
    await dialog.get('img').trigger('error');await flushPromises();
    expect(dialog.get('img').attributes('src')).toBe('blob:knowledge-r81-image');
    expect(invoke).toHaveBeenCalledWith('read_knowledge_image',{articleId:entry.id,articleVersion:entry.version,size:'covers'});
  } finally {wrapper.unmount();vi.unstubAllGlobals();}
  expect(revokeURL).toHaveBeenCalledWith('blob:knowledge-r81-image');
});
