<script setup lang="ts">
defineProps<{connected:boolean;clientName:string;authorized:boolean;canAllow:boolean;projectName:string;meterLabel:string;notice:string}>();
const emit=defineEmits<{allow:[];revoke:[]}>();
</script>
<template>
 <section class="local-mcp-consent" aria-label="本机 MCP 连接授权" data-local-mcp-status>
  <div><strong>本机 MCP</strong><span>{{connected ? (clientName || '本机客户端') : '等待客户端连接'}}</span></div>
  <p v-if="authorized">已允许读取「{{projectName}}」· {{meterLabel}} 的当前状态与已保存结果。每次测算仍须在桌面确认。</p>
  <p v-else>尚未共享项目。请登录并打开光储项目的 AI 对话、选定一个计量点，再允许本次连接。</p>
  <p v-if="notice" role="status">{{notice}}</p>
  <button v-if="authorized" type="button" data-local-mcp-revoke @click="emit('revoke')">撤销连接授权</button>
  <button v-else type="button" data-local-mcp-allow :disabled="!canAllow" @click="emit('allow')">允许本次连接读取当前项目</button>
 </section>
</template>
<style scoped>
.local-mcp-consent{margin:12px 24px;padding:12px 16px;border:1px solid #bfdbfe;border-radius:10px;background:#eff6ff;color:#1e3a5f;font-size:13px}
.local-mcp-consent>div{display:flex;gap:12px;align-items:baseline}.local-mcp-consent p{margin:7px 0;line-height:1.55}.local-mcp-consent button{padding:6px 12px;border:1px solid #93b4dc;border-radius:6px;background:white;color:#174b83;cursor:pointer}.local-mcp-consent button:disabled{opacity:.5;cursor:default}
</style>
