<script setup lang="ts">
withDefaults(defineProps<{increaseLabel:string;decreaseLabel:string;canDecrease:boolean;disabled?:boolean;compact?:boolean;canIncrease?:boolean}>(),{disabled:false,compact:false,canIncrease:true});
const emit=defineEmits<{step:[direction:'UP'|'DOWN']}>();
</script>
<template>
 <span :class="['quantity-stepper',{compact}]" role="group" aria-label="数量微调">
  <button type="button" :aria-label="increaseLabel" :title="increaseLabel" :disabled="disabled||!canIncrease" @click="emit('step','UP')"><svg aria-hidden="true" viewBox="0 0 16 12"><path d="m3 9 5-5 5 5"/></svg></button>
  <button type="button" :aria-label="decreaseLabel" :title="decreaseLabel" :disabled="disabled||!canDecrease" @click="emit('step','DOWN')"><svg aria-hidden="true" viewBox="0 0 16 12"><path d="m3 3 5 5 5-5"/></svg></button>
 </span>
</template>
<style scoped>
.quantity-stepper{display:inline-flex;flex-direction:column;flex:none;vertical-align:middle;border:1px solid var(--approved-line,#dce6ee);border-radius:.5rem;overflow:hidden}
.quantity-stepper button{display:grid;place-items:center;width:2.75rem;min-height:1.75rem;padding:.2rem;border:0;border-radius:0;background:var(--yhc-surface,#fff);color:inherit;cursor:pointer}
.quantity-stepper button+button{border-top:1px solid var(--approved-line,#dce6ee)}.quantity-stepper button:hover:not(:disabled){background:var(--approved-paper,#eef6fb)}.quantity-stepper button:disabled{opacity:.4;cursor:default}.quantity-stepper button:focus-visible{outline:2px solid var(--approved-blue,#195d94);outline-offset:-2px}.quantity-stepper svg{width:1rem;height:.75rem;fill:none;stroke:currentColor;stroke-width:1.8}
.quantity-stepper.compact{height:2.5rem;box-sizing:border-box;border-radius:.3rem}.quantity-stepper.compact button{width:2rem;min-height:0;height:50%;padding:0}.quantity-stepper.compact svg{width:.8rem;height:.55rem}
</style>
