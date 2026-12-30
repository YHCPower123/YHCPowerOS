<script setup lang="ts">
import {computed} from "vue";
import type {hydronics} from "./meterAnalysis";
const props=defineProps<{cold:boolean;active:boolean;loop:ReturnType<typeof hydronics>}>();
const label=computed(()=>props.cold?"冷冻水供回水循环":"二次侧换热示意");
</script>
<template>
 <div class="circuit" :class="{running:active&&loop,idle:!loop}">
  <svg v-if="cold" viewBox="0 0 636 192" role="img" :aria-label="label">
   <g fill="none" stroke-linejoin="round">
    <path d="M135 60H520" stroke="#1276a7" stroke-width="12"/>
    <path d="M520 139H135" stroke="#415b99" stroke-width="12"/>
    <g stroke-width="3" stroke-dasharray="12 14" class="stream">
     <path d="M135 60H520" stroke="#169199"/>
     <path d="M520 139H135" stroke="#5c80bd"/>
    </g>
   </g>
   <path d="M315 49l19 11-19 11Z" fill="#259098"/><path d="M334 128l-19 11 19 11Z" fill="#6a7fb2"/>
   <g transform="translate(12 40)">
    <rect x="3" y="4" width="134" height="119" rx="8" stroke="#158eaa" stroke-width="2" fill="#f3f6fa"/>
    <rect x="11" y="12" width="118" height="68" rx="5" fill="#ffffff"/>
    <g v-for="x in [41,99]" :key="x" :transform="'translate('+x+',46)'">
     <circle r="25" fill="#e4edf6" stroke="#4aa3c4"/>
     <g class="fan"><path v-for="i in 5" :key="i" d="M0 0Q-15 -12 -7 -21Q8 -22 0 0" :transform="'rotate('+72*i+')'" fill="#038fad"/></g>
     <circle r="5" fill="#448d97"/>
    </g>
    <path v-for="i in 4" :key="i" :d="'M15 '+(81+8*i)+'h74'" stroke="#679bba" stroke-width="3"/>
    <rect x="100" y="89" width="26" height="17" rx="2" fill="#f3f6fa" stroke="#668eaa"/><circle cx="113" cy="97" r="4" :fill="loop?'#02957e':'#dbe5ee'"/>
   </g>
   <g transform="translate(510 44)">
    <rect width="112" height="112" rx="8" fill="#f3f6fa" stroke="#609ec3" stroke-width="2"/>
    <path v-for="i in 10" :key="i" :d="'M'+(9*i+6)+' 12v88'" stroke="#406986" stroke-width="4"/>
    <path d="M0 16H87a10 10 0 0 1 0 20H24a10 10 0 0 0 0 20H87a10 10 0 0 1 0 20H24a10 10 0 0 0 0 20H0" stroke="#008fa8" stroke-width="5" fill="none"/>
   </g>
   <text x="80" y="27">冷源</text><text x="566" y="27">末端盘管</text>
   <text x="325" y="36" fill="#0f919d">供水　{{loop?loop.supply+' °C':'缺测'}}</text>
   <text x="325" y="106" class="big">温差　{{loop?loop.lift+' K':'缺测'}}</text>
   <text x="325" y="178" fill="#6080ba">回水　{{loop?loop.back+' °C':'缺测'}}</text>
  </svg>
  <svg v-else viewBox="0 0 300 300" role="img" :aria-label="label">
   <g fill="none" stroke-linecap="round">
    <path d="M67 207V62H209" stroke="#ae5139" stroke-width="13"/>
    <path d="M228 109V250H169" stroke="#4a758d" stroke-width="13"/>
    <g stroke-dasharray="9 11" stroke-width="3" class="stream">
     <path d="M67 207V62H209" stroke="#a07746"/>
     <path d="M228 109V250H169" stroke="#3d8ba8"/>
    </g>
   </g>
   <path d="M119 52l17 10-17 10Z" fill="#a07746"/><path d="M238 171l-10 17-10-17Z" fill="#3d8ba8"/>
   <g transform="translate(181 37)">
    <path d="M4 15h88M4 73h88" stroke="#c65c38" stroke-width="5"/>
    <rect v-for="k in 7" :key="k" :x="k*13-10" y="4" width="10" height="80" rx="5" :fill="'hsl('+(10+k*3)+' 78% '+(54+k*2)+'%)'"/>
   </g>
   <g transform="translate(22 194)">
    <path d="M13 82h117M20 75v8M115 75v8" stroke="#566f86" stroke-width="6"/>
    <rect x="0" y="4" width="150" height="71" rx="5" stroke="#566f86" stroke-width="2" fill="#f3f6fa"/>
    <path v-for="k of 15" :key="k" :d="'M'+(k*9+2)+' 11l-4 12 8 15-8 16 4 14'" stroke-width="4" :stroke="k%2?'#cd5630':'#2f8ab9'" fill="none"/>
    <path d="M-5 17H156M-5 64H156" stroke="#566f86" stroke-width="3"/>
   </g>
   <text x="102" y="34" fill="#b16e31">供水　{{loop?loop.supply+' °C':'缺测'}}</text>
   <text x="151" y="129">温差</text><text x="151" y="159" class="big">{{loop?loop.lift+' K':'缺测'}}</text>
   <text x="221" y="284" fill="#4e88a7">回水 {{loop?loop.back+' °C':'缺测'}}</text>
  </svg>
 </div>
</template>
<style scoped>
.circuit{position:relative;flex:1;min-height:0}
svg{position:absolute;inset:0;width:100%;height:100%;fill:#566f86}
text{text-anchor:middle;font:17px "Microsoft YaHei UI",sans-serif}
text.big{font-size:23px;font-weight:600;fill:#102a43}
.running .stream{animation:current 1.7s linear infinite}
.running .fan{animation:spin 4s linear infinite}
.idle{filter:grayscale(1)}
@keyframes current{to{stroke-dashoffset:-104}}
@keyframes spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.running .stream,.running .fan{animation:none}}
</style>
