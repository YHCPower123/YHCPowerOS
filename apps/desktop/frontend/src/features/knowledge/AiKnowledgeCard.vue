<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { AiCitation, HomeAiAnswer } from "../../application/homeConversation";
import { knowledgeBrandText, knowledgeSourceTitle } from "../../application/knowledgeBrand";
import { knowledgeReaderImage, type KnowledgeVisualReference } from "../../../../../../packages/domain/src/platformKnowledge";
import { isTeamArticle, teamCategory } from "../../infrastructure/teamLibrary";
import KnowledgeMarkdown from "./KnowledgeMarkdown.vue";
import NativeKnowledgeImage from "./NativeKnowledgeImage.vue";
import ScenePicture from '../assets3d/ScenePicture.vue';

const props = withDefaults(defineProps<{ answer: HomeAiAnswer; brandName: string; visuals: KnowledgeVisualReference[];
  available?: boolean; connected?: boolean; accountEpoch?: number | undefined }>(), {available:false,connected:false});
const emit = defineEmits<{ openReference: [citation: AiCitation]; openVisual: [reference: KnowledgeVisualReference] }>();
const references = computed(() => {
  const groups: Array<{ citation: AiCitation; excerpts: AiCitation[] }> = [];
  for (const citation of props.answer.citations) {
    let group = groups.find(item => item.citation.articleId === citation.articleId && item.citation.version === citation.version);
    if (!group) { group = {citation, excerpts: []}; groups.push(group); }
    if (!group.excerpts.some(item => item.excerptId === citation.excerptId)) group.excerpts.push(citation);
  }
  return groups;
});
const photo = computed(() => {
  for (const citation of props.answer.citations) {
    const match = props.answer.knowledgeMedia?.find(item => item.articleId === citation.articleId
      && item.version === citation.version && item.excerptId === citation.excerptId);
    const thumb = knowledgeReaderImage(match?.thumbnail, "thumbs"), full = knowledgeReaderImage(match?.image, "covers");
    if (thumb && full) return {thumb, full, title: citation.title, articleId:citation.articleId, version:citation.version};
  }
  return null;
});
const visual = computed(() => photo.value ? undefined : props.visuals[0]);
const imageDialog = ref<HTMLDialogElement>();
const expanded = ref(false);
const imageUnavailable = ref(false);
function closeImage() { expanded.value=false; if(imageDialog.value?.open) imageDialog.value.close(); }
watch(() => [props.answer, props.connected, props.accountEpoch], () => {closeImage();imageUnavailable.value=false;});
function openImage() { expanded.value = true; imageUnavailable.value=false; imageDialog.value?.showModal(); }
function follow(id: string) {
  const source = props.answer.citations.find(citation => citation.articleId === id);
  if (source) emit("openReference", source);
}
</script>

<template>
  <article class="knowledge-answer" data-ai-knowledge-answer>
    <div :class="['knowledge-answer-grid', { 'has-media': photo || visual }]">
      <section>
        <KnowledgeMarkdown class="knowledge-answer-body" :text="answer.text" @article="follow" />
        <div v-if="references.length" class="knowledge-answer-sources" aria-label="参考知识">
          <div v-for="group in references" :key="group.citation.articleId + ':' + group.citation.version" class="knowledge-answer-source">
            <div class="knowledge-source-heading">
              <h3>{{ knowledgeBrandText(group.citation.title, brandName, group.citation.articleId) }} <small v-if="isTeamArticle(group.citation.articleId)" class="knowledge-team-mark" data-team-source>{{ teamCategory.label }}</small></h3>
              <button type="button" @click="emit('openReference', group.citation)">查看原文</button>
            </div>
            <details class="knowledge-answer-point">
              <summary>查看相关要点</summary>
              <div v-for="citation in group.excerpts" :key="citation.excerptId">
                <button v-if="citation.excerptId!==group.citation.excerptId" type="button" @click="emit('openReference',citation)">定位此段</button>
                <h4>{{ knowledgeBrandText(citation.section, brandName, citation.articleId) }}</h4>
                <KnowledgeMarkdown :text="knowledgeBrandText(citation.text, brandName, citation.articleId)" @article="follow" />
                <ul v-if="citation.sources.length"><li v-for="source in citation.sources" :key="source.id">
                  {{ knowledgeSourceTitle({ ...source, url: null }, brandName, citation.articleId, 'KNOWLEDGE') }}
                  <template v-if="source.locator"> · {{ source.locator }}</template>
                </li></ul>
              </div>
            </details>
          </div>
        </div>
      </section>
      <aside v-if="photo || visual" aria-label="知识库相关媒体">
        <button v-if="photo" type="button" class="knowledge-answer-media" aria-haspopup="dialog" @click="openImage">
          <NativeKnowledgeImage :key="photo.articleId + ':' + photo.version" :path="photo.thumb" :article-id="photo.articleId" :article-version="photo.version" size="thumbs"
            :available="available" :connected="connected" :account-epoch="accountEpoch" :alt="photo.title" loading="lazy" />
          <span>查看原文总览图</span>
        </button>
        <button v-else-if="visual" type="button" class="knowledge-answer-media" aria-haspopup="dialog" @click="emit('openVisual', visual)">
          <ScenePicture :scene="visual.assetId" />
          <span>查看 3D · {{ visual.label }}</span>
        </button>
      </aside>
    </div>
    <dialog v-if="photo" ref="imageDialog" aria-label="知识库横版总览图" @close="expanded = false">
      <button type="button" autofocus @click="closeImage">关闭</button>
      <p v-if="imageUnavailable" role="status">图片暂不可用，可查看原文。</p>
      <NativeKnowledgeImage v-if="expanded" :path="photo.full" :article-id="photo.articleId" :article-version="photo.version" size="covers" :private-original="true"
        :available="available" :connected="connected" :account-epoch="accountEpoch" :alt="photo.title" @unavailable="imageUnavailable=true" />
    </dialog>
  </article>
</template>

<style scoped>
.knowledge-answer { margin-top: 10px; padding: clamp(12px, 2vw, 24px); border: 1px solid #d2dfe9; border-inline-start: 4px solid #3b739a; border-radius: 12px; background: #f9fbfd; color: #182f47; }
.knowledge-answer-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
.knowledge-answer-grid.has-media { grid-template-columns: minmax(0, 1fr) minmax(176px, 30%); }
.knowledge-answer-sources { margin-top: 16px; border-top: 1px solid #dee8ef; }
.knowledge-answer-source { padding-top: 10px; }
.knowledge-source-heading { display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap; }
.knowledge-source-heading h3 { margin:0; font-weight:500;font-size:var(--desktop-font-body); }
.knowledge-team-mark { padding:2px 8px;border-radius:99px;background:#e3f1ea;color:#1b6b3a;white-space:nowrap; }
.knowledge-source-heading button { min-height:36px;padding:6px 10px;border:1px solid #d2dfe9;border-radius:8px;background:#fff;color:#275574;cursor:pointer; }
h4 { margin: 12px 0 6px; font-size: var(--desktop-font-body); font-weight:500; line-height: 1.4; }
.knowledge-answer-point { margin-top: 6px; }
summary { color: #275574; cursor: pointer; padding-block:6px; }
aside { display: grid; gap: 10px; align-content: start; }
.knowledge-answer-media { display: grid; gap: 6px; text-align: start; padding: 8px; background: white; border: 1px solid #d2dfe9; border-radius: 8px; }
.knowledge-answer-media :deep(img) { width: 100%; aspect-ratio: 16 / 9; object-fit: contain; background: #f0f5f8; }
dialog { max-width: 96vw; max-height: 95vh; border: 0; border-radius: 10px; }
dialog img { display: block; width: min(88vw, 1600px); }
@media (max-width: 800px) { .knowledge-answer-grid.has-media { grid-template-columns: minmax(0, 1fr); } }
</style>
