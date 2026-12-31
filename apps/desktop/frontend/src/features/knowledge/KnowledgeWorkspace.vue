<script setup lang="ts">
import {articleAnchor,articleDigest,focusArticleText} from "../../../../../../services/platform-api/src/yhcpower_platform/identity_oem/knowledge_identity.js";
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowReactive, shallowRef, watch } from "vue";
import type { AiCitation } from "../../application/homeConversation";
import { knowledgeSourceUrl, knowledgeReaderText, knowledgeReaderImage, knowledgeDemoPath, isValidKnowledgeVisualReference, type KnowledgeCard, type KnowledgeCategory, type KnowledgeSnapshot, type KnowledgeVisualReference }
  from "../../../../../../packages/domain/src/platformKnowledge";
import { invokeDesktopCommand } from "../../infrastructure/desktopBridge";
import { defaultDesktopBrandName } from "../../application/desktopBrand";
import { knowledgeBrandText, knowledgeSourceTitle } from "../../application/knowledgeBrand";
import KnowledgeCover from "./KnowledgeCover.vue";
import KnowledgeArticleExport from "./KnowledgeArticleExport.vue";
import KnowledgeBanner from "./figure/KnowledgeBanner.vue";
import KnowledgeFigure from "./figure/KnowledgeFigure.vue";
import NativeKnowledgeImage from "./NativeKnowledgeImage.vue";
import KnowledgeMarkdown from "./KnowledgeMarkdown.vue";
import KnowledgeDemo from "./KnowledgeDemo.vue";
import KnowledgeVisualDialog from "./KnowledgeVisualDialog.vue";
import ScenePicture from "../assets3d/ScenePicture.vue";
import type { KnowledgeNavigationEntry } from "./KnowledgeNavigation.vue";
import { articleMatches, knowledgeTopics, orderedKnowledgeCards } from "./knowledgeDiscovery";
import { acceptKnowledgeHome, keepKnowledgeHome, knowledgeHomeOf, readKnowledgeHome, type KnowledgeHome } from "./knowledgeHome";
import { membershipKey } from "../../application/membership";
import { isWebEdition } from "../../application/webEdition";
import { isTeamArticle, teamCategory, teamLibrary, withTeamArticles, type TeamEntry, type TeamFile } from "../../infrastructure/teamLibrary";
import TeamArticleFiles from "../account/TeamArticleFiles.vue";

type NativeKnowledgeSnapshot = KnowledgeSnapshot & { accessUntil?: number; audience?: "GUEST" };
type DemoCatalogue = { assets: Record<string, [string, string]>; groups: string[][] };

const props = withDefaults(defineProps<{ category: string; connected: boolean; available: boolean; loginOpen?: boolean;
  accountEpoch?: number | undefined; offlineAccessUntil?: number | undefined; brandName?: string; requestedCitation?: AiCitation | null }>(), { brandName: defaultDesktopBrandName });
const emit = defineEmits<{
  navigation: [categories: KnowledgeCategory[], entries: KnowledgeNavigationEntry[]];
  "article-change": [id: string]; category: [id: string]; login: []; "reference-handled": [];
}>();
const snapshot = shallowRef<NativeKnowledgeSnapshot | null>(null);
const home = shallowRef(readKnowledgeHome());
const listAll = ref(false);
// The article a reader chose while the library, or its own text, was still on its way.
const opening = shallowRef<KnowledgeCard | null>(null);
let openingVersion: number | undefined;
const articleId = ref("");
const layerId = ref("A");
const searchInput = ref("");
const topic = ref("");
const busy = ref(false);
const error = ref("");
const copyStatus = ref("");
const askMembership = inject(membershipKey, null);
const visualDialog = ref<InstanceType<typeof KnowledgeVisualDialog> | null>(null);
const readerElement = ref<HTMLElement>();
const overviewDialog = ref<HTMLDialogElement>();
const showFullImage = ref(false);
const originalImageSize = ref(false);
const demoRatios = shallowReactive(new Map<string, number>());
const playingClip = computed(() => showFullImage.value ? undefined : [...demoRatios].filter(([, ratio]) => ratio > 0.15)
  .sort((a, b) => b[1] - a[1])[0]?.[0]);
function showHome() {
  listAll.value = false;
  topic.value = "";
  searchInput.value = "";
  if (props.category) emit("category", "");
}
function setClipRatio(key: string, ratio: number) {
  if (ratio > 0) demoRatios.set(key, ratio);
  else demoRatios.delete(key);
}
const demoCatalogue = shallowRef<DemoCatalogue>();
const demoIndex = ref(0);
const demoHovered = ref(false);
const demoFocused = ref(false);
const names = { A:"先看懂", B:"放进场景", C:"专业边界", ARTICLE:"文章正文" };
let requestId = 0;
let pendingArticle: { id: string; version?: number; citation?: AiCitation } | null = null;

const categoryNames = computed(() => new Map(snapshot.value?.categories.map(row => [row.id, row.label])));
const coverKeywords = computed(() => new Map(snapshot.value?.retrieval.map(row => [row.id, row.aliases])));
function display(card: KnowledgeCard, text: string) {
  return knowledgeBrandText(text, props.brandName, card.id, card.kind);
}
const cards = computed(() => articleMatches(snapshot.value, props.category, topic.value, searchInput.value, canRead, display));
const atHome = computed(() => Boolean(home.value) && !listAll.value && !props.category && !topic.value && !searchInput.value.trim());
const shownCards = computed(() => {
  if (!atHome.value || !home.value) return cards.value;
  return home.value.featured.map(card => snapshot.value?.cards.find(item => item.id === card.id) ?? card);
});
const categoryCover = (row: KnowledgeHome["categories"][number]): KnowledgeCard => ({ id: row.id, version: 1, title: row.label, summary: "", categoryId: row.id,
  kind: "KNOWLEDGE", sourceVersion: null, publishedAt: "", layers: [], sources: [], externalSource: null, ...(row.scene ? { reader: { scene: row.scene } } : {}) });
const article = computed(() => snapshot.value?.cards.find(card => card.id === articleId.value && canRead(card) && card.contents !== "OUTLINE"));
const previewImage = computed(() => knowledgeReaderImage(article.value?.reader?.thumbnail, "thumbs"));
const overviewImage = computed(() => knowledgeReaderImage(article.value?.reader?.image, "covers"));
const drawn = computed(() => article.value?.reader?.scene && article.value.reader.figure
  ? { scene: article.value.reader.scene, figure: article.value.reader.figure } : undefined);
const hasOverview = computed(() => Boolean(drawn.value || previewImage.value && overviewImage.value));
const articleDemo = computed(() => {
  const demo = article.value?.reader?.demo;
  return demo && knowledgeDemoPath(demo.path) && Array.isArray(demo.inline) ? demo : undefined;
});
const linkedVisuals = computed<KnowledgeVisualReference[]>(() => {
  const current = article.value;
  if (!current) return [];
  return (Array.isArray(current.visualReferences) ? current.visualReferences : []).filter(reference => isValidKnowledgeVisualReference(reference)
    && reference.articleId === current.id && reference.articleVersion === current.version);
});
const demoVisuals = computed<KnowledgeVisualReference[]>(() => {
  const current = article.value, catalogue = demoCatalogue.value;
  if (!current || current.reader || !catalogue?.groups.length || linkedVisuals.value.length) return [];
  const groupIndex = Array.from(current.id).reduce((sum, character) => sum + character.charCodeAt(0), 0) % catalogue.groups.length;
  return catalogue.groups[groupIndex]!.map(assetId => {
    const [label, path] = catalogue.assets[assetId] ?? [];
    return { articleId: current.id, articleVersion: current.version, assetId, assetVersion: "V62" as const, label, path };
  }).filter(isValidKnowledgeVisualReference);
});
const visualReferences = computed(() => linkedVisuals.value.length ? linkedVisuals.value : demoVisuals.value);
const visualPreview = computed(() => visualReferences.value[demoVisuals.value.length ? demoIndex.value : 0]);
function moveDemo(direction: number) {
  const count = demoVisuals.value.length;
  if (count) demoIndex.value = (demoIndex.value + direction + count) % count;
}
watch([article, linkedVisuals], async ([current, linked]) => {
  if (!current || current.reader || linked.length || demoCatalogue.value) return;
  try {
    const result = await fetch("/visual-v62/knowledge-demo-groups.json");
    if (result.ok) demoCatalogue.value = await result.json();
  } catch { /* The article remains available if previews could not load. */ }
});
watch(demoVisuals, (scenes, _, cleanup) => {
  demoIndex.value = 0;
  demoHovered.value = false;
  demoFocused.value = false;
  if (scenes.length < 2) return;
  const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const timer = window.setInterval(() => {
    if (!demoHovered.value && !demoFocused.value && !document.hidden && !motion?.matches) moveDemo(1);
  }, 3000);
  cleanup(() => window.clearInterval(timer));
});
const articleText = (text: string) => article.value ? display(article.value, text) : text;
const reading = computed(() => {
  const layers = article.value?.layers ?? [];
  const opening = hasOverview.value ? layers.find(item => item.id === "A") : undefined;
  if (!opening) return { lead: "", layers, hasOpeningChapter: false };
  const start = opening.text.search(/^[ \t]*##[ \t]+\S/m);
  if (start >= 0) return {
    lead: opening.text.slice(0, start).trim(),
    layers: layers.map(item => item === opening ? { ...item, text: item.text.slice(start) } : item),
    hasOpeningChapter: true,
  };
  return layers.length > 1
    ? { lead: opening.text.trim(), layers: layers.filter(item => item !== opening), hasOpeningChapter: false }
    : { lead: "", layers, hasOpeningChapter: false };
});
const readableLayers = computed(() => reading.value.layers);
const layer = computed(() => readableLayers.value.find(item => item.id === layerId.value) ?? readableLayers.value[0]);
const chapters = computed(() => {
  const layers = readableLayers.value;
  return layers.length && (reading.value.hasOpeningChapter || layers.every(item => /^##\s/.test(item.text.trimStart())))
    ? layers.map(item => item.text).join("\n\n") : "";
});
watch(() => article.value?.id ?? "", id => {
  visualDialog.value?.close();
  if (overviewDialog.value?.open) overviewDialog.value.close();
  showFullImage.value = false;
  demoRatios.clear();
  emit("article-change", id);
});
watch(() => props.category, () => { listAll.value = false; });
watch(snapshot, value => {
  if (!value) return;
  home.value = knowledgeHomeOf(value);
  keepKnowledgeHome(home.value);
}, { flush: "sync" });
watch([snapshot, () => props.brandName, home], ([value]) => {
  emit("navigation", (value ?? home.value)?.categories ?? [], orderedKnowledgeCards(value).map(card => ({
    id: card.id, categoryId: card.categoryId, title: display(card, card.title),
  })));
}, { immediate: home.value !== null });

// The articles of the reader's own team, asked for anew with every update; none are kept on this computer.
let teamEntries: TeamEntry[] | null = null;
const teamFiles = shallowReactive(new Map<string, TeamFile[]>());
const teamCount = computed(() => snapshot.value?.cards.filter(card => isTeamArticle(card.id)).length ?? 0);
async function readTeam(ticket: number) {
  const epoch = props.accountEpoch;
  if (epoch === undefined || !props.connected) return;
  // Without a team, or without an answer, the platform library stands alone.
  const entries = await teamLibrary.list(epoch).then(library => library.articles, () => null);
  if (ticket !== requestId || !snapshot.value) return;
  teamEntries = entries;
  if (!entries) teamFiles.clear();
  snapshot.value = withTeamArticles(snapshot.value, entries);
}

let basicCards=new Map<string,KnowledgeCard>();
function accept(value: NativeKnowledgeSnapshot | null) {
  if (value && (value.schemaVersion !== 1 || !Array.isArray(value.cards) || !Array.isArray(value.categories)
    || !Array.isArray(value.retrieval) || !Number.isSafeInteger(value.revision))) throw new Error("KNOWLEDGE_SNAPSHOT_INVALID");
  if (value && value.audience !== "GUEST" && (value.accessUntil !== undefined || !props.connected)) {
    if (!Number.isSafeInteger(value.accessUntil)) throw new Error("KNOWLEDGE_AUTHORIZATION_INVALID");
    if (value.accessUntil! * 1000 <= Date.now()) throw new Error("KNOWLEDGE_AUTHORIZATION_EXPIRED");
  }
  // A new list says what changed; an article that was read already and is still the same stays as it is.
  const read = new Map(snapshot.value?.cards.map(card => [card.id, card]));
  if (value?.cards.some(card => card.contents === "OUTLINE")) value = { ...value, cards: value.cards.map(card => {
    const known = card.contents === "OUTLINE" ? read.get(card.id) : undefined;
    return known && known.version === card.version && known.contents !== "OUTLINE" && known.layers.length ? known : card;
  }) };
  const current = value?.cards.find(card => card.id === articleId.value);
  basicCards=new Map((value?.cards??[]).map(card=>[card.id,card]));
  if (!value || !props.connected || value.audience === "GUEST") { teamEntries = null; teamFiles.clear(); }
  else if (teamEntries) value = withTeamArticles({ ...value, cards: [...value.cards, ...(snapshot.value?.cards.filter(card => isTeamArticle(card.id)) ?? [])] }, teamEntries);
  snapshot.value = value;
  if (current?.contents === "OUTLINE") open(current);
}

let readingText = "";
const textKey = (card: KnowledgeCard) => `${requestId}:${card.id}:${card.version}`;
/** Reads the text of an article from the list. False when it could not be read. */
async function readArticle(card: KnowledgeCard): Promise<boolean> {
  const ticket = requestId;
  readingText = textKey(card);
  const full = isTeamArticle(card.id) && props.accountEpoch !== undefined
    ? await teamLibrary.read(props.accountEpoch, card.id).then(({ card: text, files }) => {
      if (ticket === requestId) teamFiles.set(card.id, files);
      return { ...text, ...(card.reader ? { reader: card.reader } : {}) };
    }, () => null)
    : await invokeDesktopCommand<KnowledgeCard>("read_knowledge_article", { id: card.id }).catch(() => null);
  if (ticket === requestId && readingText === textKey(card)) readingText = "";
  if (ticket !== requestId || !snapshot.value) return true;
  if (full?.id !== card.id || !Array.isArray(full.layers)) return false;
  if (full.version !== card.version) { void load(true); return true; }
  snapshot.value = { ...snapshot.value, cards: snapshot.value.cards.map(item => item.id === card.id ? full : item) };
  return true;
}

async function readGuest(ticket: number, refresh: boolean) {
  const cached = await invokeDesktopCommand<NativeKnowledgeSnapshot | null>("read_public_platform_knowledge", { refresh: false });
  if (ticket !== requestId) return;
  if (cached?.audience === "GUEST" && (!snapshot.value || snapshot.value.audience === "GUEST")) {
    accept(cached);
  }
  if (!refresh) return;
  const online = await invokeDesktopCommand<NativeKnowledgeSnapshot>("read_public_platform_knowledge", { refresh: true });
  if (ticket !== requestId) return;
  if (online?.audience !== "GUEST") throw new Error("KNOWLEDGE_PUBLIC_PROJECTION_INVALID");
  accept(online);
}

let memberTimer:ReturnType<typeof setTimeout>|undefined;
function clearMemberArticles(){
  if(memberTimer)clearTimeout(memberTimer);
  const current=snapshot.value;if(!current)return;
  snapshot.value={...current,cards:current.cards.map(card=>card.visibility==='MEMBER'?(basicCards.get(card.id)??{...card,canRead:false,layers:[],sources:[],externalSource:null,coverImage:null,reader:{},visualReferences:[]}):card)};
}
async function readMembers(ticket:number){
  if(props.accountEpoch===undefined||!props.connected)return;
  try{
    const value=await invokeDesktopCommand<KnowledgeSnapshot&{validUntilEpochSeconds:number}>('read_member_knowledge_articles',{accountEpoch:props.accountEpoch});
    if(ticket!==requestId||!snapshot.value||!props.connected)return;
    if(value.revision!==snapshot.value.revision)return;
    const deadline=value.validUntilEpochSeconds*1000;
    if(!Number.isSafeInteger(value.validUntilEpochSeconds)||deadline<=Date.now()||deadline>Date.now()+61000)return;
    const members=new Map(value.cards.filter(card=>card.visibility==='MEMBER'&&card.canRead===true).map(card=>[card.id,card]));
    snapshot.value={...snapshot.value,cards:snapshot.value.cards.map(card=>{
      const member=members.get(card.id);return card.visibility==="MEMBER"&&member&&member.version===card.version&&
        (card.sourceVersion==null||member.sourceVersion===card.sourceVersion)?member:card;
    })};
    if(memberTimer)clearTimeout(memberTimer);memberTimer=setTimeout(clearMemberArticles,Math.max(0,deadline-Date.now()));
  }catch{if(ticket===requestId)clearMemberArticles();}
}

async function load(refresh: boolean, first = false) {
  if (!props.available || busy.value) return;
  const ticket = ++requestId;
  busy.value = true;
  error.value = "";
  try {
    if (refresh && !props.connected && !first) {
      await readGuest(ticket, true);
      return;
    }
    if (first || !refresh) {
      let cached:NativeKnowledgeSnapshot|null=null;
      try{cached=await invokeDesktopCommand<NativeKnowledgeSnapshot|null>("read_platform_knowledge",{refresh:false});}
      catch(cause){if(!refresh||!props.connected)throw cause;}
      if (ticket !== requestId) return;
      if (cached) accept(cached);
      if (!refresh) {
        if (!cached) await readGuest(ticket, first);
        return;
      }
    }
    const online = await invokeDesktopCommand<NativeKnowledgeSnapshot>("read_platform_knowledge", { refresh: true });
    if (ticket !== requestId) return;
    accept(online);
    await readMembers(ticket);
    if (ticket !== requestId) return;
    await readTeam(ticket);
    if(ticket!==requestId)return;
    if (pendingArticle && !pendingArticle.citation && online.audience !== "GUEST") {
      const requested = pendingArticle;
      pendingArticle = null;
      const target = snapshot.value?.cards.find(card => card.id === requested.id
        && (requested.version === undefined || card.version === requested.version));
      if (target) open(target, requested.version);
      else if (requested.version !== undefined) {
        browse();
        error.value = "这篇引用文章暂时无法查看";
      }
    }
    // Keep a separately fetched public copy for offline browsing after logout.
    void invokeDesktopCommand("read_public_platform_knowledge", { refresh: true }).catch(() => {});
  } catch (cause) {
    if (ticket !== requestId) return;
    const code = String(cause);
    if (code.includes("KNOWLEDGE_AUTHORIZATION_EXPIRED")) {
      expire();
    } else if (code.includes("401") || code.includes("403") || code.includes("SIGN_IN")
      || code.includes("STALE_OPERATION") || code.includes("KNOWLEDGE_AUTHORIZATION")) {
      accept(null);
      error.value = "暂时无法读取知识库，请重新登录。";
    } else {
      error.value = snapshot.value ? "更新没有完成，当前显示上次更新的内容。" : "无法读取知识库，请检查网络和登录状态后重试。";
    }
    if (!snapshot.value) {
      try { await readGuest(ticket, refresh || first); }
      catch { /* A disconnected guest may not yet have a public snapshot. */ }
      if (ticket === requestId && snapshot.value && !code.includes("KNOWLEDGE_AUTHORIZATION_EXPIRED")) error.value = "";
    }
  } finally {
    if (ticket === requestId) busy.value = false;
  }
}

async function readHome() {
  if (home.value || !isWebEdition()) return;
  const received = await invokeDesktopCommand("read_knowledge_home").catch(() => null);
  if (!snapshot.value) home.value = acceptKnowledgeHome(received);
}

function browse() {
  opening.value = null;
  visualDialog.value?.close();
  articleId.value = "";
  copyStatus.value = "";
}
defineExpose({ browse, openArticle });

function expire() {
  accept(null);
  browse();
  error.value = "离线阅读时间已到，请重新登录。";
}

watch(() => snapshot.value?.accessUntil, (expiry, _, cleanup) => {
  if (!expiry) return;
  const deadline = expiry * 1000;
  const clearExpired = () => {
    requestId++;
    busy.value = false;
    expire();
    void readGuest(requestId, false).catch(() => {});
  };
  const timer = window.setTimeout(clearExpired, Math.max(0, deadline - Date.now()));
  const check = () => { if (Date.now() >= deadline) clearExpired(); };
  document.addEventListener("visibilitychange", check);
  cleanup(() => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", check);
  });
}, { flush: "sync" });

function canRead(card: KnowledgeCard) {
  const visibility = card.visibility ?? "LOGIN";
  if (visibility !== "GUEST" && snapshot.value?.audience === "GUEST") return false;
  return (visibility === "OEM" || visibility === "MEMBER") ? card.canRead === true : card.canRead !== false;
}

function openArticle(id: string) {
  const card = snapshot.value?.cards.find(item => item.id === id);
  if (card) return open(card);
  if (snapshot.value) return;
  openingVersion = undefined;
  opening.value = home.value?.featured.find(item => item.id === id) ?? null;
  if (opening.value && !busy.value) void load(props.connected, true);
}
watch([snapshot, busy], ([value, loading]) => {
  const chosen = opening.value;
  if (!chosen) return;
  const card = value?.cards.find(item => item.id === chosen.id);
  if (card?.contents === "OUTLINE" && readingText === textKey(card)) return;
  // A signed-in reader may first be shown the public copy; the full one follows.
  if (card && (canRead(card) || !loading)) {
    opening.value = null;
    open(card, openingVersion);
  } else if (!loading) {
    opening.value = null;
    if (!props.connected) emit("login");
    else error.value ||= "这篇文章暂时无法打开，请稍后再试。";
  }
});

watch([snapshot, () => props.requestedCitation, busy], async ([value, current, loading]) => {
  if (loading || !value) return;
  // A login request carries the original citation through the same live checks.
  const citation = current ?? (props.connected && value.audience !== "GUEST" ? pendingArticle?.citation : undefined);
  if (!citation) return;
  const listed = value.cards.find(card => card.id === citation.articleId && card.version === citation.version);
  if (listed?.contents === "OUTLINE" && canRead(listed)) {
    // The words that are quoted can only be found in the article itself; the new snapshot comes back here.
    if (await readArticle(listed) || snapshot.value !== value) return;
    pendingArticle = null;
    browse();
    error.value = "这篇引用文章暂时无法查看";
    emit("reference-handled");
    return;
  }
  pendingArticle = null;
  // A refused or missing new reference must not leave the previous source on screen.
  browse();
  const target = value.cards.find(card => card.id === citation.articleId && card.version === citation.version);
  if (current && target && !canRead(target)) {
    open(target, citation.version, citation);
    emit("reference-handled");
    return;
  }
  const anchor = articleAnchor(target, citation);
  const hash = citation.sourceSha256;
  const valid = !hash || !!target && await articleDigest(target).catch(() => null) === hash;
  if (snapshot.value !== value || props.requestedCitation !== current || busy.value) return;
  if (!target || !canRead(target) || !anchor || !valid) {
    error.value = "这篇引用文章暂时无法查看";
    emit("reference-handled");
    return;
  }
  error.value = "";
  open(target, citation.version);
  layerId.value = anchor.layerId;
  await nextTick();
  if (article.value?.id !== target.id || props.requestedCitation !== current || snapshot.value !== value) return;
  focusArticleText(readerElement.value, citation, anchor, "[data-knowledge-heading]", Boolean(chapters.value));
  if (current) emit("reference-handled");
}, { flush: "post" });

function open(card: KnowledgeCard, version?: number, citation?: AiCitation) {
  if (!canRead(card)) {
    if (!props.connected || card.visibility === "LOGIN") {
      pendingArticle = version === undefined ? { id: card.id } : { id: card.id, version, ...(citation ? {citation} : {}) };
      emit("login");
    } else {
      askMembership?.({ feature: "这篇文章", done: () => void openAsMember(card.id) });
    }
    return;
  }
  if (version === undefined && card.reader?.direct && card.reader.links?.length === 1) {
    const target = snapshot.value?.cards.find(item => item.id === card.reader?.links?.[0]);
    if (target && target.id !== card.id && !target.reader?.direct && canRead(target)) {
      open(target);
      return;
    }
  }
  pendingArticle = null;
  if (card.contents === "OUTLINE") {
    articleId.value = "";
    openingVersion = version;
    opening.value = card;
    void readArticle(card).then(done => {
      if (done || opening.value !== card) return;
      opening.value = null;
      error.value = "这篇文章暂时无法打开，请稍后再试。";
    });
    return;
  }
  articleId.value = card.id;
  layerId.value = card.reader?.thumbnail && card.layers.some(item => item.id === "B") ? "B" : card.layers[0]?.id ?? "A";
  copyStatus.value = "";
}

function showOverview() {
  if (!overviewImage.value) return;
  showFullImage.value = true;
  originalImageSize.value = false;
  overviewDialog.value?.showModal();
}

/** The membership was opened just now: read the articles again and go on to the one that was asked for. */
async function openAsMember(id: string) {
  await load(true);
  const card = snapshot.value?.cards.find(item => item.id === id);
  if (card && canRead(card)) open(card);
  else error.value ||= "这篇文章暂时无法打开，请稍后再试。";
}

async function copyLink(raw: string | null) {
  const url = knowledgeSourceUrl(raw);
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    copyStatus.value = "链接已复制。";
  } catch { copyStatus.value = "可选择下方链接文本并手动复制。"; }
}

watch(() => [props.connected, props.available, props.offlineAccessUntil, props.accountEpoch], () => {
  requestId++;
  busy.value = false;
  accept(null);
  browse();
  error.value = "";
  void load(props.connected, true);
  void readHome();
}, { immediate: true });
watch(() => props.loginOpen, (open) => {
  if (!open && !props.connected) pendingArticle = null;
});
onBeforeUnmount(() => {
  requestId++;
  if(memberTimer)clearTimeout(memberTimer);
  emit("navigation", [], []);
  emit("article-change", "");
});
</script>

<template>
  <section class="knowledge-page">
    <header v-if="!article && !opening" class="knowledge-heading">
      <h1>知识库</h1>
      <div v-if="available" class="knowledge-actions knowledge-discovery">
        <label class="knowledge-search">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/></svg>
          <input v-model="searchInput" type="search" aria-label="搜索文章" placeholder="搜索文章标题或关键词" maxlength="160" />
        </label>
        <button v-if="connected || snapshot" type="button" :disabled="busy" @click="load(true)">同步知识库</button>
      </div>
    </header>
    <p v-if="!available" role="status">知识库暂时无法使用，请检查网络。</p>
    <div v-else-if="!connected && !snapshot && !busy && !home" class="knowledge-panel" role="status">
      <p>{{ error || '请先登录并联网，再更新知识库。' }}</p><button type="button" @click="emit('login')">登录</button>
    </div>
    <template v-else>
      <p v-if="busy && !opening && !(atHome && !article)" role="status">正在读取知识库…</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <article v-if="article" ref="readerElement" class="knowledge-panel knowledge-reader">
        <div class="knowledge-reader-bar">
          <button type="button" @click="browse">返回知识列表</button>
          <KnowledgeArticleExport v-if="accountEpoch !== undefined && !isTeamArticle(article.id)" :article-id="article.id" :article-version="article.version" :source-version="article.sourceVersion" :article="article" :account-epoch="accountEpoch" :brand-name="brandName" :connected="connected" />
        </div>
        <KnowledgeBanner class="knowledge-reader-title" :category="article.categoryId">
          <template #words>
            <span>{{ categoryNames.get(article.categoryId) }}</span>
            <h2>{{ display(article, article.title) }}</h2>
            <p>{{ display(article, article.summary) }}</p>
          </template>
          <div v-if="visualPreview" class="knowledge-visual-media"
            @mouseenter="demoHovered = true" @mouseleave="demoHovered = false"
            @focusin="demoFocused = true" @focusout="demoFocused = false">
            <button type="button" class="knowledge-visual-entry" aria-haspopup="dialog"
              @click="visualDialog?.open(visualPreview.assetId)">
              <ScenePicture :scene="visualPreview.assetId" />
              <span>{{ visualPreview.label }}{{ demoVisuals.length ? ' · 3D 演示' : '' }}</span>
            </button>
            <div v-if="demoVisuals.length > 1" class="knowledge-visual-controls">
              <button type="button" aria-label="上一张 3D 场景" @click="moveDemo(-1)">‹</button>
              <button type="button" aria-label="下一张 3D 场景" @click="moveDemo(1)">›</button>
            </div>
          </div>
        </KnowledgeBanner>
        <div v-if="drawn" class="knowledge-drawn">
          <KnowledgeMarkdown v-if="reading.lead" :text="reading.lead" :format-text="articleText" @article="openArticle" />
          <KnowledgeFigure :scene="drawn.scene" :figure="drawn.figure" :format-text="articleText" role="group" aria-label="一张图说明" />
        </div>
        <div v-else-if="hasOverview" class="knowledge-lead" :class="{ 'knowledge-lead--cover-only': !reading.lead }">
          <KnowledgeMarkdown v-if="reading.lead" :text="reading.lead" :format-text="articleText" @article="openArticle" />
          <button type="button" class="knowledge-overview" aria-haspopup="dialog" aria-label="放大横版总览图" @click="showOverview">
            <NativeKnowledgeImage :member="article?.visibility==='MEMBER'" :account-epoch="accountEpoch" :path="previewImage" :article-id="article.id" :article-version="article.version" size="thumbs" :available="props.available" :connected="props.connected" :alt="article.title + '总览图'" loading="lazy" />
          </button>
        </div>
        <div v-if="articleDemo" :key="article.id" class="knowledge-demo-lead">
          <h3>完整操作演示</h3>
          <KnowledgeDemo :member-media="article.visibility==='MEMBER'" :account-epoch="accountEpoch" :article-id="article.id" :article-version="article.version" :protected-media="article.visibility!=='GUEST'" :path="articleDemo.path" :active="playingClip === 'lead'" caption="完整操作演示"
            @ratio="setClipRatio('lead', $event)" />
        </div>
        <div v-if="article.externalSource" class="wechat-source">
          <p>微信公众号 · {{ article.externalSource.account }}<template v-if="article.externalSource.publishedOn"> · {{ article.externalSource.publishedOn }}</template></p>
          <button type="button" @click="copyLink(article.externalSource.originalUrl)">复制原文链接</button>
          <p class="source-url">{{ article.externalSource.originalUrl }}</p>
        </div>
        <nav v-if="!chapters && readableLayers.length > 1" class="knowledge-actions" aria-label="知识阅读层次">
          <button v-for="item in readableLayers" :key="item.id" type="button" :aria-pressed="layerId === item.id" @click="layerId = item.id">{{ names[item.id] }}</button>
        </nav>
        <KnowledgeMarkdown v-if="chapters || layer" :key="article.id" :text="chapters || layer!.text" :chaptered="Boolean(chapters)"
          :format-text="articleText" :clips="articleDemo?.inline ?? []" @article="openArticle">
          <template #clip="{ clip }">
            <h4>{{ clip.caption }}</h4>
            <KnowledgeDemo :member-media="article.visibility==='MEMBER'" :account-epoch="accountEpoch" :article-id="article.id" :article-version="article.version" :protected-media="article.visibility!=='GUEST'" v-if="articleDemo" :path="articleDemo.path" :active="playingClip === clip.anchor"
              :clip="clip.id" :caption="clip.caption" @ratio="setClipRatio(clip.anchor, $event)" />
          </template>
        </KnowledgeMarkdown>
        <TeamArticleFiles v-if="accountEpoch !== undefined && teamFiles.has(article.id)" :epoch="accountEpoch" :article="article.id" :files="teamFiles.get(article.id)!" />
        <section v-if="article.sources.length">
          <h3>出处</h3><ul class="knowledge-sources"><li v-for="source in article.sources" :key="source.id">
            {{ source.id }} · {{ knowledgeSourceTitle(source, brandName, article.id, article.kind) }}<span v-if="source.locator"> · {{ source.locator }}</span>
            <button v-if="knowledgeSourceUrl(source.url)" type="button" @click="copyLink(source.url)">复制来源链接</button>
          </li></ul>
        </section>
        <small v-if="copyStatus" role="status">{{ copyStatus }}</small>
      </article>
      <article v-else-if="opening" class="knowledge-panel knowledge-reader" aria-busy="true">
        <div class="knowledge-reader-bar"><button type="button" @click="browse">返回知识列表</button></div>
        <KnowledgeBanner class="knowledge-reader-title" :category="opening.categoryId">
          <template #words>
            <span>{{ home?.categories.find(row => row.id === opening?.categoryId)?.label }}</span>
            <h2>{{ display(opening, opening.title) }}</h2>
            <p>{{ display(opening, opening.summary) }}</p>
          </template>
        </KnowledgeBanner>
        <p role="status">正在打开正文…</p>
      </article>
      <template v-else>
        <div class="knowledge-filters">
          <div v-if="!atHome && snapshot" class="knowledge-filter-row" role="group" aria-label="文章分类">
            <button v-if="home" type="button" @click="showHome">知识库首页</button>
            <button type="button" :aria-pressed="!category" @click="emit('category', '')">全部分类</button>
            <button v-for="item in snapshot.categories" :key="item.id" type="button" :aria-pressed="category === item.id" @click="emit('category', item.id)">{{ item.label }}</button>
          </div>
          <div v-if="snapshot || atHome" class="knowledge-filter-row knowledge-topics" role="group" aria-label="文章关键词">
            <button v-for="item in knowledgeTopics" :key="item" type="button" :aria-pressed="topic === item" @click="topic = topic === item ? '' : item">{{ item }}</button>
          </div>
        </div>
        <template v-if="atHome && home">
          <h2>先选一个方向</h2>
          <div class="knowledge-categories">
            <button v-if="teamCount" type="button" class="knowledge-category-card" data-team-group @click="emit('category', teamCategory.id)">
              <KnowledgeCover :card="categoryCover({ ...teamCategory, count: teamCount })" :brand-name="brandName" />
              <span><strong>{{ teamCategory.label }}</strong><small>{{ teamCount }} 篇</small></span>
            </button>
            <button v-for="row in home.categories" :key="row.id" type="button" class="knowledge-category-card" @click="emit('category', row.id)">
              <KnowledgeCover :card="categoryCover(row)" :brand-name="brandName" />
              <span><strong>{{ row.label }}</strong><small>{{ row.count }} 篇</small></span>
            </button>
          </div>
          <div class="knowledge-featured-heading"><h2>推荐阅读</h2><button type="button" @click="listAll = true">查看全部文章</button></div>
        </template>
        <h2 v-else>{{ searchInput.trim() ? '搜索结果' : topic || categoryNames.get(category) || '全部知识' }}</h2>
        <div class="knowledge-grid">
          <button v-for="card in shownCards" :key="card.id" type="button" class="knowledge-card"
            :aria-label="`查看${display(card, card.title)}`" :aria-description="[knowledgeReaderText(card.visibility), display(card, card.summary)].filter(Boolean).join(' · ')"
            :aria-haspopup="snapshot && !canRead(card) ? 'dialog' : undefined" @click="openArticle(card.id)">
            <KnowledgeCover :card="card" :brand-name="brandName" :category="categoryNames.get(card.categoryId)" :keywords="canRead(card) ? coverKeywords.get(card.id) : undefined"
              :available="available" :connected="connected" />
            <span class="knowledge-card-visibility" :data-visibility="card.visibility ?? 'LOGIN'"
              :title="knowledgeReaderText(card.visibility)" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" focusable="false">
                <template v-if="card.visibility === 'GUEST'">
                  <circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" />
                </template>
                <path v-else-if="card.visibility === 'OEM'" d="m3 9 4-5h10l4 5-9 11L3 9zm0 0h18M7 4l5 16 5-16" />
                <template v-else><circle cx="12" cy="8" r="3.5" /><path d="M5 20v-1a7 6 0 0 1 14 0v1" /></template>
              </svg>
            </span>
            <span class="knowledge-card-content">
              <strong>{{ display(card, card.title) }}</strong>
              <span v-if="card.summary" class="knowledge-card-summary"><span>{{ display(card, card.summary) }}</span></span>
            </span>
          </button>
        </div>
        <p v-if="!atHome && !cards.length && !busy" role="status">{{ searchInput.trim() || topic ? '没有找到相关的文章。可以换个关键词或调整分类。' : '当前分类暂无文章。' }}</p>
      </template>
    </template>
    <KnowledgeVisualDialog ref="visualDialog" :references="visualReferences" :account-epoch="accountEpoch" />
    <dialog ref="overviewDialog" class="knowledge-image-dialog" :class="{ 'original-size': originalImageSize }" aria-label="横版总览图" @close="showFullImage = false">
      <button type="button" autofocus @click="overviewDialog?.close()">关闭</button>
      <button type="button" @click="originalImageSize = !originalImageSize">{{ originalImageSize ? '适应窗口' : '原尺寸' }}</button>
      <NativeKnowledgeImage :member="article?.visibility==='MEMBER'" :account-epoch="accountEpoch" v-if="showFullImage && overviewImage" :path="overviewImage" :article-id="article?.id || ''" :article-version="article?.version || 0" size="covers" :private-original="article?.visibility!=='GUEST'" :available="props.available" :connected="props.connected" :alt="article?.title" />
    </dialog>
  </section>
</template>

<style scoped>
.knowledge-page { padding: clamp(10px,2vw,24px); color: var(--approved-ink); font-size: var(--desktop-font-body); }
.knowledge-overview { display: block; width: 100%; margin: 18px 0; padding: 0; overflow: hidden; }
.knowledge-lead { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: clamp(16px, 3vw, 36px); align-items: start; margin-block: 16px; }
@media (max-width: 740px) { .knowledge-lead { grid-template-columns: minmax(0, 1fr); } }
.knowledge-drawn { display: grid; gap: 14px; margin: 18px 0 26px; }
.knowledge-lead--cover-only { grid-template-columns: minmax(0, 32rem); justify-content: center; }
.knowledge-overview img { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: contain; }
.knowledge-image-dialog { max-width: 96vw; max-height: 95vh; border: 0; border-radius: 10px; }
.knowledge-image-dialog img { display: block; width: min(1600px, 88vw); height: auto; }
.knowledge-image-dialog.original-size img { width: auto; max-width: none; }
h1, h2, h3, h4 { margin: 0 0 8px; }
h1 { font-size: var(--desktop-font-title); }
h2 { font-size: var(--desktop-font-section); }
h3, h4 { font-size: var(--desktop-font-body); }
p { line-height: 1.65; margin: 8px 0; overflow-wrap: anywhere; }
.knowledge-heading { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.knowledge-heading h1 { margin: 4px 0; }
.knowledge-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.knowledge-discovery { display: flex; flex: 0 1 430px; flex-wrap: nowrap; align-items: center; max-width: 100%; min-width: 0; margin-inline-start: auto; }
.knowledge-discovery button { flex: none; white-space: nowrap; }
.knowledge-search { position: relative; display: flex; flex: 1 1 auto; min-width: 0; }
.knowledge-search svg { position: absolute; inset: 0 auto 0 10px; margin-block: auto; width: 18px; color: var(--approved-blue); pointer-events: none; }
.knowledge-search input { width: 100%; min-width: 0; padding-inline-start: 36px; }
.knowledge-filters { display: grid; gap: 8px; margin: 18px 0; }
.knowledge-filter-row { display: flex; flex-wrap: wrap; gap: 8px; }
.knowledge-filter-row button { min-height: 32px; }
.knowledge-topics button { border-radius: 99px; background: #edf4f8; }
.knowledge-topics button[aria-pressed="true"] { background: #155b93; }
button, input { min-height: 38px; font: inherit; padding: 6px 12px; color: inherit; background: white; border: 1px solid var(--approved-line); border-radius: 8px; }
button { color: var(--approved-blue); cursor: pointer; }
button[aria-pressed="true"], button[type="submit"] { background: #155b93; border-color: #155b93; color: white; }
button:disabled { opacity: .55; cursor: default; }
button:focus-visible, input:focus-visible { outline: 2px solid #246597; outline-offset: 2px; }
input { flex: 1; min-width: 130px; }
.knowledge-panel, .knowledge-card { background: white; border: 1px solid var(--approved-line); border-radius: 14px; min-width: 0; }
.knowledge-panel { padding: 18px; }
.knowledge-reader-bar { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 16px; margin-bottom: 14px; }
.knowledge-reader { max-width: 1040px; margin-inline: auto; padding: clamp(14px, 3vw, 38px); }
.knowledge-visual-media { flex: 0 0 auto; width: min(100%, 13rem); }
.knowledge-reader-title .knowledge-visual-entry {
  position: relative; display: block; width: 100%; aspect-ratio: 16 / 10; overflow: hidden; padding: 0;
  background: #dce9ee; border: 3px solid #fff; border-radius: 14px; box-shadow: 0 4px 14px #173a6626; text-align: start;
}
.knowledge-visual-entry :deep(img) { display: block; width: 100%; height: 100%; object-fit: cover; }
.knowledge-reader-title .knowledge-visual-entry span {
  position: absolute; inset: auto 0 0; padding: 14px 9px 7px; color: #fff;
  background: linear-gradient(transparent, rgb(13 35 53 / 92%)); line-height: 1.35;
}
.knowledge-visual-controls { display: flex; justify-content: flex-end; gap: 5px; margin-top: 5px; }
.knowledge-visual-controls button { width: 28px; min-height: 25px; padding: 0; line-height: 1; }
.knowledge-reader-title span { font-weight: 700; font-size: var(--desktop-font-caption); }
.knowledge-reader-title :deep(.banner-words) > span { display: inline-block; padding: 3px 12px; color: #173a66; background: #ffd977; border-radius: 99px; }
.knowledge-reader-title h2 { margin-block: 10px 6px; color: #173a66; font-size: clamp(22px, 2.6vw, 34px); font-weight: 800; line-height: 1.3; }
.knowledge-reader-title p { margin-bottom: 0; }
.knowledge-categories { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr)); gap: 12px; margin-bottom: 24px; }
.knowledge-category-card { display: flex; flex-direction: column; padding: 0; overflow: hidden; border-radius: 14px; color: inherit; text-align: start; }
.knowledge-category-card > span:last-child { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 9px 12px; }
.knowledge-category-card small { flex: none; color: var(--approved-muted); }
.knowledge-category-card:hover { border-color: #5488ad; box-shadow: 0 3px 12px rgb(32 75 109 / 10%); }
.knowledge-featured-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.knowledge-featured-heading h2 { margin: 0; }
.knowledge-grid { display: grid; grid-template-columns: repeat(auto-fill,minmax(min(100%,240px),1fr)); gap: 14px; }
.knowledge-card { position: relative; display: flex; flex-direction: column; padding: 0; color: inherit; text-align: start; }
.knowledge-card > .knowledge-cover { border-radius: inherit; }
.knowledge-card:hover { border-color: #5488ad; box-shadow: 0 3px 12px rgb(32 75 109 / 10%); }
.knowledge-card-visibility {
  position: absolute;
  z-index: 1;
  /* Center on the midpoint of the card's 14px corner arc. */
  inset-block-start: -8.25px;
  inset-inline-end: -8.25px;
  display: grid;
  place-items: center;
  width: 22.5px;
  height: 22.5px;
  color: #285b83;
  background: #f5faff;
  border: 1px solid currentColor;
  border-radius: 50%;
}
.knowledge-card-visibility[data-visibility="GUEST"] { color: #206a59; background: #f1fbf7; }
.knowledge-card-visibility[data-visibility="OEM"] { color: #81551d; background: #fff8ec; }
.knowledge-card-visibility svg { width: 12px; height: 12px; }
.knowledge-card-content {
  position: absolute;
  inset: auto 0 0;
  display: grid;
  grid-template-rows: auto 0fr;
  max-block-size: calc(100% - 31px);
  padding: 9px 14px;
  color: white;
  background: rgb(12 33 54 / 82%);
  border-end-start-radius: inherit;
  border-end-end-radius: inherit;
  overflow-wrap: anywhere;
  transition: grid-template-rows 220ms ease;
}
.knowledge-card-content strong {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  line-height: 1.35;
}
.knowledge-card-summary {
  min-block-size: 0;
  overflow: hidden;
  opacity: 0;
  color: #eef5fb;
  font-size: var(--desktop-font-caption);
  line-height: 1.5;
  scrollbar-width: thin;
  scrollbar-color: rgb(255 255 255 / 45%) transparent;
  transition: opacity 160ms ease;
}
.knowledge-card-summary > span { display: block; padding-block-start: 5px; }
.knowledge-card:is(:hover, :focus-visible) .knowledge-card-content { grid-template-rows: auto 1fr; }
.knowledge-card:is(:hover, :focus-visible) .knowledge-card-summary { opacity: 1; overflow: auto; }
@media (prefers-reduced-motion: reduce) {
  .knowledge-card-content, .knowledge-card-summary { transition: none; }
}
.knowledge-primary { background: #155b93; color: white; border-color: #155b93; }
.knowledge-sources { padding-inline-start: 18px; }
.knowledge-sources li { margin: 5px 0; }
.knowledge-sources button { min-height: 30px; padding: 2px 8px; margin-inline-start: 6px; }
.source-url { overflow-wrap: anywhere; user-select: all; }
</style>
