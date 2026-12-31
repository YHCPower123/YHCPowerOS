<script setup lang="ts">
import { computed } from 'vue';
import { bytesText } from '../../application/buildRecords';
import type { BuildSpace, Offer } from './ProductPayment.vue';

/** Room for the files of 工程记录: what is used, what was bought, and more of it. */
const props = defineProps<{ space: BuildSpace; offers: readonly Offer[]; canPay: boolean }>();
defineEmits<{ buy: [offer: Offer] }>();
const packs = computed(() => props.offers.filter(offer => offer.kind === 'SPACE_PACK'));
const add = computed(() => packs.value.find(offer => /^SPACE-\d+$/.test(offer.sku)));
const renew = computed(() => packs.value.find(offer => offer.sku.endsWith('-RENEW')));
const price = (offer: Offer) => `¥${(offer.amountFen / 100).toLocaleString('zh-CN')}`;
const day = (value: string) => new Date(value).toLocaleDateString('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });
</script>

<template>
  <section class="account-card" data-build-space aria-labelledby="build-space-heading">
    <h2 id="build-space-heading">工程记录空间</h2>
    <div class="account-setting">
      <div>
        <h3>已用 {{ bytesText(space.usedBytes) }} / {{ bytesText(space.mostBytes) }}</h3>
        <p>{{ space.keepDays === null ? '照片和文件长期保存在云端' : `照片和文件在云端临时保存 ${space.keepDays} 天，电脑程序会自动存到本机` }}{{ space.addedBytes ? `，其中购买 ${bytesText(space.addedBytes)}` : '' }}。</p>
        <p v-for="pack in space.packs" :key="pack.startsAt + pack.expiresAt">购买 {{ pack.gb }} GB，{{ Date.parse(pack.startsAt) > Date.now() ? `${day(pack.startsAt)}起，` : '' }}{{ day(pack.expiresAt) }}到期{{ pack.renewed ? '，已续费' : '' }}</p>
        <p v-if="add">按年计费，可以买多份{{ space.keepDays === null ? '' : '，买后云端的文件改为长期保存' }}。到期后已有的文件保留，超出时不能再上传。</p>
      </div>
      <div v-if="add" class="account-setting-actions">
        <button v-if="renew" type="button" class="secondary" data-renew-space :disabled="!canPay" @click="$emit('buy', renew)">续费一年 {{ price(renew) }}</button>
        <button type="button" data-add-space :disabled="!canPay" @click="$emit('buy', add)">购买 {{ add.sku.split('-')[1] }} GB {{ price(add) }}／年</button>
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
