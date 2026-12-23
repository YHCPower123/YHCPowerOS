<script setup lang="ts">
const props = defineProps<{
  label: string;
  controls: string;
  width: number;
  min: number;
  max: number;
  fromRight?: boolean;
}>();
const emit = defineEmits<{ resize: [width: number] }>();
let drag: { pointerId: number; x: number; width: number } | null = null;

function resize(width: number) {
  emit("resize", Math.max(props.min, Math.min(props.max, Math.round(width))));
}

function start(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return;
  const handle = event.currentTarget as HTMLElement;
  handle.focus({ preventScroll: true });
  handle.setPointerCapture(event.pointerId);
  drag = { pointerId: event.pointerId, x: event.clientX, width: props.width };
  event.preventDefault();
}

function move(event: PointerEvent) {
  if (drag?.pointerId !== event.pointerId) return;
  const delta = event.clientX - drag.x;
  resize(drag.width + (props.fromRight ? -delta : delta));
}

function end(event: PointerEvent) {
  if (drag?.pointerId === event.pointerId) drag = null;
}

function keydown(event: KeyboardEvent) {
  const step = props.fromRight ? -16 : 16;
  switch (event.key) {
    case "ArrowLeft": resize(props.width - step); break;
    case "ArrowRight": resize(props.width + step); break;
    case "Home": resize(props.min); break;
    case "End": resize(props.max); break;
    default: return;
  }
  event.preventDefault();
}
</script>

<template>
  <div class="workspace-splitter" role="separator" tabindex="0" aria-orientation="vertical"
    :aria-label="label" :aria-controls="controls" :aria-valuenow="width" :aria-valuemin="min" :aria-valuemax="max"
    @pointerdown="start" @pointermove="move" @pointerup="end" @pointercancel="end" @lostpointercapture="end"
    @keydown="keydown" />
</template>

<style scoped>
.workspace-splitter {
  width: 8px;
  z-index: 4;
  cursor: col-resize;
  touch-action: none;
  user-select: none;
}
.workspace-splitter:hover { background: #d9e9f5; }
.workspace-splitter:focus-visible { outline: 2px solid var(--approved-blue); outline-offset: -2px; }
</style>
