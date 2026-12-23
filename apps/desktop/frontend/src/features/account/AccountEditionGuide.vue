<script setup lang="ts">
import { computed, inject } from "vue";
import { accountAccessKey } from "../../application/accountAccess";
import { accountEditions, editionHighlights, type AccountPaidEdition } from "./accountEditionGuide";

const access = inject(accountAccessKey, computed(() => null));

defineProps<{ showMonthly?: boolean; monthlyPrice?: string; personalAction: string; personalDisabled: boolean }>();
defineEmits<{ offer: [edition: AccountPaidEdition] }>();
</script>

<template>
  <section class="edition-guide" aria-labelledby="edition-heading">
    <h2 id="edition-heading">专属版本</h2>
    <div class="edition-cards">
      <template v-for="(edition, key) in accountEditions" :key="key">
      <article v-if="key !== 'monthly' || showMonthly" class="edition-card" :class="`edition-${key}`">
        <h3>{{ edition.name }}</h3>
        <div class="edition-price"><strong>{{ key === 'monthly' ? monthlyPrice ?? edition.price : edition.price }}</strong></div>
        <ul><li v-for="item in editionHighlights(key, access?.projects)" :key="item">{{ item }}</li></ul>
        <slot v-if="key === 'monthly'" name="monthly" />
        <button v-else-if="key !== 'free'" type="button" :disabled="key === 'personal' && personalDisabled" @click="$emit('offer', key)">
          {{ key === 'team' ? '¥2,980 起 · 选择服务' : personalAction }}
        </button>
      </article>
      </template>
    </div>
  </section>
</template>

<style scoped>
.edition-guide { display: grid; gap: 16px; min-width: 0; }
h2, h3 { margin: 0; font-size: var(--desktop-font-section); }
.edition-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 12px; }
.edition-card { display: flex; flex-direction: column; align-items: flex-start; border: 1px solid var(--approved-line); border-top: 3px solid #7193b0; border-radius: 14px; background: white; padding: 18px; min-width: 0; }
.edition-personal { border-top-color: #246597; }
.edition-monthly { border-top-color: #327387; }
.edition-team { border-top-color: #16816d; }
.edition-price { margin-top: 12px; }
.edition-price strong { font-size: 1.8em; font-variant-numeric: tabular-nums; }
ul { padding-inline-start: 1.25rem; margin: 10px 0 16px; line-height: 1.8; flex: 1; }
button { border: 1px solid var(--approved-line); border-radius: 8px; min-height: 40px; padding: 0 12px; background: white; color: var(--approved-blue); font: inherit; cursor: pointer; }
.edition-personal button, .edition-team button { background: #155b93; color: white; border-color: #155b93; }
button:disabled { opacity: .55; cursor: default; }
button:focus-visible { outline: 2px solid #246597; outline-offset: 2px; }
</style>
