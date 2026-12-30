// How a digital twin looks: pale colours that leave the devices in front, soft light from the whole sky, fine
// surfaces without picture files, and surroundings that fade into the page. Nothing here is loaded from elsewhere.
import * as T from 'three';
import {Site} from './scene-site.js';

/** Quiet colours for ground, buildings and plants. Devices keep their own. */
export const PALETTE = {
  wall: 0xf8fafc, wall2: 0xdde4e9, roof: 0xb4c1cc, base: 0xb9c4cc, concrete: 0xc9d1d7, pave: 0xccd4da, deck: 0xdbe1e5, curb: 0xeef1f3,
  asphalt: 0x8d9aa6, line: 0xffffff, yellow: 0xf2cf7a, grass: 0xb3c3ae, soil: 0xbfb3a0, gravel: 0xc9cdcd, leaf: 0x86ab7c, bark: 0x8b7a6b,
  window: 0x6f9cbd, glass: 0x7fabc9, frame: 0xffffff, door: 0x8fa5b5, dark: 0x4c5b68, metal: 0xc2ccd3, green: 0x9db8ac, blue: 0x4f8fc0, water: 0x7fb4cf,
  brick: 0xc79a86, cargo: 0xf6f8f9,
};
const SHINE = {window: [.1, .25], glass: [.07, .25], tint: [.1, .4], water: [.08, .3], roof: [.5, .25], panel: [.18, .4]};
/** Looks that carry a drawn surface, by number. */
const SURFACE = {grass: 1, asphalt: 2, pave: 3, concrete: 3, deck: 3, wall: 4, wall2: 4, base: 4, roof: 5, window: 6, glass: 6, block: 7, leaf: 8};

const shared = {
  twinTall: {value: null}, twinBox: {value: new T.Vector4(-1, -1, 2, 2)}, twinFine: {value: 1}, twinEdge: {value: new T.Vector4(0, 0, 1, 1)},
  twinFade: {value: new T.Vector2(.8, 1)}, twinNight: {value: 0},
};
const HEAD = `
uniform sampler2D twinTall; uniform vec4 twinBox, twinEdge; uniform vec2 twinFade; uniform float twinFine, twinNight;
varying vec3 vTwinAt, vTwinOwn, vTwinWay;
float twinDice(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float twinNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(twinDice(i), twinDice(i + vec2(1, 0)), f.x), mix(twinDice(i + vec2(0, 1)), twinDice(i + 1.), f.x), f.y); }
// What becomes finer than a point on the screen turns into its mean, so nothing shimmers while the view turns.
float twinGrain(vec2 p) { return mix(twinNoise(p) - .5, 0., clamp(max(fwidth(p.x), fwidth(p.y)) * 1.6 - .3, 0., 1.)); }
float twinLine(float x, float pitch, float width) { float w = fwidth(x) + 1e-5, d = abs(fract(x / pitch - .5) - .5) * pitch; return (1. - smoothstep(width * .5 - w * .5, width * .5 + w, d)) * clamp(1.6 - w * 5. / pitch, 0., 1.); }
float twinWindow(vec2 at, vec2 pitch, vec2 share) { vec2 f = abs(fract(at / pitch) - .5) * 2., w = fwidth(at) / pitch * 2. + 1e-4; vec2 on = 1. - smoothstep(share - w, share + w, f); return mix(on.x * on.y, share.x * share.y, clamp(max(w.x, w.y) * 1.5 - .5, 0., 1.)); }
/** How much of the sky a point sees, from the heights around it. */
float twinSky(vec3 at, vec3 way) {
  float shut = 0., reach = .45, turn = .4;
  for (int ring = 0; ring < 4; ring++) {
    float level = log2(max(1., reach * .8 * twinFine)), sum = 0.;
    for (int k = 0; k < 5; k++) {
      vec2 q = at.xz + way.xz * reach * .8 + reach * vec2(cos(turn), sin(turn)); turn += 1.2566;
      sum += clamp((textureLod(twinTall, (q - twinBox.xy) / twinBox.zw, level).r - at.y - .04) / reach - .06, 0., 1.);
    }
    shut += sum / 5. * (ring == 3 ? .3 : .27); reach *= 2.9; turn += .63;
  }
  return 1. - min(.72, shut * 1.05);
}
`;
const DRAW = {
  1: `float big = twinNoise(vTwinAt.xz * .07) - .5, mid = twinGrain(vTwinAt.xz * .6), fine = twinGrain(vTwinAt.xz * 5.);
      diffuseColor.rgb *= 1. + big * .12 + mid * .1 + fine * .18; diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.92, .99, .93), smoothstep(-.2, .35, big));`,
  2: `diffuseColor.rgb *= 1. + (twinNoise(vTwinAt.xz * .16) - .5) * .1 + twinGrain(vTwinAt.xz * 9.) * .14;`,
  3: `diffuseColor.rgb *= 1. + (twinNoise(vTwinAt.xz * .3 + 7.) - .5) * .07 + twinGrain(vTwinAt.xz * 6.) * .06;`,
  4: `if (abs(vTwinWay.y) < .5) { float along = abs(vTwinWay.x) > .5 ? vTwinOwn.z : vTwinOwn.x;
      diffuseColor.rgb *= 1. - .1 * exp(-vTwinOwn.y * .9) + (twinNoise(vec2(along * .8, vTwinOwn.y * .12)) - .5) * .05; }`,
  5: `diffuseColor.rgb *= 1. + (twinNoise(vec2(vTwinOwn.x * .9, vTwinOwn.z * .1)) - .5) * .1;`,
  6: `{ float along = abs(vTwinWay.x) > .5 ? vTwinOwn.z : vTwinOwn.x; vec2 cell = floor(vec2(along / 1.4, vTwinOwn.y / 3.4)); float pick = twinDice(cell + 3.7);
      diffuseColor.rgb *= .8 + .36 * pick; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .92, .96), step(.8, pick) * .38);
      twinLit = step(.42, twinDice(cell + 11.3)) * (.55 + .45 * pick); }`,
  7: `if (abs(vTwinWay.y) < .5) { float along = (abs(vTwinWay.x) > .5 ? vTwinAt.z : vTwinAt.x); vec2 pitch = vec2(2.6, 3.4);
      float on = twinWindow(vec2(along, vTwinAt.y), pitch, vec2(.6, .5)) * step(.9, vTwinAt.y); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.55, .69, .8), on * .75);
      twinLit = on * step(.6, twinDice(floor(vec2(along, vTwinAt.y) / pitch))) * .6; }`,
  8: `diffuseColor.rgb *= mix(vec3(.93, 1., .94), vec3(1.1, 1.03, .9), twinNoise(vTwinAt.xz * .11));`,
};
/** Adds the light of the sky, the drawn surface and the fading edge to a material. */
export function finish(material, look = '') {
  if (!material?.isMeshStandardMaterial || material.userData.twin) return;
  material.userData.twin = true;
  const kind = SURFACE[look] ?? 0;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTwinAt, vTwinOwn, vTwinWay;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 at = vec4(transformed, 1.); vec3 way = objectNormal; vTwinOwn = transformed; vTwinWay = objectNormal;
        #ifdef USE_INSTANCING
          at = instanceMatrix * at;
        #endif
        vTwinAt = (modelMatrix * at).xyz; }`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>' + HEAD)
      .replace('#include <color_fragment>', `#include <color_fragment>\nfloat twinLit = 0.;\n${DRAW[kind] ?? ''}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1., .78, .46) * twinLit * twinNight;')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        float twinOpen = twinSky(vTwinAt, inverseTransformDirection(normal, viewMatrix));
        reflectedLight.indirectDiffuse *= twinOpen; reflectedLight.indirectSpecular *= twinOpen; reflectedLight.directDiffuse *= mix(1., twinOpen, .3);`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        gl_FragColor *= 1. - smoothstep(twinFade.x, twinFade.y, length((vTwinAt.xz - twinEdge.xy) / twinEdge.zw));`);
  };
  material.customProgramCacheKey = () => 'twin' + kind;
  if (SHINE[look]) [material.roughness, material.metalness] = SHINE[look];
}
export const night = on => { shared.twinNight.value = on ? 1 : 0; };

let tall = null;
const heights = new T.ShaderMaterial({side: T.DoubleSide,
  vertexShader: 'varying float y; void main() { vec4 at = vec4(position, 1.);\n#ifdef USE_INSTANCING\nat = instanceMatrix * at;\n#endif\nat = modelMatrix * at; y = at.y; gl_Position = projectionMatrix * viewMatrix * at; }',
  fragmentShader: 'varying float y; void main() { gl_FragColor = vec4(max(y, 0.), 0., 0., 1.); }'});
/** Draws the heights of the site from above, once for each site. The soft shades in corners and below devices come from it. */
export function shade(renderer, world, site) {
  const w = site.width * 1.5, d = site.depth * 1.5, fine = Math.min(2048, renderer.capabilities.maxTextureSize) / Math.max(w, d);
  tall?.dispose();
  tall = new T.WebGLRenderTarget(Math.round(w * fine), Math.round(d * fine), {type: T.HalfFloatType, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, generateMipmaps: true});
  const above = new T.OrthographicCamera(-w / 2, w / 2, d / 2, -d / 2, 1, 400);
  above.position.set(0, 200, 0); above.up.set(0, 0, 1); above.lookAt(0, 0, 0);
  const hidden = [], colour = renderer.getClearColor(new T.Color()), alpha = renderer.getClearAlpha(), tone = renderer.toneMapping;
  world.traverse(mesh => { if (mesh.isMesh && mesh.visible && mesh.userData.line) { mesh.visible = false; hidden.push(mesh); } });
  shared.twinTall.value = null; world.overrideMaterial = heights; renderer.toneMapping = T.NoToneMapping; renderer.setClearColor(0, 1);
  renderer.setRenderTarget(tall); renderer.clear(); renderer.render(world, above); renderer.setRenderTarget(null);
  world.overrideMaterial = null; renderer.toneMapping = tone; renderer.setClearColor(colour, alpha); for (const mesh of hidden) mesh.visible = true;
  // Seen from above with south up: x runs from +w/2 to -w/2 and z from -d/2 to +d/2.
  shared.twinTall.value = tall.texture; shared.twinBox.value.set(w / 2, -d / 2, -w, d); shared.twinFine.value = fine;
  shared.twinEdge.value.set(0, 0, site.width / 2, site.depth / 2); shared.twinFade.value.set(...site.fade ?? [1.12, 1.75]);
}

const random = seed => () => { seed = (seed * 16807 + 11) % 2147483647; return seed / 2147483647; };
/** A site whose ground goes on beyond its edge. */
export class TwinSite extends Site {
  constructor(products) { super(products, {palette: PALETTE, detail: true, lines: {DC: ['直流电', 0xf28a1e], AC: ['交流电', 0x2f74ff], MV: ['接入电网', 0x1d4fbf], SIG: ['监控通信', 0x00b48c]}, wide: .00055}); }
  ground(w, d) { this.width = w; this.depth = d; this.parts.box('grass', 0, -.5, 0, w * 2.4, .5, d * 2.4); return this; }
  /** The neighbourhood: plain pale blocks and trees, kept off the roads. `free(x, z)` tells where nothing may stand. */
  around(free, {step = 27, seed = 5, low = 5, high = 17} = {}) {
    const next = random(seed), blocks = [], [a, b] = [this.width / 2, this.depth / 2];
    for (let x = -a * 1.8; x <= a * 1.8; x += step) for (let z = -b * 1.9; z <= b * 1.9; z += step) {
      const at = [x + (next() - .5) * 5, z + (next() - .5) * 5], size = [step * (.45 + next() * .25), low + next() ** 2 * (high - low), step * (.4 + next() * .25)], roll = next();
      const inside = Math.abs(at[0]) < a + size[0] / 2 + 5 && Math.abs(at[1]) < b + size[2] / 2 + 5;
      if (inside || at[1] > b * .9 || free(at[0], at[1], size)) continue;
      if (roll < .74) blocks.push({at, size}); else for (let i = 0; i < 4; i++) this.kit(next() < .5 ? 'pl-broad' : 'pl-street', [at[0] + (next() - .5) * 15, at[1] + (next() - .5) * 13], next() * 6);
    }
    const material = new T.MeshStandardMaterial({color: 0xe9eef2, roughness: .85}); material.name = 'block';
    const mesh = new T.InstancedMesh(new T.BoxGeometry(), material, blocks.length * 3), set = (i, x, y, z, w, h, d) => mesh.setMatrixAt(i, new T.Matrix4().makeScale(w, h, d).setPosition(x, y + h / 2, z));
    blocks.forEach(({at: [x, z], size: [w, h, d]}, i) => { set(i * 3, x, 0, z, w, h, d); set(i * 3 + 1, x, h, z, w * .96, .5, d * .96); set(i * 3 + 2, x + w * .2, h, z - d * .1, w * .24, 2.2, d * .3); });
    mesh.castShadow = mesh.receiveShadow = true; mesh.name = 'block'; if (blocks.length) this.extras.add(mesh);
    return this;
  }
}
