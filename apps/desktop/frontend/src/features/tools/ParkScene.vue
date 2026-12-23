<script setup lang="ts">
import { computed } from "vue";
import { devices,formatPoint } from "./energyLab";
import { palette } from "./parkMetrics";
const props=defineProps<{ factory?:boolean;focus:number; powers:(number|null)[]; live:boolean; enabled:boolean[] }>();
defineEmits<{open:[index:number]}>();
// Coordinates are in an illustrative park plan, not field positions or wiring.
const pins=[
 {i:0,x:14,y:27,d:"M127 171L222 211H345L380 231"},
 {i:2,x:15,y:82,d:"M208 271L284 235H380"},
 {i:5,x:88,y:24,d:"M539 153L470 191L380 231"},
 {i:3,x:88,y:78,d:"M553 263L490 231H380"},
 {i:4,x:51,y:94,d:"M380 231L347 250L387 272"},
 {i:1,x:49,y:9,d:"M380 231L356 215L356 175"}
];
const animate=(i:number)=>props.live&&!!props.powers[i];
const center=computed(()=>props.focus<0?"":"translate(380 244) scale("+(props.focus===5?1.58:props.focus===2?2.42:2.16)+")");
</script>
<template>
  <div class="campus" :class="{single:focus>=0}">
    <svg viewBox="0 0 760 390" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <defs>
        <linearGradient id="plinth" x2=".6" y2="1"><stop stop-color="#1a5776"/><stop offset="1" stop-color="#082a45"/></linearGradient>
        <linearGradient id="powder" x2=".3" y2="1"><stop stop-color="#e0fbff"/><stop offset="1" stop-color="#639bbd"/></linearGradient>
        <linearGradient id="shade"><stop stop-color="#18547c"/><stop offset="1" stop-color="#4587a1"/></linearGradient>
        <linearGradient id="glass" x2=".2" y2="1"><stop stop-color="#48c7ff"/><stop offset="1" stop-color="#144e9c"/></linearGradient>
        <pattern id="cells" patternUnits="userSpaceOnUse" width="12" height="9"><path d="M0 9V0H12" stroke="#acdeff" opacity=".88" stroke-width="1.2" fill="none"/></pattern>
        <pattern id="panes" patternUnits="userSpaceOnUse" width="9" height="8"><path d="M0 0H7V5H0Z" fill="#5ee1ff"/></pattern>
        <pattern id="rib" patternUnits="userSpaceOnUse" width="4" height="6"><rect width="2" height="6" fill="#fff" opacity=".3"/></pattern>
        <radialGradient id="halo"><stop stop-color="#38e7ff" stop-opacity=".45"/><stop offset="1" stop-color="#028caa" stop-opacity="0"/></radialGradient>
        <g id="block">
          <path d="M-48 0L8 24L48 4V-33L-48 -37Z" fill="url(#powder)"/>
          <path d="M8 24V-13L48 -33V4Z" fill="url(#shade)"/>
          <path d="M-48 -37L-8 -57L48 -33L8 -13Z" fill="#bce6f2" stroke="#d8f9ff"/>
          <path d="M-42 -37L-8 -54L42 -33L8 -16Z" fill="#8abed4"/>
          <path d="M-48 -1L8 23L48 3" fill="none" stroke="#50deff" stroke-width="2"/>
        </g>
        <g id="factory">
          <use href="#block"/>
          <g transform="matrix(1 .43 0 1 -46 -34)"><rect width="52" height="23" fill="#144665"/><rect width="52" height="23" fill="url(#panes)"/></g>
          <g transform="matrix(1 -.5 0 1 12 -11)"><rect width="34" height="26" fill="url(#panes)"/></g>
          <path d="M-25 -39L-9 -47L13 -38L-3 -30Z" fill="#e3f5fa"/>
          <path d="M-25 -39L-3 -30L13 -38V-33L-3 -25L-25 -34Z" fill="#5d9ab7"/>
        </g>
        <g id="solar">
          <path d="M-45 3v-15M40 2v-26M1 20V0" stroke="#a7e4ff" stroke-width="4"/>
          <g transform="matrix(.88 .39 .49 -.8 -57 -9)">
            <rect width="108" height="36" fill="url(#glass)" stroke="#d5f5ff" stroke-width="2"/>
            <rect width="108" height="36" fill="url(#cells)"/>
            <path d="M36 0V36M72 0V36" stroke="#dbf9ff" stroke-width="1.5"/>
          </g>
        </g>
        <g id="tower" fill="none" stroke="#8ac6df" stroke-width="1.9" stroke-linejoin="round">
          <path d="M-19 0L-8 -43L-5 -91L0 -101L5 -91L8 -43L19 0M-19 0L12 -23L-8 -43L7 -61L-6 -80L4 -93M19 0L-12 -23L8 -43L-7 -61L6 -80L-4 -93"/>
          <path d="M-26 -59L0 -70L26 -59ZM-20 -79L0 -88L20 -79Z" fill="#447da1"/>
          <path d="M-23 -59v8M23 -59v8M-17 -79v7M17 -79v7" stroke="#d3fcff" stroke-width="3"/>
        </g>
        <g id="turbine">
          <ellipse cy="0" rx="12" ry="5" fill="#5993ae"/>
          <path d="M-5 0L-2 -92H2L5 0Q0 4 -5 0" fill="url(#powder)"/>
          <rect x="-4" y="-96" width="16" height="9" rx="3" fill="#c8e8f3"/>
          <g transform="translate(-4 -92) scale(.9 1)">
            <g :class="{spin:animate(5)}"><path v-for="a in [0,120,240]" :key="a" :transform="'rotate('+a+')'" d="M0 1Q-6 -8 -1 -54Q2 -55 4 -13L1 0Z" fill="url(#powder)"/></g>
            <circle r="5" fill="#ecfdff" stroke="#6195b4"/>
          </g>
        </g>
        <g id="container">
          <use href="#block"/>
          <g transform="matrix(1 .43 0 1 -46 -35)"><rect width="52" height="31" fill="url(#rib)"/>
            <path d="M1 28V2H17V28ZM19 28V2H35V28ZM37 28V2H51V28Z" fill="none" stroke="#538ca5"/>
            <path d="M29 5L22 17H26L24 25L33 13H28Z" fill="#057e80"/>
          </g>
          <path d="M13 -12L44 -27V1L13 16Z" fill="#123f5c"/>
          <path v-for="i in 6" :key="i" :d="'M16 '+(i*3-10)+'l25 -12'" stroke="#51b7c6" stroke-width="1.6"/>
          <path d="M-47 -30L7 -7" stroke="#12bca4" stroke-width="3"/>
        </g>
        <g id="plug">
          <path d="M-8 1V-34L4 -29V6Z" fill="url(#powder)"/><path d="M4 -29L12 -33V2L4 6Z" fill="url(#shade)"/>
          <path d="M-8 -34L0 -38L12 -33L4 -29Z" fill="#e2feff"/>
          <path d="M-6 -29L2 -26V-14L-6 -17Z" fill="#133651"/>
          <path d="M-5 -26L1 -24" stroke="#53fbd0" stroke-width="2"/>
          <path d="M9 -25C21 -28 18 9 8 -6V-12" fill="none" stroke="#75abcd" stroke-width="2"/>
        </g>
        <g id="car"><path d="M0 0L-18 -8L-17 -14L-8 -18L2 -28L14 -32L27 -26L28 -15Z" fill="#d6ebfb"/>
          <path d="M-16 -7L0 0L28 -15V-9L0 7L-18 -1Z" fill="#487a9f"/>
          <path d="M-8 -18L9 -11L16 -19L1 -25ZM12 -10L19 -18L26 -23V-17Z" fill="#16395a"/>
          <path d="M-15 -5L-11 -3M-7 -1L-3 1" stroke="#e5fbff" stroke-width="2.8"/>
        </g>
        <g id="tank">
          <path d="M-21 -51H21V0C21 14 -21 14 -21 0Z" fill="url(#powder)"/>
          <ellipse cy="-51" rx="21" ry="10" fill="#ceeffc"/>
          <ellipse cy="-51" rx="15" ry="7" fill="url(#shade)"/>
          <path d="M-21 -40C-21 -26 21 -26 21 -40M-21 -12C-21 2 21 2 21 -12" stroke="currentColor" stroke-width="5" fill="none"/>
        </g>
        <g id="pt0"><use href="#tower" transform="translate(-27 -5) scale(.85)"/><use href="#block" transform="translate(19 0) scale(.72 .76)"/><path d="M-14 -23L24 -7V11L-14 -5Z" fill="url(#rib)"/><path v-for="i in 4" :key="i" :d="'M'+(i*8-5)+' '+(i*3.4-32)+'v-17'" stroke="#74cdea" stroke-dasharray="2 1" stroke-width="5"/></g>
        <g id="pt1"><use href="#factory" transform="translate(-42 0) scale(.9 1.2)"/><use href="#factory" transform="translate(5 -11) scale(.91 1.75)"/><use href="#factory" transform="translate(44 14) scale(.82 1.04)"/></g>
        <g id="pt2"><use href="#solar" transform="translate(28 -21)"/><use href="#solar" transform="translate(0 0)"/><use href="#solar" transform="translate(-28 21)"/></g>
        <g id="pt3"><use href="#container" transform="translate(24 -17) scale(.85)"/><use href="#container" transform="translate(-14 9) scale(.85)"/></g>
        <g id="pt4"><g v-for="i in 3" :key="i" :transform="'translate('+((i-2)*39)+' '+((i-2)*17)+')'"><use href="#plug" transform="translate(10 -4)"/><use href="#car" transform="translate(-21 22) scale(.78)"/></g></g>
        <g id="pt5"><use href="#turbine" transform="translate(45 -12) scale(.68)"/><use href="#turbine" transform="translate(-23 2)"/></g>
        <g v-for="i in [6,7,8]" :key="i" :id="'pt'+i" :color="palette[i]">
          <use v-if="i===8" href="#block" transform="translate(-12 3) scale(.93)"/>
          <use v-if="i!==8" href="#tank" transform="translate(-28 4)"/>
          <use href="#tank" transform="translate(9 -14) scale(1.1)"/>
          <use v-if="i===7" href="#tank" transform="translate(42 4) scale(.78)"/>
          <path d="M8 -70v-16l-40 18v13M9 0v13l-6 3v9l30 13" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/>
        </g>
        <g id="tree"><ellipse rx="8" ry="3" fill="#0c293b"/><path d="M-6 -4L0 -24L7 -4L1 0Z" fill="#2fb0a2"/><path d="M0 -24L7 -4L1 0Z" fill="#116a71"/></g>
      </defs>
      <ellipse cx="380" cy="216" rx="375" ry="170" fill="url(#halo)"/>
      <g v-if="focus<0">
        <path d="M22 188L373 38L735 188V200L383 371L22 201Z" fill="#103453" stroke="#459abb" stroke-width="1.6"/>
        <path d="M22 188L373 28L735 188L383 357Z" fill="url(#plinth)" stroke="#60b7d0" stroke-width="2"/>
        <path d="M48 187L375 43L704 189L383 343Z" fill="none" stroke="#365e7a" stroke-width="10"/>
        <path d="M48 187L375 43L704 189L383 343ZM150 243L481 90M278 99L604 240M249 287L577 132M203 118L545 273" fill="none" stroke="#25405a" stroke-width="14"/>
        <path d="M48 187L375 43L704 189L383 343ZM150 243L481 90M278 99L604 240M249 287L577 132M203 118L545 273" fill="none" stroke="#7d9fb6" stroke-width="1" stroke-dasharray="6 5"/>
        <g v-for="a in [[67,193],[239,120],[278,110],[452,102],[585,165],[637,202],[259,286],[464,285],[516,204],[290,201],[192,211],[405,152]]" :key="a[0]">
          <use v-for="j in 3" :key="j" href="#tree" :transform="'translate('+(a[0]!+j*11)+' '+(a[1]!+j*5)+') scale(.73)'"/>
        </g>
        <use href="#factory" transform="translate(430 130) scale(.87 .84)"/>
        <use href="#factory" transform="translate(255 158) scale(.72)"/>
        <use href="#tank" transform="translate(473 151) scale(.63)" color="#71d1e8"/>
        <use href="#pt1" transform="translate(359 162) scale(1.07)"/>
        <g v-for="pin of pins" :key="pin.i" :stroke="animate(pin.i)?palette[pin.i]:'#66869e'" fill="none">
          <path :d="pin.d" stroke-width="7" opacity=".18"/>
          <path :d="pin.d" stroke-width="1.4"/>
          <path v-if="animate(pin.i)" :d="pin.d" class="stream" :class="{reverse:pin.i===3&&powers[3]!<0}" stroke-dasharray="4 22" stroke-linecap="round" stroke-width="3.4"/>
        </g>
        <g v-for="(pos,i) in ['149 170','211 253','557 151','564 242','393 282']" :key="pos" :transform="'translate('+pos+')'">
          <use :href="'#pt'+[0,2,5,3,4][i]"/>
        </g>
        <g class="hotspots" fill="transparent">
          <ellipse v-for="(pt,i) in [[149,155,64,45],[359,136,92,62],[211,248,89,46],[564,237,70,50],[393,291,83,37],[552,101,60,70]]" :key="i" :cx="pt[0]" :cy="pt[1]" :rx="pt[2]" :ry="pt[3]" @click="$emit('open',i)"/>
        </g>
        <ellipse cx="380" cy="232" rx="27" ry="14" fill="#085278" stroke="#53e6ff"/>
        <ellipse cx="380" cy="228" rx="21" ry="10" fill="#2ac6de" stroke="#aaffff"/>
        <path d="M382 217L370 229H379L377 236L390 224H381Z" fill="white"/>
      </g>
      <g v-else>
        <ellipse v-for="j in 6" :key="j" cx="380" cy="251" :rx="j*51" :ry="j*22" fill="none" :stroke="palette[focus]" :stroke-opacity=".5-j*.057" :stroke-dasharray="j===5?'6 12':'none'"/>
        <path d="M165 243L380 143L595 243V261L380 362L165 261Z" fill="#09283f" :stroke="palette[focus]"/>
        <path d="M165 243L380 143L595 243L380 344Z" fill="url(#plinth)" :stroke="palette[focus]" stroke-width="3"/>
        <path d="M204 243L380 161L556 243L380 325Z" fill="none" :stroke="palette[focus]" stroke-dasharray="6 8" stroke-width="2"/>
        <use :href="'#pt'+focus" :transform="center"/>
      </g>
    </svg>
    <template v-if="focus<0">
      <button v-for="p of pins" v-show="!factory||enabled[p.i]" :key="p.i" type="button" :data-flow="p.i" :style="{left:p.x+'%',top:p.y+'%','--tone':palette[p.i]}" @click="$emit('open',factory&&p.i===1?12:p.i)">
        <span>{{factory&&p.i===1?'生产工艺':devices[p.i]![0]}} <b>›</b></span>
        <strong>{{!enabled[p.i]?'停用':formatPoint(powers[p.i]??null)}}<small v-if="powers[p.i]!=null"> kW</small></strong>
      </button>
    </template>
  </div>
</template>
<style scoped>
.campus{position:relative;aspect-ratio:760/390;max-width:100%;max-height:100%;width:auto;height:auto;flex:0 1 auto}
.campus>svg{display:block;width:100%;height:100%;overflow:visible}
.campus button{position:absolute;transform:translate(-50%,-50%);background:linear-gradient(115deg,#09223afc,#0b2741e8);color:#ecfaff;border-radius:5px;line-height:1.27;padding:.25em .6em;border:1px solid #40617b;box-shadow:0 4px 14px #01091b70;border-left:3px solid var(--tone);min-width:6em;cursor:pointer;text-align:left;white-space:nowrap;font:inherit;font-size:clamp(11px,.83cqw,15px)}
.campus button:hover,.campus button:focus-visible{border-color:var(--tone);box-shadow:0 0 14px #55dfff70}
.campus strong{display:block;color:var(--tone);font:650 1.17em/1.2 'Segoe UI',sans-serif}
.campus small{font-size:.73em}.campus b{float:right;margin-left:6px}
.hotspots{cursor:pointer}.hotspots ellipse:hover{fill:#5fdfff17}.spin{transform-origin:0 0;animation:turn 8s linear infinite}.stream{animation:run 1.3s linear infinite}
.stream.reverse{animation-direction:reverse}
@keyframes turn{to{transform:rotate(360deg)}}@keyframes run{to{stroke-dashoffset:-26}}
@media (prefers-reduced-motion:reduce){.stream,.spin{animation:none}}
</style>
