import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {afterEach,expect,it,vi} from 'vitest';
import {flushPromises} from '@vue/test-utils';
const dir=resolve(process.cwd(),'../../../services/platform-api/src/yhcpower_platform/identity_oem');
const html=readFileSync(resolve(dir,'product_web_workspace.html'),'utf8');
const policy=[readFileSync(resolve(dir,'ai_conversation_access.js'),'utf8'),
 'const intentContract='+readFileSync(resolve(dir,'intent_contract.json'),'utf8')+';',
 readFileSync(resolve(dir,'intent_contract.js'),'utf8')].join('\n').replaceAll('export function ','function ');
function node<T extends HTMLElement>(id:string){return document.getElementById(id) as T;}
const windowListeners:{type:string;listener:EventListenerOrEventListenerObject;options:boolean|AddEventListenerOptions|undefined}[]=[];
function boot(){
 const add=window.addEventListener.bind(window);
 vi.spyOn(window,'addEventListener').mockImplementation((type,listener,options)=>{windowListeners.push({type,listener,options});add(type,listener,options);});
 document.documentElement.innerHTML=html.replace(/<script[\s\S]*?<\/script>/g,'');
 const source=[...html.matchAll(/<script nonce="__NONCE__">([\s\S]*?)<\/script>/g)].map(match=>match[1]).join('\n');
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new Event('close'));};
 vi.stubGlobal('scrollTo',vi.fn());
 vi.stubGlobal('requestAnimationFrame',(fn:FrameRequestCallback)=>{fn(0);return 0;});
 new Function(source.includes('__AI_CONVERSATION_ACCESS__')?source.replace('__AI_CONVERSATION_ACCESS__',policy):policy+'\n'+source)();
}
afterEach(()=>{for(const item of windowListeners.splice(0))window.removeEventListener(item.type,item.listener,item.options);vi.restoreAllMocks();vi.unstubAllGlobals();document.documentElement.innerHTML='';});
it('shows a guest card without opening login or transmitting text or a selected image',async()=>{
 const fetcher=vi.fn(async(_path:unknown)=>new Response('{}',{status:401}));vi.stubGlobal('fetch',fetcher);
 vi.stubGlobal('URL',URL);URL.createObjectURL=vi.fn(()=> 'blob:local-preview');URL.revokeObjectURL=vi.fn();
 boot();await flushPromises();
 node<HTMLTextAreaElement>('question').value='合成问题，不含客户资料';
 const input=node<HTMLInputElement>('visual-chat-image');Object.defineProperty(input,'files',{value:[new File(['synthetic'],'合成.png',{type:'image/png'})]});
 input.dispatchEvent(new Event('change'));
 node('compose').dispatchEvent(new Event('submit',{cancelable:true}));await flushPromises();
 expect(node('ai-access-card').hidden).toBe(false);
 expect(node('ai-access-card').textContent).toContain('登录后继续');
 expect(node<HTMLDialogElement>('login-dialog').open).toBe(false);
 expect(node<HTMLTextAreaElement>('question').value).toContain('合成问题');
 expect(node('visual-chat-preview').hidden).toBe(false);
 expect(fetcher.mock.calls.every(call=>!String(call[0]).includes('/ai/'))).toBe(true);
});

it('logs in from the card without continuing the pending question or clearing its draft',async()=>{
 let signedIn=false;
 const fetcher=vi.fn(async(path:unknown)=>String(path).endsWith('/session')
  ?new Response(JSON.stringify(signedIn?{userId:'synthetic-user',displayName:'合成用户',expiresAt:'invalid'}:{}),{status:signedIn?200:401})
  :new Response('{}',{status:404}));
 vi.stubGlobal('fetch',fetcher);boot();await flushPromises();
 node<HTMLTextAreaElement>('question').value='第一行合成草稿\n第二行';
 node('compose').dispatchEvent(new Event('submit',{cancelable:true}));await flushPromises();
 node('ai-access-action').click();expect(node<HTMLDialogElement>('login-dialog').open).toBe(true);
 signedIn=true;
 window.dispatchEvent(new MessageEvent('message',{origin:location.origin,source:node<HTMLIFrameElement>('login-frame').contentWindow!,data:{type:'yhcpower-signed-in'}}));
 await flushPromises();
 expect(node<HTMLDialogElement>('login-dialog').open).toBe(false);
 expect(node<HTMLTextAreaElement>('question').value).toBe('第一行合成草稿\n第二行');
 expect(fetcher.mock.calls.some(call=>String(call[0]).includes('/ai/'))).toBe(false);
 expect(node('ai-access-card').hidden).toBe(true);
});
it.each([
 [402,'SOURCE_POINTS_INSUFFICIENT',true],[402,'UNKNOWN',false],[503,'BILLING_UNAVAILABLE',false],[500,'NETWORK_FAILED',false],
])('uses the server reason instead of HTTP status for recharge (%s/%s)',async(status,detail,card)=>{
 const fetcher=vi.fn(async(path:unknown)=>String(path).endsWith('/session')
  ?new Response(JSON.stringify({userId:'synthetic-user',displayName:'合成用户',expiresAt:'invalid'}))
  :String(path)==='/api/v2/ai/chat'?new Response(JSON.stringify({detail}),{status}):new Response('{}',{status:404}));
 vi.stubGlobal('fetch',fetcher);boot();await flushPromises();
 node<HTMLTextAreaElement>('question').value='合成验收问题';node('compose').dispatchEvent(new Event('submit',{cancelable:true}));await flushPromises();
 expect(node('ai-access-card').hidden).toBe(!card);
 expect(node<HTMLTextAreaElement>('question').value).toBe('合成验收问题');
 expect(fetcher.mock.calls.filter(call=>String(call[0])==='/api/v2/ai/chat')).toHaveLength(1);
 if(card){
  expect(node('ai-access-card').textContent).toContain('前往充值');node('ai-access-action').click();await flushPromises();
  expect(node('account-panel').hidden).toBe(false);
  expect(fetcher.mock.calls.some(call=>String(call[0]).includes('/orders'))).toBe(false);
 }
});
it('shows a successful low-balance reply without prompting for recharge',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(path:unknown)=>String(path).endsWith('/session')
  ?new Response(JSON.stringify({userId:'synthetic-user',displayName:'合成用户',expiresAt:'invalid'}))
  :String(path)==='/api/v2/ai/chat'?new Response(JSON.stringify({kind:'ANSWER',text:'合成正常回答',sourcePointsLow:true})):new Response('{}',{status:404})));
 boot();await flushPromises();node<HTMLTextAreaElement>('question').value='合成普通问题';node('compose').dispatchEvent(new Event('submit',{cancelable:true}));await flushPromises();
 expect(node('messages').textContent).toContain('合成正常回答');expect(node('ai-access-card').hidden).toBe(true);expect(node('messages').textContent).not.toContain('1,000');
});

it('ignores a previous account delayed balance failure after an expiry and another login',async()=>{
 let account={userId:'synthetic-A',displayName:'合成A',expiresAt:'invalid'},expired=false;
 let finish!:(value:Response)=>void;
 const fetcher=vi.fn(async(path:unknown)=>{
  if(String(path).endsWith('/session'))return new Response(JSON.stringify(account),{status:expired?401:200});
  if(String(path)==='/api/v2/ai/chat')return new Promise<Response>(resolve=>{finish=resolve;});
  return new Response('{}',{status:404});
 });
 vi.stubGlobal('fetch',fetcher);boot();await flushPromises();
 node<HTMLTextAreaElement>('question').value='只属于合成A的草稿';node('compose').dispatchEvent(new Event('submit',{cancelable:true}));await flushPromises();
 expired=true;node('left-menu').click();await flushPromises();
 // The normal session recheck expires A; subsequent login is completed through the normal frame event.
 node('left-menu').click();await flushPromises();
 const login=node<HTMLDialogElement>('login-dialog');
 if(!login.open)node('left-menu').click();
 expired=false;account={userId:'synthetic-B',displayName:'合成B',expiresAt:'invalid'};
 window.dispatchEvent(new MessageEvent('message',{origin:location.origin,source:node<HTMLIFrameElement>('login-frame').contentWindow!,data:{type:'yhcpower-signed-in'}}));await flushPromises();
 expect(node('account').textContent).toBe('合成B');
 finish(new Response(JSON.stringify({detail:'SOURCE_POINTS_INSUFFICIENT'}),{status:402}));await flushPromises();
 expect(node<HTMLTextAreaElement>('question').value).not.toContain('合成A');
 expect(node('ai-access-card').hidden).toBe(true);
});

it('scopes product chat, DOM, and pending replies across A, B and daily sessions',async()=>{
 const requests:Record<string,unknown>[]=[];
 let late!:(value:Response)=>void;
 const respond=(data:unknown)=>new Response(JSON.stringify(data));
 vi.stubGlobal('fetch',vi.fn(async(path:string,init?:RequestInit)=>{
  if(path.endsWith('/session'))return respond({userId:'test',displayName:'合成',expiresAt:'invalid'});
  if(path.endsWith('/projects/cloud'))return respond({used:2,limit:3,uploadedProjectIds:['A','B']});
  if(path.includes('/projects/cloud/'))return respond({projectId:path.at(-1),name:path.at(-1),attachments:[]});
  if(path==='/api/v2/ai/chat'){
   const data=JSON.parse(String(init?.body));requests.push(data);
   if(data.message==='late-A')return new Promise<Response>(resolve=>{late=resolve;});
   return respond({kind:'ANSWER',text:'reply-'+data.message});
  }
  return new Response('{}',{status:404});
 }));
 boot();await flushPromises();
 const ask=async(q:string)=>{node<HTMLTextAreaElement>('question').value=q;node('compose').dispatchEvent(new Event('submit',{cancelable:true}));await flushPromises();};
 node('right-menu').click();await flushPromises();
 const choose=(index:number)=>node('cloud-projects').querySelectorAll('button')[index]!.click();
 choose(0);await ask('project-A');await ask('late-A');
 choose(1);await flushPromises();
 expect(node('messages').textContent).not.toContain('project-A');
 await ask('project-B');
 late(respond({kind:'ANSWER',text:'from-A'}));await flushPromises();
 expect(node('messages').textContent).not.toContain('from-A');
 node('project-workbench').click();await ask('daily');
 expect(requests.map(q=>q.message)).toEqual(['project-A','late-A','project-B','daily']);
 for(const i of [2,3])expect(requests[i]?.recent??[]).toEqual([]);
 await ask('只查知识库，生成场地设计和电价');
 expect(requests.at(-1)?.message).toContain('只查知识库');
 const count=requests.length;
 await ask('请替我建个项目');await ask('只导出基础数据');
 expect(requests.length).toBe(count);
 expect(node('messages').textContent).toContain('桌面');
});

it('releases the sending lock after expiry and restores only the same owner and scope on retry',async()=>{
 const respond=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status});
 const account={userId:'synthetic-user',displayName:'合成',expiresAt:'invalid'};
 let sends=0;
 vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
  if(path.endsWith('/session'))return respond(account);
  if(path.endsWith('/ai/chat')){sends++;return respond({},401);}
  if(path.endsWith('/projects/cloud'))return respond({used:2,limit:3,uploadedProjectIds:['A','B']});
  if(path.includes('/projects/cloud/'))return respond({projectId:path.at(-1),name:path.at(-1),attachments:[]});
  return respond({},404);
 }));
 boot();await flushPromises();
 const question=node<HTMLTextAreaElement>('question');
 const login=async()=>{
  node('ai-access-action').click();
  window.dispatchEvent(new MessageEvent('message',{origin:location.origin,source:node<HTMLIFrameElement>('login-frame').contentWindow!,data:{type:'yhcpower-signed-in'}}));
  await flushPromises();
 };
 const ask=async(q:string)=>{question.value=q;node('compose').dispatchEvent(new Event('submit',{cancelable:true}));await flushPromises();};
 await ask('日常保留');
 expect(node<HTMLButtonElement>('send').disabled).toBe(false);
 await login();expect(question.value).toBe('日常保留');expect(sends).toBe(1);
 const open=async(index:number)=>{
  node('right-menu').click();await flushPromises();
  node('cloud-projects').querySelectorAll('button')[index]!.click();await flushPromises();
 };
 await open(0);await ask('原项目的草稿');
 expect(question.value).toBe('');
 await login();expect(question.value).toBe('');
 await open(1);expect(question.value).toBe('');
 await open(0);expect(question.value).toBe('原项目的草稿');
 expect(sends).toBe(2);
});
