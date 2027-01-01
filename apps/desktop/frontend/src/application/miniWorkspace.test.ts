import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {afterEach,expect,it,vi} from 'vitest';
import {flushPromises} from '@vue/test-utils';

// The page that the mini program embeds. It is served as one file, so it runs here as the phone gets it.
const dir=resolve(process.cwd(),'../../../services/platform-api/src/yhcpower_platform/identity_oem');
const html=readFileSync(resolve(dir,'product_web_workspace.html'),'utf8');
const node=(id:string)=>document.getElementById(id)!;
const account={userId:'synthetic-user',displayName:'合成用户',expiresAt:'invalid'};
const articles={categories:[{id:'pv',label:'光伏'}],cards:[
 {id:'a',title:'光伏发电量怎么算',summary:'',categoryId:'pv',layers:[{id:'A',text:'正文'}]},
 {id:'b',title:'使用工作台 AI',summary:'',categoryId:'pv',layers:[{id:'A',text:'正文'}]}]};
const listeners:[string,EventListenerOrEventListenerObject,(boolean|AddEventListenerOptions)?][]=[];
let signedIn=false;
let payment:object|undefined;
let library:(()=>object)|undefined;
let prices=false;
let pricedMonth='';
let namesArea=true;
let knowledge:((url:string,tag?:string)=>Response)|undefined;
const month=new Date(Date.now()+8*3600000).toISOString().slice(0,7);
const tariffs=['两部制','单一制'].flatMap((billingMode,mode)=>['不满1千伏','1-10千伏'].map((voltageLevel,level)=>({status:'RESOLVED',dimensions:{userType:'常规代理购电',billingMode,voltageLevel},
 record:{data:{billingPeriod:month,rates:[{tierCode:'PEAK',energyPrice:`1.${mode}${level}004`},{tierCode:'VALLEY',energyPrice:'0.2795'}]}}})));

async function open(query:string){
 const add=window.addEventListener.bind(window);
 vi.spyOn(window,'addEventListener').mockImplementation((type:string,listener:EventListenerOrEventListenerObject,options?:boolean|AddEventListenerOptions)=>{listeners.push([type,listener,options]);add(type,listener,options);});
 history.replaceState(null,'','/workspace?entry=mini'+query);
 document.documentElement.innerHTML=html.replace(/<script[\s\S]*?<\/script>/g,'');
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new Event('close'));};
 vi.stubGlobal('scrollTo',vi.fn());
 const fetcher=vi.fn(async(path:unknown,options?:RequestInit)=>{
  const url=String(path),reply=(data:unknown)=>new Response(JSON.stringify(data));
  if(url.endsWith('/session'))return signedIn?reply(account):new Response('{}',{status:401});
  if(knowledge&&url.includes('/knowledge/'))return knowledge(url,(options?.headers as Record<string,string>|undefined)?.['If-None-Match']);
  if(url.includes('/knowledge/'))return reply(library?library():articles);
  if(prices&&url.includes('/geo-grid/options'))return reply({regions:[{level:'PROVINCE',displayName:'合成省',regionObjectId:'p'},{level:'CITY',displayName:'合成市',regionObjectId:'c',parentRegionObjectId:'p'}],priceAreas:[]});
  // The site names the price area of a month only once that month has prices.
  if(!namesArea&&url.includes('/geo-grid/resolve')&&url.includes('catalogType=proxy-tariffs')&&JSON.parse(String(options?.body)).businessMonth!==pricedMonth)return reply({status:'NO_EFFECTIVE_RELEASE',priceAreaObjectId:null});
  if(prices&&url.includes('/geo-grid/resolve'))return reply({status:'RESOLVED',priceAreaObjectId:'area'});
  if(prices&&url.includes('/tou-plans/'))return reply({status:'RESOLVED',record:{data:{periods:[['VALLEY',0,480],['PEAK',480,1440]].map(([tierCode,startMinute,endMinute])=>({month:Number(month.slice(5)),dayTypeCode:'ALL_DAYS',tierCode,startMinute,endMinute}))}}});
  if(pricedMonth&&url.includes('/proxy-tariffs/')){
   const asked=url.includes('latestValidMonth=true')?pricedMonth:new URL(url,'http://x').searchParams.get('businessMonth');
   return reply({simulationMonth:asked,items:asked===pricedMonth?tariffs.map(item=>({...item,record:{data:{...item.record.data,billingPeriod:pricedMonth}}})):[]});
  }
  if(prices&&url.includes('/proxy-tariffs/'))return reply({items:tariffs});
  if(url.includes('/geo-grid/options'))return reply({regions:[]});
  if(url.includes('/catalog/products'))return reply({items:[],total:0});
  if(payment&&url.endsWith('/account/payment'))return reply(payment);
  if(url.endsWith('/projects/cloud'))return reply({used:1,limit:10,uploadedProjectIds:['p1']});
  if(url.endsWith('/p1'))return reply({projectId:'p1',name:'合成项目',attachments:[{name:'方案.pdf',sha256:'f'.repeat(64)}]});
  return new Response('{}',{status:404});
 });
 vi.stubGlobal('fetch',fetcher);
 const source=[...html.matchAll(/<script nonce="__NONCE__">([\s\S]*?)<\/script>/g)].map(match=>match[1]).join('\n')
  .replace(/__MINI_\w+_ENABLED__/g,'true').replace('document.currentScript.nonce',"''").replace('document.head.append(sdk);','');
 new Function(source)();
 await flushPromises();await flushPromises();
 return fetcher;
}
afterEach(()=>{for(const item of listeners.splice(0))window.removeEventListener(...item);signedIn=false;payment=undefined;library=undefined;knowledge=undefined;prices=false;pricedMonth='';namesArea=true;vi.useRealTimers();localStorage.clear();vi.restoreAllMocks();vi.unstubAllGlobals();sessionStorage.clear();document.documentElement.innerHTML='';});

it('opens articles for a guest and leaves out the ones about the assistant',async()=>{
 const fetcher=await open('');
 expect(node('knowledge-panel').hidden).toBe(false);
 expect(node('knowledge-items').textContent).toContain('光伏发电量怎么算');
 expect(document.body.textContent).not.toContain('AI');
 expect((node('login-dialog') as HTMLDialogElement).open).toBe(false);
 expect(fetcher.mock.calls.some(call=>/\/ai\/|voice/.test(String(call[0])))).toBe(false);
});
it('asks a guest to sign in before prices, then opens them',async()=>{
 await open('&view=tariff');
 const dialog=node('login-dialog') as HTMLDialogElement;
 expect(dialog.open).toBe(true);expect(node('tariff-panel').hidden).toBe(true);
 signedIn=true;window.dispatchEvent(new Event('focus'));await flushPromises();
 expect(dialog.open).toBe(false);expect(node('tariff-panel').hidden).toBe(false);
});
it.each([['tariff','tariff-panel'],['products','product-panel'],['account','account-panel'],['projects','projects-panel']])('opens %s directly when signed in',async(view,panel)=>{
 signedIn=true;await open('&view='+view);
 expect(node(panel).hidden).toBe(false);
});
it('shows the files of a cloud project and nothing to upload',async()=>{
 signedIn=true;await open('&view=projects');
 node('cloud-projects').querySelector('button')!.click();
 expect(node('project-board').hidden).toBe(false);
 expect(node('board-title').textContent).toBe('合成项目');
 expect(node('cloud-files').textContent).toContain('方案.pdf');
 expect(document.querySelector('input[type=file]')).toBeNull();
});
it('returns to articles after signing out',async()=>{
 signedIn=true;await open('&view=products');
 signedIn=false;node('logout').click();await flushPromises();await flushPromises();
 expect(node('knowledge-panel').hidden).toBe(false);
 expect(node('knowledge-items').textContent).toContain('光伏发电量怎么算');
});
it('hands a purchase to the payment page of the mini program and shows no QR code',async()=>{
 signedIn=true;
 payment={miniPayment:true,balance:0,grants:[],orders:[],offers:[{sku:'POINTS-SMALL',kind:'POINTS',amountFen:200,points:300}],funds:{prepaidFen:0,rechargeEnabled:true}};
 const fetcher=await open('&view=account');
 const navigateTo=vi.fn();
 vi.stubGlobal('wx',{miniProgram:{navigateTo}});
 for(const [kind,sku] of [['points','POINTS-SMALL'],['funds','CASH-5000']]){
  document.querySelector<HTMLButtonElement>(`[data-account-payment=${kind}]`)!.click();
  node('account-payment-form').dispatchEvent(new Event('submit',{cancelable:true}));
  expect(navigateTo.mock.lastCall![0].url).toBe('/pages/pay/index?sku='+sku);
 }
 expect(document.body.innerHTML).not.toContain('二维码');
 const reads=()=>fetcher.mock.calls.filter(call=>String(call[0]).endsWith('/account/payment')).length;
 const before=reads();
 window.dispatchEvent(new Event('focus'));await flushPromises();
 expect(reads()).toBe(before+1);
 expect(fetcher.mock.calls.some(call=>String(call[0]).includes('/orders'))).toBe(false);
});
it('offers no payment while it is not set up',async()=>{
 signedIn=true;payment={miniPayment:false,channels:{WECHAT:true},balance:0,grants:[],orders:[],offers:[{sku:'POINTS-SMALL',kind:'POINTS',amountFen:200,points:300}],funds:{prepaidFen:0,rechargeEnabled:true}};
 await open('&view=account');
 expect([...document.querySelectorAll<HTMLButtonElement>('[data-account-payment]')].every(button=>button.disabled)).toBe(true);
 expect(node('account-payment-summary-status').textContent).toBe('小程序内付款暂未开通。');
});
it('shows prices as soon as a place is chosen and remembers the place and the kind of use',async()=>{
 signedIn=true;prices=true;
 await open('&view=tariff');
 const province=node('province') as HTMLSelectElement;
 province.value='p';province.dispatchEvent(new Event('change'));
 for(let turn=0;turn<4;turn++)await flushPromises();
 expect(node('result').hidden).toBe(false);
 expect(node('tiers').textContent).toContain('1.0100');
 expect(node('tiers').textContent).toContain('08:00–24:00');
 expect(node('now').hidden).toBe(false);
 [...node('classes').querySelectorAll('button')].find(button=>button.textContent==='单一制')!.click();
 expect(node('tiers').textContent).toContain('1.1100');
 vi.restoreAllMocks();
 await open('&view=tariff');
 for(let turn=0;turn<4;turn++)await flushPromises();
 expect(node('tiers').textContent).toContain('1.1100');
});
it.each([[1,true],[1,false],[3,false]])('opens on the latest month with prices (%i before, price area known: %s) while those of this month are not out, and says so when this month is chosen',async(before,known)=>{
 const [year,number]=month.split('-').map(Number);namesArea=known;
 signedIn=true;prices=true;pricedMonth=new Date(Date.UTC(year!,number!-1-before,1)).toISOString().slice(0,7);
 await open('&view=tariff');
 const settle=async()=>{for(let turn=0;turn<12;turn++)await flushPromises();};
 const shown=()=>(node('month') as HTMLInputElement).value;
 const province=node('province') as HTMLSelectElement;
 province.value='p';province.dispatchEvent(new Event('change'));await settle();
 expect(shown()).toBe(pricedMonth);
 expect(node('tiers').textContent).toContain('1.0100');
 expect(node('status').textContent).toBe('');
 for(let step=0;step<before;step++){node('month-after').click();await settle();}
 expect(shown()).toBe(month);
 expect(node('status').textContent).toContain('的代理购电价还没有公布。');
 node('tariff-again').click();await settle();
 expect(shown()).toBe(pricedMonth);
 expect(node('tiers').textContent).toContain('1.0100');
});
it('lists what opens after signing in, and opens it once signed in',async()=>{
 const card={id:'l',title:'登录文章',summary:'',categoryId:'pv',visibility:'LOGIN'};
 library=()=>({categories:articles.categories,cards:[signedIn?{...card,canRead:true,layers:[{id:'A',text:'登录正文'}]}:{...card,canRead:false,layers:[]},
  {...card,id:'m',title:'会员文章',visibility:'MEMBER',canRead:false,layers:[]}]});
 await open('');
 expect(node('knowledge-items').textContent).toContain('登录后阅读');
 expect(node('knowledge-items').textContent).not.toContain('会员文章');
 node('knowledge-items').querySelector('button')!.click();await flushPromises();
 expect((node('login-dialog') as HTMLDialogElement).open).toBe(true);
 signedIn=true;window.dispatchEvent(new Event('focus'));
 for(let turn=0;turn<4;turn++)await flushPromises();
 expect(node('knowledge-detail').textContent).toContain('登录正文');
});
it('filters articles without asking the server again',async()=>{
 library=()=>({categories:articles.categories,cards:Array.from({length:25},(_,index)=>({id:'n'+index,title:'文章'+index,summary:'',categoryId:'pv',layers:[{id:'A',text:'正文'}]}))});
 const fetcher=await open('');
 const shown=()=>node('knowledge-items').querySelectorAll('button').length,calls=fetcher.mock.calls.length;
 expect(shown()).toBe(20);node('knowledge-more').click();expect(shown()).toBe(25);
 const search=node('knowledge-query') as HTMLInputElement;
 search.value='文章24';search.dispatchEvent(new Event('input'));
 expect(shown()).toBe(1);expect(fetcher.mock.calls.length).toBe(calls);
});
it('keeps a member article open while the permission is renewed and removes it when it is not',async()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date','performance']});
 const settle=async()=>{for(let turn=0;turn<30;turn++)await Promise.resolve();};
 signedIn=true;let allowed=true;
 library=()=>{if(!allowed)throw new Error('offline');return {validUntilEpochSeconds:Math.floor(Date.now()/1000)+60,categories:articles.categories,
  cards:[{id:'m',title:'会员文章',summary:'',categoryId:'pv',visibility:'MEMBER',canRead:true,layers:[{id:'A',text:'会员正文'}]}]};};
 const opened=open('');await vi.advanceTimersByTimeAsync(5);await opened;await settle();
 node('knowledge-items').querySelector('button')!.click();
 expect(node('knowledge-detail').textContent).toContain('会员正文');
 await vi.advanceTimersByTimeAsync(130000);
 expect(node('knowledge-detail').textContent).toContain('会员正文');
 allowed=false;await vi.advanceTimersByTimeAsync(70000);
 expect(document.body.textContent).not.toContain('会员正文');
});
it('reads an article when it is opened and searches the texts on the server',async()=>{
 signedIn=true;let version=1;
 const text=()=>`逆变器正文第${version}版`;
 const outline=()=>({categories:articles.categories,cards:['x','y'].map(id=>({id,version,title:'文章'+id,summary:'',categoryId:'pv',visibility:'LOGIN',canRead:true,layers:[],contents:'OUTLINE'}))});
 const reply=(data:unknown,headers={})=>new Response(JSON.stringify(data),{headers});
 knowledge=(url,tag)=>{
  if(url.includes('/articles/'))return reply({card:{...outline().cards.find(card=>url.endsWith(card.id))!,contents:undefined,layers:[{id:'A',text:text()}]}});
  if(url.includes('/matches'))return reply({articles:['y']});
  return tag===`"${version}"`?new Response(null,{status:304,headers:{ETag:tag}}):reply(outline(),{ETag:`"${version}"`});
 };
 const fetcher=await open('');
 const asked=(part:string)=>fetcher.mock.calls.filter(call=>String(call[0]).includes(part)).length;
 const settle=async()=>{for(let turn=0;turn<4;turn++)await flushPromises();};
 expect(asked('/knowledge/articles/')).toBe(0);
 node('knowledge-items').querySelector('button')!.click();
 expect(node('knowledge-detail').textContent).toContain('正在读取');
 await settle();
 expect(node('knowledge-detail').textContent).toContain('逆变器正文第1版');
 node('knowledge-detail').querySelector('button')!.click();
 node('knowledge-items').querySelector('button')!.click();
 expect(node('knowledge-detail').textContent).toContain('逆变器正文第1版');
 expect(asked('/knowledge/articles/')).toBe(1);
 node('knowledge-detail').querySelector('button')!.click();
 const search=node('knowledge-query') as HTMLInputElement;
 search.value='逆变器';search.dispatchEvent(new Event('input'));
 await new Promise(resolve=>setTimeout(resolve,300));await settle();
 expect([...node('knowledge-items').querySelectorAll('button')].map(button=>button.getAttribute('aria-label'))).toEqual(['文章x','文章y']);
 search.value='没有这个';search.dispatchEvent(new Event('input'));
 expect(node('knowledge-items').textContent).toContain('没有找到');
 // An article that was changed after the list was read brings the new list along.
 version=2;search.value='';search.dispatchEvent(new Event('input'));
 node('knowledge-items').querySelectorAll('button')[1]!.click();await settle();
 expect(node('knowledge-detail').textContent).toContain('逆变器正文第2版');
});
