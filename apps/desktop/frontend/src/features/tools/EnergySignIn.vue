<script setup lang="ts">
import {signIn} from './energyOwner'
defineProps<{compact?:boolean}>()
</script>
<template>
 <section class="sign-in" :class="{compact}" data-energy-sign-in>
  <p>登录后可以建立自己的企业和园区。</p>
  <button v-if="signIn" type="button" @click="signIn()">登录</button>
 </section>
</template>
<style scoped>
.sign-in{padding:28px;background:white;border:1px solid #d6e5f1;border-radius:14px;color:#35556f;line-height:1.65}
.sign-in p{margin:0 0 14px}.sign-in.compact{padding:10px 7px;border:0;background:none;font-size:var(--desktop-font-caption,13px)}.compact p{margin-bottom:8px}
.sign-in button{font:inherit;padding:8px 22px;border:0;border-radius:7px;background:#136bbc;color:white;cursor:pointer}
</style>
