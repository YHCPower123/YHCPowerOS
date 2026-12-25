// Original verified models keep their original axes and geometry.
// Display evidence from the local approved product archive. Keyed to both
// the exact published revision and its size string. No inferred unit order.
// The dimension values used for display come only from the active row.
const visualAxes = new Map([
  ["DG-300-B", ["e07bdd4e-27af-4e85-bb55-6cc9cddac2f3", "DIESEL", "3,400 × 1,345 × 2,350 mm", "enclosed"]],
  ["INV-H-003", ["76eedbe9-8636-4a7d-8bac-7e0f62379478", "PV_INVERTER", "525×470×约166 mm", "WHD"]],
  ["INV-H-005", ["d070174d-0368-45cc-be85-b5e9a633f576", "PV_INVERTER", "525×470×约166 mm", "WHD"]],
  ["INV-H-006", ["504cfc90-d55f-434b-8163-1031ba254404", "PV_INVERTER", "525×470×约166 mm", "WHD"]],
  ["INV-H-008", ["7d348d51-3bb2-427b-a27b-b54cae8088f7", "PV_INVERTER", "525×470×约166 mm", "WHD"]],
  ["INV-H-010", ["e7bd086a-6982-4539-add4-d73aa6b3303b", "PV_INVERTER", "525×470×约166 mm", "WHD"]],
  ["INV-OFF-050", ["d34fc6c4323f4dcdae9bb7f70c271e22", "PV_INVERTER", "800×800×1900 mm", "WDH"]],
  ["INV-OFF-100", ["ae8dec2161a04fed8460400086ecdfdd", "PV_INVERTER", "1200×800×2050 mm", "WDH"]],
  ["INV-OFF-150", ["d8ee4eb34764472b8aaf9d550b997505", "PV_INVERTER", "1200×800×2050 mm", "WDH"]],
  ["INV-OFF-250", ["2374aa9862e345eeae6fa8b8251f28b3", "PV_INVERTER", "600×720×2050附加柜＋1200×800×2050主柜 mm", "WDH"]],
  ["ESS-H-005", ["099cbb65-23f5-4da3-ab4a-029bd2c0f112", "STORAGE", "552×620×350 mm", "HWD"]],
  ["ESS-H-010", ["11087e3a-8f09-4655-b179-0df62374394a", "STORAGE", "814×620×350 mm", "HWD"]],
  ["ESS-H-030", ["be9ecfb6-5567-4fbc-8bc6-b9b6f540c44f", "STORAGE", "1862×620×350 mm", "HWD"]],
]);

function reviewedEnvelope(row,kind) {
  const [revision,category,raw,order]=visualAxes.get(row.productId) || [];
  const dims=row.draft.dimensions;
  if(revision!==row.configurationVersion || category!==row.draft.category || raw!==dims.text)return null;
  if(order==='enclosed'){
    // The enclosure and skid are one catalog envelope, never add a separate foundation.
    const lwh=[dims.lengthMm,dims.widthMm,dims.heightMm];
    const listed=raw.replaceAll(',','').replace(/\s|mm/g,'').split('×');
    if(dims.depthMm!=null||!listed.every((v,i)=>v===lwh[i])||listed.length!==3)return null;
    return {values:[lwh[1],lwh[2],lwh[0]],style:'enclosed'};
  }
  if([dims.widthMm,dims.heightMm,dims.lengthMm,dims.depthMm].some(v=>v!=null && v!==''))return null;
  const parts=raw.replace(/ mm$/,'').split('附加柜＋');
  const sorted=text=>order==='HWD'?[text[1],text[0],text[2]]:order==='WDH'?[text[0],text[2],text[1]]:text;
  if(parts.length===2 && order==='WDH' && parts[1].endsWith('主柜')){
    return {values:sorted(parts[1].slice(0,-2).split('×')),second:sorted(parts[0].split('×')),style:'floor'};
  }
  if(parts.length!==1)return null;
  const values=sorted(parts[0].split('×'));
  const approximateDepth=values[2]?.startsWith('约');
  if(approximateDepth)values[2]=values[2].slice(1);
  return {values,approximateDepth,style:kind==='storage'?'home':order==='WDH'?'floor':'wall'};
}

// Product display mesh v1. Normalized, outward wound quads, packed RGB first.
// The scene stores this exact mesh; it never has to find today's catalogue to draw it.
// Supplementary silhouettes are display data, never product parameters.
// Each entry is pinned to the published product ID, configuration and dimension text.
// Triples without axis labels follow L × W × H. Other triples are illustration estimates.
const illustrationSpecs = new Map([
  ["AC-B-001", ["4e31c53f18fd4242be8521e0e8f088a0", "CHARGING", "205×310×92 mm", "compact", null]],
  ["DC-F-H-120", ["961525845b3941d4831ccfe8211d5799", "CHARGING", "700×600×1800 mm", "dispenser", null]],
  ["DC-L-G-030", ["3c2ddb8b7a834bc0b75280ba2fa2a940", "CHARGING", "600×256.5×620 mm", "compact", null]],
  ["FC-F-001", ["25e58df380fd4486af41c97bee53904d", "CHARGING", "按受控产品档案", "fast", [780, 940, 1950]]],
  ["SC-A-001", ["2b0e72afce2148cfb9c320f66edeab19", "CHARGING", "按受控产品档案", "liquid", [1250, 2000, 2200, 510, 680, 1850]]],
  ["DG-005-A", ["1389a658-7fdf-487f-944d-4f51f6e2efaa", "DIESEL", "按受控产品档案", "enclosed", [1050, 570, 760]]],
  ["DG-010-A", ["66599ec3-8c7c-4cd8-bda1-1409a17bb35b", "DIESEL", "按受控产品档案", "enclosed", [1300, 690, 900]]],
  ["DG-030-B", ["f1943e3f4327403e9fb7ec280f0fac70", "DIESEL", "按受控产品档案", "enclosed", [1950, 900, 1250]]],
  ["DG-050-B", ["f367f9c1ec8a41f6b429b5b1eccc0f7e", "DIESEL", "按受控产品档案", "enclosed", [2220, 970, 1450]]],
  ["DG-100-B", ["616d70b0b4e148baaba79e7d5e9debb4", "DIESEL", "按受控产品档案", "enclosed", [2650, 1100, 1650]]],
  ["DG-1000-B", ["208b0d41b023435f9f8fb59ff0e96172", "DIESEL", "4,800 × 2,200 × 2,450 mm", "enclosed", null]],
  ["DG-2000-B", ["78b59af8f92c46fc8c537e2172bef590", "DIESEL", "按受控产品档案", "enclosed", [7000, 2450, 2900]]],
  ["DG-3000-A", ["f4350215-0ed7-4023-915a-28340fb984fc", "DIESEL", "按受控产品档案", "enclosed", [8500, 2800, 3200]]],
  ["DG-500-B", ["18405118b63545cbbc8c9d472b6423f5", "DIESEL", "3,850 × 1,680 × 2,100 mm", "enclosed", null]],
  ["INV-HY-003", ["30db11bd-6c30-4ba8-820a-c2420ba8fb6c", "PV_INVERTER", "335×560×253 mm", "wall", null]],
  ["INV-HY-005", ["c69e9441-84c1-4d03-89c2-1b0246b319af", "PV_INVERTER", "335×560×253 mm", "wall", null]],
  ["INV-HY-006", ["9a916c1b-6cdd-4b12-8ab3-3fccd233420b", "PV_INVERTER", "335×560×253 mm", "wall", null]],
  ["INV-HY-008", ["de89cf81-3f45-4850-a20a-29afcab0a591", "PV_INVERTER", "同左", "wall", [380, 580, 270]]],
  ["INV-HY-010", ["117a7eab-96fa-4c18-9863-fead689aedc5", "PV_INVERTER", "同左", "wall", [405, 610, 285]]],
  ["ESS-H-003", ["d3e93710-7bf6-4335-9e14-00affc73b480", "STORAGE", "按受控产品档案", "home", [200, 500, 460]]],
  ["ESS-L-2032", ["4a3197d8-b496-490c-b971-64109f1d506f", "STORAGE", "6058×2896×2438 mm", "container", null]],
  ["WT-L-3000", ["83af2556d52e4c4d9717e5ee91ddb0f3", "WIND", "按受控产品档案", "turbine", [150000, 100000, 11200, 4550, 3650, 3700]]],
  ["WT-L-6000", ["9ab9b4d15591455494eba63ba5593c57", "WIND", "按受控产品档案", "turbine", [165000, 100000, 14500, 5500, 4400, 4500]]],
  ["WT-M-100", ["03497ffb012448fab2ddf8ae64890084", "WIND", "按受控产品档案", "turbine", [25000, 31000, 3800, 1350, 1480, 1530]]],
  ["WT-M-300", ["6ca0eb8077574dfcbcdcf3ede86b4d2c", "WIND", "按受控产品档案", "turbine", [42000, 37000, 5100, 2100, 1820, 2010]]],
  ["WT-M-500", ["6eb78dbe3d4842e9aabd73d017c9efd0", "WIND", "按受控产品档案", "turbine", [56000, 51000, 6350, 2650, 2350, 2320]]],
  ["WT-S-005", ["b2e6300eb0204ba9861f83d1f1f3fd5f", "WIND", "按受控产品档案", "turbine", [5600, 15000, 1170, 360, 410, 440]]],
  ["WT-S-020", ["3be2e51549e64647bbcbe1eaaf69ace3", "WIND", "按受控产品档案", "turbine", [12000, 15000, 1900, 560, 640, 720]]],
  ["WT-S-050", ["d96f2d69f39c4729b5db3032f6b02052", "WIND", "按受控产品档案", "turbine", [15600, 21000, 2530, 760, 910, 980]]]
]);

function supplementalVisual(row) {
  const {productId:id, configurationVersion:revision, draft}=row;
  const [version,category,text,style,typical]=illustrationSpecs.get(id);
  const dim=draft.dimensions;
  if ((draft.model!=null&&draft.model!==id) || revision!==version || draft.category!==category || text!==dim.text ||
      [dim.widthMm,dim.lengthMm,dim.heightMm,dim.depthMm].some(x=>x!=null&&x!==''))return null;
  if(category==='WIND'){
    const [rotor,hub,depth,foot,nacelleWidth,nacelleHeight]=typical;
    const p=draft.parameters;
    if(Number(p.rotorDiameterM)*1000!==rotor || (p.hubHeightM!=null && Number(p.hubHeightM)*1000!==hub))return null;
    return turbineShell(id,revision,rotor,hub,depth,foot,nacelleWidth,nacelleHeight);
  }
  const kind={CHARGING:'charging',DIESEL:'diesel',STORAGE:'storage',PV_INVERTER:'inverter'}[category];
  const triple=typical??text.replaceAll(',','').replace(/\s*mm\s*$/i,'').split('×').map(x=>Number(x.trim()));
  const [length,width,height]=triple;
  const shape=makeEnvelope(id,revision,kind,[width,height,length].map(String),style);
  if(!shape)return null;
  shape.version=2;
  shape.basis=typical?'typical':'lwh';
  if(style==='liquid'){
    shape.part='main';
    const [l,w,h]=typical.slice(3);
    shape.auxiliary={...makeEnvelope(id,revision,'terminal',[w,h,l].map(String),'dispenser'),version:2,basis:'typical',part:'terminal'};
  }
  return shape;
}

// Static three-blade pose. The rotor diameter is distinct from the illustrated
// width at rest, the swept circle and the nacelle. No operational clearances.
function turbineShell(productId,configurationVersion,rotorMm,hubMm,depth,foot,nw,nh) {
  const radius=rotorMm/2, width=Math.sqrt(3)*radius, height=hubMm+radius;
  const xyz=(x,y,z)=>[Math.max(0,Math.min(1,.5+x/width)),y/height,z/depth];
  const quads=[];
  const paint=(color,...vertices)=>quads.push([color,...vertices.flat()]);
  const light=0xe3eaee,shade=0x9baebb,edge=0x516d84;
  const section=(a,b,tint)=>{
    paint(tint,a[0],a[1],a[2],a[3]);paint(shade,b[3],b[2],b[1],b[0]);
    for(let i=0;i<4;i++){
      const j=(i+1)%4;
      paint(i===0?edge:i===1?shade:tint,a[j],a[i],b[i],b[j]);
    }
  };
  function box(w,h,z0,z1,tint){
    const end=z=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>xyz(x*w/2,hubMm+y*h/2,z));
    section(end(z1),end(z0),tint);
  }
  const tower=(i,y,r)=>xyz(Math.cos(i*Math.PI/4)*r,y,depth*.47+Math.sin(i*Math.PI/4)*r);
  for(let i=0;i<8;i++){
    const base=i=>tower(i,0,foot/2),tip=i=>tower(i,hubMm,nw*.34);
    paint([0xcbdae1,light,0xc5d6de,shade,0x859bac,0x94acbf,0xbed1dc,0xd9e3eb][i],base(i),tip(i),tip(i+1),base(i+1));
  }
  box(nw,nh,0,depth*.8,0xb3cbd8);
  box(nw*.8,nh*.77,depth*.8,depth,0x43677d);
  for(let i=0;i<3;i++){
    const a=i*Math.PI*2/3;
    const point=(t,u,z)=>xyz(radius*(t*Math.sin(a)+u*Math.cos(a)),hubMm+radius*(t*Math.cos(a)-u*Math.sin(a)),depth*z);
    // Taper from root through chord shoulder, with a narrow tip.
    const corners=z=>[point(0,-.012,z),point(.23,-.046,z),point(1,0,z),point(.23,.031,z)].reverse();
    section(corners(.94),corners(.895),0xf2f5f6);
  }
  return {version:2,kind:'wind',productId,configurationVersion,basis:'rotor',rotorMm,hubMm,
    sizeMm:[width,height,depth],quads};
}

export function productVisual(row) {
  const {productId, configurationVersion, draft} = row || {};
  const valid = value => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(value);
  if (!valid(productId) || !valid(configurationVersion) || row?.ownership !== 'PLATFORM' ||
      row.status !== 'PUBLISHED' || !draft?.dimensions || draft.parameters?.kind !== draft.category) return null;
  if(illustrationSpecs.has(productId))return supplementalVisual(row);
  const kind = {PV_MODULE:'pv', PV_INVERTER:'inverter', STORAGE:'storage', DIESEL:'diesel'}[draft.category];
  if (!['pv','inverter','storage','diesel'].includes(kind)) return null;
  if (visualAxes.has(productId)) {
    const rule=reviewedEnvelope(row,kind);
    if (!rule) return null;
    const main=makeEnvelope(productId, configurationVersion, kind, rule.values, rule.style);
    if(!main)return null;
    if(rule.approximateDepth)main.approximateDepth=true;
    if(rule.second){
      main.part='main';
      const other=makeEnvelope(productId,configurationVersion,'auxiliary',rule.second,'floor');
      if(!other)return null;
      main.auxiliary={...other,part:'auxiliary'};
    }
    return main;
  }
  if (kind==='diesel')return null;
  const dims = draft.dimensions;
  const axis = kind === 'inverter' ? dims.depthMm : dims.lengthMm;
  return makeEnvelope(productId, configurationVersion, kind, [dims.widthMm, dims.heightMm, axis]);
}

function makeEnvelope(productId,configurationVersion,kind,values,style){
  if (values.length!==3 || !values.every(value => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) && Number(value)>0 && Number(value)<=20000)) return null;
  const sizeMm = values.map(Number);
  const quads = [];
  const face = (color,a,b,c,d) => quads.push([color,...a,...b,...c,...d]);
  // Rectangular tiles share edges; no stacked decals, fake electrical ports or material claims.
  const top = (x,z) => [x,1,1-z], front = (x,y) => [x,y,1];
  const tile = (p,x,y,r,t,color) => face(color,p(x,y),p(r,y),p(r,t),p(x,t));
  const side = (x,y) => [1,y,1-x], left = (x,y) => [0,y,x];
  tile((x,y)=>[1-x,y,0],0,0,1,1,0x798d9e);
  tile((x,z)=>[x,0,z],0,0,1,1,0x495a69);
  const trim=0xbac8d1, white=0xe5ebef, seam=0x415567, ink=0x172e40;
  if (kind==='pv') {
    for (const edge of [front,side,left]) tile(edge,0,0,1,1,trim);
    const x=Math.min(.06,16/sizeMm[0]), z=Math.min(.06,16/sizeMm[2]);
    tile(top,0,0,1,z,white);tile(top,0,1-z,1,1,trim);
    tile(top,0,z,x,1-z,trim);tile(top,1-x,z,1,1-z,white);
    // Graphic banding only, not the manufacturer's cell layout.
    for(let i=0;i<10;i++){
      const a=x+i*(1-2*x)/10,b=x+(i+1)*(1-2*x)/10;
      tile(top,a,z,b-.001,1-z, i%2===0?0x193855:0x204364);
      tile(top,b-.001,z,b,1-z,0x6986a1);
    }
  } else if (style==='container'||style==='liquid'){
    tile(top,0,0,1,1,white);
    for(const wall of [side,left]){
      tile(wall,0,0,1,.055,seam);tile(wall,0,.95,1,1,trim);
      for(let i=0;i<12;i++)tile(wall,i/12,.055,(i+1)/12,.95,i%2?trim:white);
    }
    tile(front,0,0,1,.055,seam);tile(front,0,.95,1,1,trim);
    for(const x of [0,.5]){
      tile(front,x,.055,x+.01,.95,seam);
      tile(front,x+.01,.055,x+.5,.65,white);
      tile(front,x+.01,.65,x+.5,.79,ink);
      tile(front,x+.01,.79,x+.5,.95,white);
    }
  } else if (style==='fast'||style==='dispenser'||style==='compact'){
    tile(top,0,0,1,1,white);
    for(const wall of [side,left]){
      tile(wall,0,0,1,.085,ink);tile(wall,0,.085,1,.93,trim);tile(wall,0,.93,1,1,white);
    }
    const fascia=style==='compact'?.42:.51;
    tile(front,0,0,1,.085,seam);
    const strips=style==='fast'?[0,.06,.12,.88,.94,1]:style==='dispenser'?[0,.83,.91,1]:[0,1];
    for(let i=0;i<strips.length-1;i++)tile(front,strips[i],.085,strips[i+1],fascia,i%2?seam:white);
    tile(front,0,fascia,.17,.93,white);tile(front,.83,fascia,1,.93,white);
    tile(front,.17,fascia,.83,.93,ink);
    tile(front,0,.93,1,.96,0x15968c);tile(front,0,.96,1,1,white);
  } else if (style==='enclosed') {
    tile(top,0,0,1,1,0xdce3e8);
    for(const surface of [front,left,side]){
      tile(surface,0,0,1,.14,0x344654);
      tile(surface,0,.14,1,.17,0x566878);
      tile(surface,0,.94,1,1,0xd9e0e6);
    }
    // Long door face and end grille are illustrative. No port coordinates.
    for(const surface of [left,side]) {
      tile(surface,0,.17,.2,.94,trim);
      tile(surface,.2,.17,.204,.94,seam);
      tile(surface,.204,.17,.49,.94,white);
      tile(surface,.49,.17,.495,.94,seam);
      tile(surface,.495,.17,.775,.94,white);
      tile(surface,.775,.17,.779,.94,seam);
      tile(surface,.779,.17,1,.94,trim);
    }
    tile(front,0,.17,1,.34,trim);
    tile(front,0,.34,.1,.86,trim);tile(front,.9,.34,1,.86,trim);
    for(let i=0;i<12;i++)tile(front,.1,.34+i*.52/12,.9,.34+(i+1)*.52/12,i%2?seam:ink);
    tile(front,0,.86,1,.94,trim);
  } else if (style==='home'||style==='floor') {
    tile(top,0,0,1,1,style==='home'?seam:white);
    for(const surface of [left,side])tile(surface,0,0,1,1,trim);
    const a=style==='home'?.90:.77,b=style==='home'?.924:.84;
    tile(front,0,0,1,.04,seam);
    tile(front,0,.04,1,a,white);
    tile(front,0,a,.31,b,white);tile(front,.31,a,.69,b,kind==='auxiliary'?white:ink);
    tile(front,.69,a,1,b,white);tile(front,0,b,1,1,white);
  } else {
    tile(top,0,0,1,1,0xf4f6f7);
    const cabinet=kind==='storage';
    for (const wall of [side,left]) {
      tile(wall,0,0,1,.055,seam);
      tile(wall,0,.055,1,.95,0xb8c8d1);
      tile(wall,0,.95,1,1,white);
    }
    tile(front,0,0,1,.055,ink);
    tile(front,0,.055,1,.088,trim);
    tile(front,0,.088,.065,.94,white);
    tile(front,.935,.088,1,.94,white);
    tile(front,0,.94,1,.96,0x13857f);
    tile(front,0,.96,1,1,white);
    if (cabinet) {
      tile(front,.065,.088,.49,.94,0xe1eaee);
      tile(front,.49,.088,.50,.94,seam);
      tile(front,.50,.088,.935,.22,white);
      tile(front,.50,.22,.55,.72,white);
      for(let i=0;i<16;i++)tile(front,.55,.22+i/32,.935,.22+(i+1)/32,i%2?trim:seam);
      tile(front,.5,.72,.935,.94,white);
    } else {
      tile(front,.065,.088,.935,.50,white);
      tile(front,.065,.50,.36,.64,white);tile(front,.64,.50,.935,.64,white);
      tile(front,.36,.5,.64,.64,ink);
      tile(front,.065,.64,.935,.94,white);
    }
  }
  return {version:1,productId,configurationVersion,kind,sizeMm,quads};
}

// Orthographic projection of the same convex mesh used by the Three.js site.
// No network loads, animation loop or WebGL context per search result.
export function drawProductVisual(svg, model, interactive=true) {
  const ns='http://www.w3.org/2000/svg';
  const {sizeMm:[w,h,d],quads}=model;
  let yaw,tilt,zoom,drag;
  const reset=()=>{yaw=.54;tilt=model.kind==='pv'?1.02:.35;zoom=1;};
  reset();
  svg.setAttribute('viewBox','0 0 440 310');
  svg.setAttribute('data-product-model',model.productId+'@'+model.configurationVersion+'/v'+model.version);
  const render=()=>{
    const nodes=[];
    const cy=Math.cos(yaw),sy=Math.sin(yaw),ct=Math.cos(tilt),st=Math.sin(tilt);
    const scale=zoom*(interactive?262:290)/Math.hypot(w,h,d);
    for(const q of quads){
      const pts=[];
      for(let i=1;i<13;i+=3){
        const x=(q[i]-.5)*w,y=(q[i+1]-.5)*h,z=(q[i+2]-.5)*d;
        pts.push([220+scale*(cy*x-sy*z),155-scale*(ct*y-st*(sy*x+cy*z))]);
      }
      const [[a,b],[c,e],[f,g]]=pts;
      if((c-a)*(g-b)-(e-b)*(f-a)>=0)continue;
      const node=document.createElementNS(ns,'polygon');
      const color='#'+q[0].toString(16).padStart(6,'0');
      node.setAttribute('points',pts.map(p=>p.map(n=>n.toFixed(3)).join(',')).join(' '));
      node.setAttribute('fill',color);
      // Thin blades and towers need a contrasting outline on light catalog backgrounds.
      node.setAttribute('stroke',model.kind==='wind'?'#48647a':color);
      node.setAttribute('stroke-width',model.kind==='wind'?(interactive?'.7':'2.2'):'.32');
      nodes.push(node);
    }
    svg.replaceChildren(...nodes);
  };
  render();
  if(!interactive)return;
  const change=(dx,dy,dz)=>{
    yaw+=dx;tilt=Math.min(1.56,Math.max(-1.56,tilt+dy));zoom=Math.min(2.5,Math.max(.6,zoom*dz));render();
  };
  svg.onpointerdown=e=>{
    if(e.button!==0)return;
    svg.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,e.pointerId];
  };
  svg.onpointermove=e=>{
    if(!drag||e.pointerId!==drag[2])return;
    change((drag[0]-e.clientX)*.012,(e.clientY-drag[1])*.012,1);
    drag=[e.clientX,e.clientY,e.pointerId];
  };
  svg.onlostpointercapture=svg.onpointercancel=svg.onpointerup=()=>{drag=null;};
  svg.onwheel=e=>{e.preventDefault();change(0,0,e.deltaY>0?.9:1/.9);};
  const actions={ArrowLeft:[-.22,0,1],ArrowRight:[.22,0,1],ArrowUp:[0,.16,1],ArrowDown:[0,-.16,1],'+':[0,0,1.15],'-':[0,0,1/1.15]};
  const apply=key=>{if(key==='Home'){reset();render();}else change(...actions[key]);};
  svg.onkeydown=e=>{if(e.key==='Home'||Object.hasOwn(actions,e.key)){e.preventDefault();apply(e.key);}};
  return apply;
}

export function visualSize(model) {
  const [w,h,d]=model.sizeMm;
  return [w,h,(model.approximateDepth?'约':'')+d].join(' × ')+' mm';
}

export function mountProductVisual(parent,model,other=null) {
  const section=document.createElement('section');
  section.className='sku-stage';
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('tabindex','0');svg.setAttribute('role','img');
  svg.setAttribute('aria-label',model.productId+' 三维参考外形，可用方向键旋转、加减号缩放');
  const apply=drawProductVisual(svg,model);
  const bar=document.createElement('div');
  for(const [key,label] of [['ArrowLeft','左转'],['ArrowRight','右转'],['-','缩小'],['+','放大'],['Home','复位']]){
    const button=document.createElement('button');
    button.type='button';button.textContent=label;button.onclick=()=>apply(key);bar.append(button);
  }
  const caption=document.createElement('p');
  const split=model.kind==='charging'||model.kind==='terminal';
  const part=split?(model.part==='main'?' · 主机':model.part==='terminal'?' · 终端':''):
    model.part==='main'?' · 主柜':model.part==='auxiliary'?' · 附加柜':'';
  caption.textContent='3D 参考外形 · '+model.productId+part+' · '+visualSize(model)+'（宽 × 高 × 纵深）';
  if(model.basis){
    const [w,h,l]=model.sizeMm;
    caption.textContent=model.productId+part+' · 示意模型 · '+(model.basis==='rotor'
      ?'叶轮直径 '+model.rotorMm/1000+' m · 示意轮毂高 '+model.hubMm/1000+' m · 机舱与塔筒尺寸估算'
      :(model.basis==='lwh'?'目录三数按长宽高排列':'尺寸估算')+' · '+[l,w,h].join(' × ')+' mm（长 × 宽 × 高）');
  }
  if(model.auxiliary || other){
    const toggle=document.createElement('button');
    toggle.type='button';toggle.textContent=split?(other?'查看主机':'查看终端'):(other?'查看主柜':'查看附加柜');
    toggle.onclick=()=>other?mountProductVisual(parent,other):mountProductVisual(parent,model.auxiliary,model);
    bar.append(toggle);
  }
  const hint=document.createElement('small');
  hint.textContent='拖动旋转，滚轮缩放。按目录尺寸示意，非原厂精模，不作接线或安装依据。';
  if(model.basis)hint.textContent='拖动旋转，滚轮缩放。仅示意，不用于测算、采购、施工或净距判断。'+
    (model.basis==='rotor'?'塔型为示例。叶片处于静止姿态，未绘运行扫掠区。':model.basis==='lwh'?'资料未标轴向，按约定展示。':'尺寸为同类设备的临时参考值。');
  if(split&&part)hint.textContent+=' 主机与终端分别定位。';
  else if(part)hint.textContent+=' 主柜与附加柜分别放置，未设定柜间距。';
  if(model.kind==='diesel'&&!model.basis)hint.textContent+=' 箱体和底座按目录总外形示意，不另加基础尺寸。';
  if(model.approximateDepth)hint.textContent+=' 纵深为原资料约数。';
  section.append(caption,svg,bar,hint);parent.replaceChildren(section);
}


// Placement is an explicit user action. Physical specs still come from the product, not its mesh.
export async function placeCatalogProduct(editor,record){
  const visual=productVisual(record);
  if(!visual || !editor?.placeProduct || editor.isRendering?.())throw Error('MODEL_UNAVAILABLE');
  if(visual.kind==='pv'){
    const {dimensions,parameters}=record.draft;
    await editor.setModuleProduct({widthMm:Number(dimensions.widthMm),lengthMm:Number(dimensions.lengthMm),
      watts:Number(parameters.ratedPowerWp),visual});
    return visual.productId+' · 已采用组件目录规格和参考外形，仅用于场地设计。';
  }
  editor.placeProduct(visual);
  if(visual.kind==='charging'&&visual.auxiliary)return visual.productId+' · 示意模型，尺寸估算。先点主机，再点终端。Esc 取消整组。';
  if(visual.basis)return visual.productId+' · 示意模型，'+(visual.basis==='lwh'?'轴向按长宽高约定':'尺寸估算')+'。点选位置，Esc 取消。';
  if(visual.auxiliary)return visual.productId+' · 先点主柜位置，再点附加柜位置。Esc 取消整组。';
  if(visual.approximateDepth)return visual.productId+' · 纵深约 '+visual.sizeMm[2]+' mm，点选位置，Esc 取消。';
  return visual.productId+' · 请点选放置位置，Esc 取消。外形按目录尺寸示意。';
}
