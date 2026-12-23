import {describe,it,expect} from 'vitest';
import {captureConfirmation,validConfirmation,sameConfirmation} from './aiConfirmationPresentation';
describe('confirmation presentation snapshot',()=>{
 it('keeps the chosen destination and attachment but leaves the preview to its user turn',()=>{
  const root=document.createElement('div');
  root.innerHTML='<p>新建项目</p><p data-attachment-preview>仅识别账单</p><ul><li>合成.zip</li></ul>';
  const visible=JSON.stringify(captureConfirmation(root,'new-bill'));
  expect(visible).toContain('合成.zip');expect(visible).toContain('新建项目');
  expect(visible).not.toContain('仅识别账单');
 });
 it('records only the chosen values, without screen-reader legends or empty alternative fields',()=>{
  const root=document.createElement('section');root.innerHTML='<header><strong>面积需要核对</strong></header><form><fieldset><legend class="sr-only">面积需要核对</legend><label><input type="radio" checked>保持 1000 m²</label></fieldset><label><span>其他可用面积</span><input value=""></label><div class="radio-row manual-row"><label><input type="radio">自行填写</label><label><span class="sr-only">光伏容量自行填写</span><input value=""><span>kW</span></label></div><label>备注<textarea>保留这条说明</textarea></label></form>';
  const snapshot=captureConfirmation(root,'visible-values');const text=JSON.stringify(snapshot);
  expect(text.split('面积需要核对')).toHaveLength(2);
  expect(text).toContain('保持 1000 m²');expect(text).toContain('保留这条说明');
  expect(text).not.toMatch(/其他可用面积|自行填写|kW|sr-only/);
 });
 it('freezes shown project values and selected inputs without actions or active content',()=>{
  const root=document.createElement('section');root.innerHTML='<h2>当前项目 · 合成A</h2><dl><div><dt>年用电量</dt><dd>150000 kWh</dd></div></dl><label>城市<input value="东莞" /></label><label><input type="radio" checked />两部制</label><label><input type="radio" />单一制</label><button>确认并测算</button><script>bad()</script><a href="https://invalid.example">外链</a>';
  const snapshot=captureConfirmation(root,'card-1');
  expect(validConfirmation(snapshot)).toBe(true);expect(JSON.stringify(snapshot)).toContain('150000 kWh');
  expect(JSON.stringify(snapshot)).toContain('东莞');expect(JSON.stringify(snapshot)).toContain('两部制');
  expect(JSON.stringify(snapshot)).not.toMatch(/bad\(\)|invalid\.example|确认并测算|单一制|href|script/);
  root.querySelector('dd')!.textContent='999';expect(JSON.stringify(snapshot)).toContain('150000 kWh');
 });
 it('rejects unbounded or executable persisted nodes',()=>{
  expect(validConfirmation({id:'x',nodes:[{tag:'script',children:['bad']}]})).toBe(false);
  expect(validConfirmation({id:'x',nodes:[{tag:'p',children:['x'.repeat(100000)]}]})).toBe(false);
  expect(validConfirmation({id:'x',nodes:[{tag:'a',href:'https://x',children:['x']}]})).toBe(false);
 });
 it('matches native JSON key ordering while rejecting any changed displayed value',()=>{
  const a={id:'x',nodes:[{tag:'p',children:['已确认'],className:'value'}]};
  expect(sameConfirmation(a,{nodes:[{children:['已确认'],className:'value',tag:'p'}],id:'x'})).toBe(true);
  expect(sameConfirmation(a,{id:'x',nodes:[{tag:'p',children:['不同'],className:'value'}]})).toBe(false);
 });
 it('omits closed dialogs but retains every meter identity in a batch confirmation',()=>{
  const root=document.createElement('section');root.innerHTML='<h2>资料确认</h2><div data-project-meter-bar><button aria-pressed="true">计量点合计</button><button aria-pressed="false">计量点1</button><button aria-pressed="false">计量点2</button></div><dialog><h2>未打开的明细</h2><p>不应复制</p></dialog>';
  const text=JSON.stringify(captureConfirmation(root,'batch'));
  expect(text).toContain('计量点1');expect(text).toContain('计量点2');expect(text).not.toContain('不应复制');
 });
});
