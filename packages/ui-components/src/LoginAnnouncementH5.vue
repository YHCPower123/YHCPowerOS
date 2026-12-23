<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ title: string; body: string }>();
const tags = new Set(['div', 'p', 'h1', 'h2', 'h3', 'h4', 'br', 'strong', 'b', 'em', 'i',
  'ul', 'ol', 'li', 'blockquote', 'hr', 'img', 'a']);

function httpsUrl(value: string | null): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* A relative or malformed URL is not a resource. */ }
}

function appendSafe(parent: HTMLElement, node: Node) {
  if (node.nodeType === Node.TEXT_NODE) {
    parent.append(node.textContent ?? '');
    return;
  }
  if (!(node instanceof HTMLElement) || !tags.has(node.localName)) return;
  const element = parent.ownerDocument.createElement(node.localName);
  if (element instanceof HTMLImageElement) {
    const source = httpsUrl(node.getAttribute('src'));
    if (!source) return;
    element.src = source;
    element.alt = node.getAttribute('alt') ?? '';
    element.referrerPolicy = 'no-referrer';
  }
  if (element instanceof HTMLAnchorElement) {
    const target = httpsUrl(node.getAttribute('href'));
    if (target) {
      element.href = target;
      element.target = '_blank';
      element.rel = 'noopener noreferrer';
    }
  }
  for (const child of Array.from(node.childNodes)) appendSafe(element, child);
  parent.append(element);
}

const page = computed(() => {
  const source = document.createElement('template');
  const inert = source.content.ownerDocument;
  const heading = inert.createElement('h1');
  heading.textContent = props.title;
  const article = inert.createElement('article');
  if (/<\/?[a-z][^>]*>/i.test(props.body)) {
    source.innerHTML = props.body;
    for (const node of Array.from(source.content.childNodes)) appendSafe(article, node);
  } else {
    article.className = 'plain';
    article.textContent = props.body;
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
*{box-sizing:border-box}body{margin:0;background:#fff;color:#213b4d;font:15px/1.7 system-ui,"Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
header{padding:clamp(1.1rem,5vw,2rem);border-top:4px solid #197392;background:#eaf5f9;color:#123b54}
header h1{margin:0;font-size:clamp(1.25rem,5vw,1.8rem);line-height:1.35}
article{padding:1rem clamp(1.1rem,5vw,2rem) 1.3rem}article.plain{white-space:pre-wrap}article>:first-child{margin-top:0}
article h1,article h2,article h3,article h4{color:#123b54;line-height:1.35}
img{display:block;max-width:100%;height:auto;border-radius:.4rem}a[href]{color:#075f8e}blockquote{margin-inline:0;padding-inline-start:1rem;border-inline-start:3px solid #bddcea}
</style></head><body><header>${heading.outerHTML}</header>${article.outerHTML}</body></html>`;
});
</script>

<template>
  <iframe class="login-announcement-h5" title="登录公告 H5" :srcdoc="page" referrerpolicy="no-referrer"
    sandbox="allow-popups allow-popups-to-escape-sandbox" />
</template>

<style scoped>
.login-announcement-h5 { display:block; width:100%; height:min(52vh, 26rem); border:0; background:white; }
</style>
