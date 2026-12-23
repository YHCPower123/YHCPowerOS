<script setup lang="ts">
import {computed,ref,shallowRef} from 'vue';
import AiConversationWorkspace from '../../src/components/AiConversationWorkspace.vue';
import KnowledgeWorkspace from '../../src/features/knowledge/KnowledgeWorkspace.vue';
import type {AiCitation} from '../../src/application/homeConversation';
import {conversationDefaults,ratioAnswer,imageAnswer,visualAnswer,insufficientAnswer,question,ratio} from './knowledge-fixtures';
import {calls,setImageDenied} from './fixtureBridge';
const scenario=ref('ratio'),view=ref('chat'),requested=shallowRef<AiCitation|null>(null),events=ref<string[]>([]);
const answer=computed(()=>scenario.value==='visual'?visualAnswer:scenario.value==='none'?insufficientAnswer:scenario.value==='image'||scenario.value==='denied'?imageAnswer:ratioAnswer);
const conversation=computed(()=>[{id:1,message:question,assistant:answer.value}]);
function choose(value:string){scenario.value=value;setImageDenied(value==='denied');view.value='chat';requested.value=null;events.value=[];}
function reference(c:AiCitation){events.value.push('openReference '+c.articleId+' v'+c.version);requested.value=c;view.value='article';}
function stale(){reference({...ratio,version:999});}
function back(){view.value='chat';events.value.push('return-to-chat');}
</script>
<template>
 <header class="qa-banner"><strong>知识回答组件验收沙箱</strong><p>确定性合成回包 · 非实时 AI · 没有账号/权益或受保护服务接线</p>
 <nav aria-label="合成场景"><button v-for="s in [['ratio','两来源比例回答'],['image','带图回答'],['denied','全图模拟拒绝'],['visual','3D入口路由'],['none','缺依据']]" :key="s[0]" @click="choose(s[0]!)">{{s[1]}}</button><button @click="stale">旧引用版本</button></nav></header>
 <main class="qa-surface">
  <template v-if="view==='chat'"><AiConversationWorkspace v-bind="conversationDefaults" :conversation="conversation" @open-knowledge-reference="reference" @send="events.push('send-not-connected-to-model')" /></template>
  <template v-else><button class="qa-back" @click="back">返回同一聊天</button><KnowledgeWorkspace category="" :connected="false" :available="true" :requested-citation="requested" @reference-handled="requested=null" @article-change="id=>events.push('article-change '+id)" @login="events.push('login-requested-no-session-created')" /></template>
 </main>
 <details class="qa-log"><summary>测试事件（只在沙箱显示）</summary><pre>{{events.join('\n')}}</pre><pre>{{calls.map(c=>c.command).join('\n')}}</pre></details>
</template>
<style scoped>
.qa-banner{max-width:1180px;margin:12px auto;padding:12px 18px;background:#fff;border:1px solid #cbd5e1;border-radius:10px}.qa-banner p{margin:5px 0;color:#42576a}.qa-banner nav{display:flex;gap:8px;flex-wrap:wrap}.qa-banner button,.qa-back{min-height:36px;padding:6px 12px;background:#fff;color:#214661;border:1px solid #bacddb;border-radius:8px;font:inherit;cursor:pointer}.qa-surface{max-width:1180px;margin:12px auto;min-width:0;padding:0 10px}.qa-log{max-width:1180px;margin:20px auto;padding:10px;color:#415b70}.qa-log pre{white-space:pre-wrap}.qa-back{margin-bottom:12px}
</style>
