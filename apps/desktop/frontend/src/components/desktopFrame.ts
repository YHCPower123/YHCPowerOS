import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

const key = 'yhcpower.desktop.rail.v1'
const modes = ['full','icons','hidden'] as const
type Mode = typeof modes[number]
const labels = {full:'显示图标和文字',icons:'只显示图标',hidden:'隐藏导航，移至左边缘可展开'}
function initialMode():Mode {
  try {
    const value = localStorage.getItem(key)
    if (value === 'icons' || value === 'hidden') return value
  } catch { /* No persistence in a restricted profile. */ }
  return 'full'
}

export function useGlobalRail() {
  const mode = ref(initialMode())
  const next = computed(() => modes[(modes.indexOf(mode.value)+1)%modes.length]!)
  const help = computed(() => '全局导航 · '+labels[mode.value]+'。点击'+labels[next.value])
  const width = computed(() => ({full:76,icons:44,hidden:0})[mode.value])
  const hint = ref<{text:string;top:number}|null>(null)
  function cycle() {
    hint.value = null
    mode.value = next.value
    try { localStorage.setItem(key,mode.value) } catch { /* Continue in memory. */ }
  }
  function showHint(event:Event) {
    if (mode.value!=='icons' || !(event.target instanceof Element)) return
    const button = event.target.closest<HTMLElement>('button[data-screen]')
    if (!button) {hint.value=null;return}
    const box = button.getBoundingClientRect()
    hint.value = {text:button.getAttribute('aria-label')||'',top:Math.round(box.top+box.height/2)}
  }
  return {mode,help,width,hint,cycle,showHint}
}

type Caption = {enabled:boolean;maximized:boolean;env:string;version:string}
export type CaptionAction = 'toggle'|'minimize'|'close'
/** Two frames, or a moment where a hidden window gets no frames. */
const drawn = () => new Promise<void>(resolve => {
  const timer = window.setTimeout(resolve, 200)
  requestAnimationFrame(() => requestAnimationFrame(() => { window.clearTimeout(timer); resolve() }))
})
export function useDesktopFrame() {
  const enabled = ref(false), maximized = ref(false), badge = ref(''), version = ref('')
  let mounted = false, sequence = 0
  const send = (action:string) => invoke<Caption>('desktop_frame',{action})
  async function run(action:CaptionAction|'install'|'state'|'drag') {
    const id = ++sequence
    try {
      if (action==='close') {
        // Preserve the project's normal unsaved-changes / onCloseRequested flow.
        await getCurrentWindow().close()
        return
      }
      const result = await send(action)
      if (!mounted || id!==sequence || !result?.enabled) return
      enabled.value = true
      maximized.value = result.maximized
      badge.value = result.env==='local'?'本地开发':result.env==='staging'?'测试服':''
      version.value = badge.value ? result.version : ''
    } catch {
      if (action==='install'||action==='state'||action==='drag') return
      // A failed native action must not strand the user without a close button.
      try { await send('native'); enabled.value=false } catch { /* Keep controls. */ }
    }
  }
  const refresh = () => { if (enabled.value) void run('state') }
  onMounted(() => {
    if (!('__TAURI_INTERNALS__' in window)) return
    mounted = true
    window.addEventListener('resize',refresh)
    // The window stays hidden until this page can be seen; the program shows it anyway after a while.
    void run('install').then(() => nextTick()).then(drawn).then(() => { if (mounted) void send('show').catch(() => {}) })
  })
  onUnmounted(() => {
    mounted = false
    window.removeEventListener('resize',refresh)
    if (enabled.value) void send('native').catch(()=>{})
  })
  let origin:{x:number;y:number;id:number}|null = null
  // Ignore small movement so a double-click on the empty bar still maximizes.
  const drag = {
    pointerdown(e:PointerEvent) {
      if (!enabled.value || !e.isPrimary || e.button!==0) return
      origin = {x:e.clientX,y:e.clientY,id:e.pointerId}
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    },
    pointermove(e:PointerEvent) {
      if (!origin || e.pointerId!==origin.id || !(e.buttons&1)) return
      if (Math.hypot(e.clientX-origin.x,e.clientY-origin.y)<3) return
      origin=null
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
      void run('drag')
    },
    lostpointercapture(){ origin=null },
    dblclick(e:MouseEvent){ if(enabled.value && e.button===0) void run('toggle') }
  }
  return {enabled,maximized,badge,version,run,drag}
}
