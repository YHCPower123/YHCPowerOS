<script setup lang="ts">
import {onBeforeUnmount, ref, watch} from 'vue';
import {invokeDesktopCommand} from '../../infrastructure/desktopBridge';
import {contentArrivals} from '../../infrastructure/siteContent';
const props=defineProps<{path?:string|undefined;articleId:string;articleVersion:number;size:'thumbs'|'covers';available:boolean;connected:boolean;member?:boolean;privateOriginal?:boolean;accountEpoch?:number|undefined}>();
const emit=defineEmits<{unavailable:[]}>();
const source=ref((props.member||props.privateOriginal)?undefined:props.path);
let epoch=0,attempted=false,ownedUrl:string|undefined;
function retire(){epoch++;if(ownedUrl)URL.revokeObjectURL(ownedUrl);ownedUrl=undefined;attempted=false;source.value=(props.member||props.privateOriginal)?undefined:props.path;}
watch(()=>[props.path,props.articleId,props.articleVersion,props.available,props.connected,props.member,props.privateOriginal,props.accountEpoch],()=>{retire();if(props.member||props.privateOriginal)void recover();},{flush:'sync',immediate:true});
// Read once more when missing pictures have arrived.
const turn=ref(0);
watch(contentArrivals,()=>{if(!attempted||ownedUrl)return;retire();turn.value++;if(props.member||props.privateOriginal)void recover();});
onBeforeUnmount(retire);
async function recover(){
 if(attempted||!props.available||!props.path||(props.member&&(!props.connected||props.accountEpoch===undefined))){emit('unavailable');return;}
 attempted=true;const ticket=epoch;
 try{
  const data=await invokeDesktopCommand<ArrayBuffer>(props.member?'read_member_knowledge_image':'read_knowledge_image',{articleId:props.articleId,articleVersion:props.articleVersion,size:props.size,...(props.member?{accountEpoch:props.accountEpoch}:{})});
  if(ticket!==epoch)return;
  if(!(data instanceof ArrayBuffer)||data.byteLength<4||data.byteLength>1024*1024){emit('unavailable');return;}
  const bytes=new Uint8Array(data);if(bytes[0]!==255||bytes[1]!==216||bytes[2]!==255){emit('unavailable');return;}
  ownedUrl=URL.createObjectURL(new Blob([data],{type:'image/jpeg'}));source.value=ownedUrl;
 }catch{if(ticket===epoch)emit('unavailable');/* Never turn a denied resource into public content. */}
}
</script>
<template><img :key="turn" :src="source" @error="recover" /></template>
