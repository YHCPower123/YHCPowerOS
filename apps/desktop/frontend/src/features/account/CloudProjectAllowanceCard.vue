<script setup lang="ts">
import { computed } from 'vue';
import type { CloudProjectAllowance, Offer } from './ProductPayment.vue';

const props = defineProps<{ allowance: CloudProjectAllowance; offers: readonly Offer[]; canPay: boolean }>();
defineEmits<{ buy: [offer: Offer] }>();
const packs = computed(() => props.offers.filter(offer => offer.kind === 'PROJECT_PACK'));
const add = computed(() => packs.value.find(offer => /^PROJECTS-\d+$/.test(offer.sku)));
const renew = computed(() => packs.value.find(offer => offer.sku.endsWith('-RENEW')));
const size = computed(() => Number(add.value?.sku.split('-')[1]));
const price = (offer: Offer) => `¥${(offer.amountFen / 100).toLocaleString('zh-CN')}`;
const day = (value: string) => new Date(value).toLocaleDateString('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });
</script>

<template>
  <section class="account-card" data-cloud-allowance aria-labelledby="cloud-allowance-heading">
    <h2 id="cloud-allowance-heading">云端项目</h2>
    <div class="account-setting">
      <div>
        <h3>已保存 {{ allowance.used }} / {{ allowance.limit }} 个</h3>
        <p>{{ allowance.keepDays === null ? '长期保存在云端' : `临时保存，每个 ${allowance.keepDays} 天` }}{{ allowance.added ? `，其中加购 ${allowance.added} 个` : '' }}。</p>
        <p v-for="pack in allowance.packs" :key="pack.startsAt + pack.expiresAt">
          加购 {{ pack.projects }} 个，{{ Date.parse(pack.startsAt) > Date.now() ? `${day(pack.startsAt)}起，` : '' }}{{ day(pack.expiresAt) }}到期{{ pack.renewed ? '，已续费' : '' }}
        </p>
        <p v-if="add">加购按年计费，可以买多份。到期后已保存的项目保留，不能再新增。</p>
      </div>
      <div v-if="add" class="account-setting-actions">
        <button v-if="renew" type="button" class="secondary" data-renew-projects :disabled="!canPay" @click="$emit('buy', renew)">续费一年 {{ price(renew) }}</button>
        <button type="button" data-add-projects :disabled="!canPay" @click="$emit('buy', add)">加购 {{ size }} 个 {{ price(add) }}／年</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.account-card { margin: 20px 0; padding: 24px; border: 1px solid var(--approved-line); border-radius: 18px; background: white; }
h2 { margin: 0 0 12px; font-size: var(--desktop-font-section); }
h3, p { margin: 0; font-size: inherit; line-height: 1.7; }
p { color: var(--approved-muted); }
.account-setting, .account-setting-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
button { min-height: 40px; padding: 4px 14px; border: 1px solid #155b93; border-radius: 10px; background: #155b93; color: white; font: inherit; cursor: pointer; }
button.secondary { background: white; color: #155b93; }
button:disabled { opacity: .55; cursor: default; }
button:focus-visible { outline: 3px solid #278acb; outline-offset: 3px; }
</style>
