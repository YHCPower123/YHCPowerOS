<script setup lang="ts">
import { computed } from "vue";
import AiAccessCard from './AiAccessCard.vue';
import type {ConversationAccessPrompt} from '../application/conversationAccess';
import ConversationComposer from "./ConversationComposer.vue";
import { siteLogo, siteName, withProductName, type DesktopBrand } from "../application/desktopBrand";
import { defaultHomeInfo, type HomeInfo } from "../application/homeInfo";
const brandUrl = siteLogo ?? "/brand/源和储_注册商标_用户提供原图.png";
const props = defineProps<{ attachmentOwner?:string|null; attachmentReset?:number; accessPrompt?: ConversationAccessPrompt | null; objective: string; draftAvailable: boolean; draftBusy: boolean; accountName?: string | null; brand?: DesktopBrand | null; homeInfo?: HomeInfo; conversationBusy?: boolean; conversationMessage?: string; aiAvailable?: boolean; }>();
const emit = defineEmits<{ "update:objective": [value: string]; send: []; accessAction: []; inspectArchives: [files: File[], accept: () => void]; inspectSiteImage: [file: File, accept: () => void] }>();
const accountName = computed(() => props.accountName?.trim());
const content = computed(() => props.homeInfo ?? defaultHomeInfo);
const themeParts = computed(() => withProductName(content.value.theme).split(/(\*\*[^*\n]+\*\*)/).map((text, index) => ({
  text: index % 2 ? text.slice(2, -2) : text,
  emphasized: index % 2 === 1,
})));
</script>

<template>
  <section class="approved-start" aria-labelledby="approved-start-title">
    <div class="approved-start-inner">
      <div class="approved-hero-logo"><img :src="brand?.logoUrl ?? brandUrl" :alt="brand?.logoUrl ? brand.name : siteName ?? '源和储注册商标'" /></div>
      <h1 id="approved-start-title">嗨，{{ accountName ? accountName + '，' : '' }}我们一起探索新能源</h1>
      <AiAccessCard v-if="accessPrompt" :prompt="accessPrompt" @action="emit('accessAction')" />
      <ConversationComposer :attachment-reset="attachmentReset??0" :attachment-owner="attachmentOwner??null" :compact="!!accessPrompt" :objective="objective" :draft-available="draftAvailable" :draft-busy="draftBusy"
        :conversation-busy="conversationBusy" :ai-available="aiAvailable" bill-archives site-design label="项目目标"
        placeholder="告诉我项目位置、用能情况和目标，例如：广东惠州某园区，希望评估光伏、储能和充电桩方案…"
        @update:objective="emit('update:objective', $event)" @send="emit('send')" @inspect-archives="(files, accept) => emit('inspectArchives', files, accept)"
        @inspect-site-image="(file, accept) => emit('inspectSiteImage', file, accept)" />
      <p v-if="props.conversationMessage" class="approved-start-notice" role="status">{{ props.conversationMessage }}</p>
      <p class="approved-home-theme"><template v-for="(part, index) in themeParts" :key="index"><strong v-if="part.emphasized">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></p>
      <div class="approved-quick-grid">
        <article v-for="(card, index) in content.cards" :key="index"><b>{{ withProductName(card.title) }}</b><span>{{ withProductName(card.description) }}</span></article>
      </div>
    </div>
  </section>
</template>
