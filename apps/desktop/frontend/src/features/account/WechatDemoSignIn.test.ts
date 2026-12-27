import {shownDesktopBrand} from '../../application/desktopBrand'
import {mount, flushPromises} from '@vue/test-utils'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import Login from './WechatDemoSignIn.vue'
const call=vi.hoisted(()=>vi.fn())
vi.mock('./localWechatDemo',()=>({demoWechat:call}))
const poll=vi.fn()
const trigger=async()=>{await vi.advanceTimersByTimeAsync(1010);await flushPromises()}
const counts=(name:string)=>call.mock.calls.filter(a=>a[0]===name).length
beforeEach(()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
 Object.assign(HTMLDialogElement.prototype,{showModal(){},close(){}})
 poll.mockReset()
 call.mockReset().mockImplementation(async(action:string)=>action==='remembered'?null:action==='start'?
  {challengeId:'a'.repeat(32),mode:'official-account',qrImage:'data:image/png;base64,AAAA'}:action==='poll'?poll():{})
})
afterEach(()=>{vi.useRealTimers()})
it('does not retry an already consumed QR or show a false network alert',async()=>{
 poll.mockRejectedValue('ACCOUNT_STALE_OPERATION')
 const w=mount(Login)
 try{
  await flushPromises();await trigger();await trigger()
  expect(w.text()).toContain('刷新二维码')
  expect(w.text()).not.toContain('正在重试')
  expect(w.find('.code img').exists()).toBe(false)
  expect(counts('poll')).toBe(1)
  expect(w.emitted('signedIn')).toBeUndefined()
 }finally{w.unmount()}
})
it.each([['ACCOUNT_LOGIN_CLOCK','时间'],['ACCOUNT_LOGIN_TIME_UNVERIFIED','有效期'],['ACCOUNT_LOGIN_STORAGE','保存'],['ACCOUNT_LOGIN_NETWORK','连接'],['ACCOUNT_LOGIN_DATABASE','本地数据']])('resumes the confirmed login directly after %s',async(code,copy)=>{
 poll.mockRejectedValueOnce(code).mockResolvedValueOnce({state:'confirmed',account:{connected:true}})
 const w=mount(Login)
 try{
  await flushPromises();await trigger();await trigger()
  expect(w.text()).toContain(copy)
  if(code==='ACCOUNT_LOGIN_CLOCK')expect(w.text()).toContain('电脑与服务器的时间不一致')
  else expect(w.text()).not.toContain('同步日期和时间')
  expect(w.find('.code img').exists()).toBe(false)
  expect(counts('poll')).toBe(1)
  const proceed=w.findAll('button').find(b=>b.text()==='继续登录')!
  await Promise.all([proceed.trigger('click'),proceed.trigger('click')]);await flushPromises()
  expect(counts('start')).toBe(1);expect(counts('poll')).toBe(2)
  expect(w.emitted('signedIn')).toHaveLength(1)
 }finally{w.unmount()}
})
it.each([['ACCOUNT_LOGIN_LIFETIME','登录时长'],['ACCOUNT_SESSION_REQUIRED','已失效'],['ACCOUNT_RESPONSE_INVALID','校验失败']])('does not send the user to Windows for %s',async(code,copy)=>{
 poll.mockRejectedValue(code)
 const w=mount(Login)
 try{
  await flushPromises();await trigger();await trigger()
  expect(w.text()).toContain(copy)
  expect(w.text()).not.toMatch(/Windows|继续登录|正在重试/)
  expect(counts('poll')).toBe(1)
  expect(w.emitted('signedIn')).toBeUndefined()
 }finally{w.unmount()}
})
it.each([false,true])('keeps the selected session duration and signs in once (remember=%s)',async(remember)=>{
 poll.mockResolvedValueOnce({state:'confirmed',account:{connected:true}})
 const w=mount(Login)
 try{
  await flushPromises()
  await w.get('input[type=checkbox]').setValue(remember)
  await trigger();await trigger()
  expect(call).toHaveBeenCalledWith('poll',expect.objectContaining({remember}))
  expect(counts('poll')).toBe(1)
  expect(w.emitted('signedIn')).toEqual([[{connected:true}]])
 }finally{w.unmount()}
})
it('recovers transient polling trouble before scan',async()=>{
 poll.mockRejectedValueOnce('ACCOUNT_NETWORK_FAILED').mockResolvedValueOnce({state:'scanned'})
 const w=mount(Login)
 try{
  await flushPromises();await trigger();expect(w.text()).toContain('正在重试')
  await trigger();expect(w.text()).toContain('已扫码');expect(counts('start')).toBe(1)
 }finally{w.unmount()}
})
it('blocks further polling after confirmed identity mismatch and never prints raw errors',async()=>{
 poll.mockRejectedValue('ACCOUNT_RESPONSE_INVALID secret-record')
 const w=mount(Login)
 try{
  await flushPromises();await trigger();await trigger()
  expect(w.text()).not.toMatch(/secret-record|继续登录|正在重试/)
  expect(w.find('.code img').exists()).toBe(false);expect(counts('poll')).toBe(1)
 }finally{w.unmount()}
})
it('closing a confirmed attempt cancels it and never replays the QR',async()=>{
 poll.mockRejectedValue('ACCOUNT_LOGIN_STORAGE')
 const w=mount(Login)
 try{
  await flushPromises();await trigger()
  await w.findAll('button').find(b=>b.attributes('aria-label')==='关闭')!.trigger('click')
  await flushPromises();await trigger()
  expect(counts('poll')).toBe(1);expect(counts('cancel')).toBe(1);expect(w.emitted('close')).toHaveLength(1)
 }finally{w.unmount()}
})
it('a pending confirmation expires without consuming a second QR',async()=>{
 poll.mockRejectedValue('ACCOUNT_LOGIN_NETWORK')
 const w=mount(Login)
 try{
  await flushPromises();await trigger()
  await vi.advanceTimersByTimeAsync(181000);await flushPromises()
  expect(counts('cancel')).toBe(1)
  expect(w.text()).toContain('已失效');expect(w.text()).not.toMatch(/继续登录|正在重试/)
  await w.findAll('button').find(b=>b.text()==='刷新二维码')!.trigger('click')
  await flushPromises();expect(counts('start')).toBe(2)
 }finally{w.unmount()}
})
it('names the shown OEM brand and keeps the name of the mini program',async()=>{
 shownDesktopBrand.value={name:'样品能源',logoUrl:null}
 call.mockImplementation(async(action:string)=>action==='start'?{challengeId:'a'.repeat(32),mode:'mini-program',qrImage:'data:image/png;base64,AAAA'}:action==='remembered'?null:{})
 const w=mount(Login)
 try{
  await flushPromises()
  expect(w.get('h2').text()).toBe('登录样品能源')
 }finally{w.unmount();shownDesktopBrand.value=null}
})
it('never speaks of a simulation while the code is on its way or fails',async()=>{
 let deliver=(_:unknown)=>{}
 call.mockImplementation((action:string)=>action==='start'?new Promise(done=>{deliver=done}):Promise.resolve(action==='remembered'?null:{state:'waiting'}))
 const w=mount(Login)
 try{
  await flushPromises()
  expect(w.text()).toContain('正在准备二维码');expect(w.html()).not.toContain('模拟')
  deliver({challengeId:'a'.repeat(32),mode:'mini-program',qrImage:'data:image/png;base64,AAAA'})
  await flushPromises();expect(w.text()).toContain('微信扫一扫');expect(w.html()).not.toContain('模拟')
 }finally{w.unmount()}
})
it('asks quickly once the code is scanned',async()=>{
 poll.mockResolvedValueOnce({state:'scanned'}).mockResolvedValueOnce({state:'scanned'}).mockResolvedValueOnce({state:'confirmed',account:{connected:true}})
 const w=mount(Login)
 try{
  await flushPromises();await vi.advanceTimersByTimeAsync(1000);expect(w.text()).toContain('请在手机上确认')
  await vi.advanceTimersByTimeAsync(800);expect(counts('poll')).toBe(3);expect(w.emitted('signedIn')).toHaveLength(1)
 }finally{w.unmount()}
})
it('closing while the answer arrives does not lose a sign-in',async()=>{
 let answer=(_:unknown)=>{}
 poll.mockReturnValue(new Promise(done=>{answer=done}))
 const w=mount(Login)
 try{
  await flushPromises();await vi.advanceTimersByTimeAsync(1000)
  await w.get('[aria-label=关闭]').trigger('click')
  answer({state:'confirmed',account:{connected:true}});await flushPromises()
  expect(w.emitted('signedIn')).toHaveLength(1);expect(w.emitted('close')).toBeUndefined();expect(counts('cancel')).toBe(0)
 }finally{w.unmount()}
})
