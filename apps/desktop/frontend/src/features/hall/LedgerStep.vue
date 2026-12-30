<script setup lang="ts">
import {inject,computed} from 'vue'
import PowerLedger from '../tools/PowerLedger.vue'
import {powerLedgerKey} from '../tools/powerLedgerPort'
import {fromLedger,go} from './hallDemo'
const access=inject(powerLedgerKey,null),signed=computed(()=>!!access?.value)
</script>
<template>
 <div class="col">
  <section class="card"><div class="hd"><h2>电和碳都有账可查</h2><span class="r"><button type="button" class="btn main" data-next @click="go('income')">下一步：收益分配</button></span></div>
   <p class="note">每 15 分钟按电表读数记一笔，写明发了多少、谁用了、属于谁。每笔都有签名，改动会被查出来；每月再按电量算出每吨碳。{{signed?(fromLedger?'下面第一个示例电站就是这个项目，收益分配会直接用它的电量。':'下面是平台的示例电站，方案容量改过以后，收益分配按比例换算电量。'):''}}</p></section>
  <PowerLedger/>
 </div>
</template>
