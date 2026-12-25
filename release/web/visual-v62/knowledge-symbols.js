import {symbolCatalog,nationalStandardSources} from './electrical-symbols.js';
const host=document.getElementById('symbol-entries');
const text=(tag,value)=>{const n=document.createElement(tag);n.textContent=value;return n};
for(const symbol of symbolCatalog){
 const card=document.createElement('article');card.id='symbol-'+symbol.id;
 card.style.cssText='padding:18px 0;border-bottom:1px solid #c5d5df;scroll-margin-top:20px';
 card.append(text('h3',symbol.name),text('p',symbol.meaning||''),text('p','适用边界：'+(symbol.scope||'通用教学示意，不代表真实设备电路。')),text('p','标准依据：'+(symbol.standard||'具体条目待核验')),text('p','核验状态：'+(symbol.status||'待核验')));
 if(symbol.sourceUrl){const a=document.createElement('a');a.href=symbol.sourceUrl;a.textContent=symbol.sourceTitle||symbol.sourceUrl;a.target='_blank';a.rel='noopener';card.append(a)}
 host.append(card);
}
const scroll=()=>{const target=document.getElementById(decodeURIComponent(location.hash.slice(1)));target?.scrollIntoView()};
scroll();window.addEventListener('hashchange',scroll);

const refs=document.createElement('section');refs.append(text('h3','国家标准体系参考'),text('p','以下为官方标准版本记录；本样机未逐项核验具体图形及编号，不声明符合全部条款。'));for(const source of nationalStandardSources){const p=document.createElement('p'),a=document.createElement('a');a.href=source.url;a.textContent=source.title;a.target='_blank';a.rel='noopener';p.append(a);refs.append(p)}host.append(refs);
