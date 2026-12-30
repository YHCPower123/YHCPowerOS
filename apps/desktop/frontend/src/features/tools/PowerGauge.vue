<script setup lang="ts">
import {computed} from 'vue'
import {readingText} from './energyDisplay'
/** Present power against the installed capacity, as a half circle. Without a capacity the arc stays empty. */
const props=defineProps<{value:number|null;of?:number|undefined;label:string;unit?:string;off?:boolean}>()
const share=computed(()=>props.value==null||!props.of?0:Math.min(1,Math.abs(props.value)/props.of))
const said=computed(()=>`${props.label} ${readingText(props.value)} ${props.unit??'kW'}${props.of&&props.value!=null?'，装机的 '+Math.round(share.value*100)+'%':''}`)
</script>
<template>
 <div class="gauge" :class="{off}" role="img" :aria-label="said">
  <svg viewBox="0 0 120 66" aria-hidden="true"><path d="M10 60A50 50 0 0 1 110 60"/><path v-if="share" class="on" d="M10 60A50 50 0 0 1 110 60" pathLength="100" :stroke-dasharray="share*100+' 200'"/></svg>
  <b>{{readingText(value)}} <small>{{unit??'kW'}}</small></b><span>{{label}}</span>
 </div>
</template>
<style scoped>
.gauge{position:relative;width:clamp(112px,9cqw,150px);flex:none;text-align:center;font-variant-numeric:tabular-nums}
svg{display:block;width:100%}path{fill:none;stroke:#dbe5ee;stroke-width:9;stroke-linecap:round}.on{stroke:#0d64b8}.off .on{stroke:#b9cadb}
b{display:block;margin-top:-1.5em;font-weight:650;font-size:1.12em;white-space:nowrap}small{font-size:.75em;color:#566f86;font-weight:400}
span{font-size:.88em;color:#566f86}
</style>
