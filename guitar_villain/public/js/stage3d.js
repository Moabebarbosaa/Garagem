// Band Hero — pista e palco em 3D de verdade (Three.js), com bloom. É o modo "Gráficos: Alto".
//
// A câmera da pista é calculada a partir da vista 2D (makeView): a linha de acerto, a largura das cores e a
// perspectiva caem exatamente nos mesmos pixels do modo Leve. Por isso o placar, as partículas, os textos e o
// toque no celular (tudo desenhado no canvas 2D por cima) continuam alinhados com a pista.
//
// São duas cenas desenhadas uma sobre a outra, como no modo Leve: o palco (com a câmera dele, quase reta) e a
// pista (inclinada, flutuando na frente). As duas passam pelo mesmo bloom.
import * as T from '../vendor/three-0.187.0.min.js';
import { LANE_COLORS, BOTTOM_D, beatPulse } from './highway.js';
import { Venue, STAGE } from './venue3d.js';

const FOV = 50;
const MAX_GEMS = 192;
const MAX_TAILS = 16;
const MAX_BEATS = 24;

const C = (hex, k = 1) => new T.Color(hex).multiplyScalar(k);

// maior duração de sustentação do chart (cache por array de notas):
// a janela de busca precisa voltar no tempo o suficiente para achar o
// começo de notas longas que ainda estão sendo seguradas/na tela.
const _maxDurCache = new WeakMap();
function maxSustain(notes) {
  let m = _maxDurCache.get(notes);
  if (m === undefined || notes.length !== m.len) {
    let d = 0;
    for (const n of notes) if (n.dur > d) d = n.dur;
    m = { d, len: notes.length };
    _maxDurCache.set(notes, m);
  }
  return m.d;
}

function lowerBound(notes, t) {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (notes[m].t < t) lo = m + 1;
    else hi = m;
  }
  return lo;
}

function firstAtOrAfter(arr, v) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Textura de brilho redondo (para sprites e halos). */
function glowTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.2, 'rgba(255,255,255,0.6)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.15)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

/** Frente das caixas de som: alto-falantes desenhados num canvas. */
function speakerTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 200;
  const g = cv.getContext('2d');
  g.fillStyle = '#1a1422';
  g.fillRect(0, 0, 256, 200);
  for (const [x, y] of [[70, 55], [186, 55], [70, 145], [186, 145]]) {
    const gr = g.createRadialGradient(x - 10, y - 10, 4, x, y, 46);
    gr.addColorStop(0, '#3a3046');
    gr.addColorStop(0.5, '#0c0910');
    gr.addColorStop(1, '#05040a');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, 44, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#4a3d5a';
    g.lineWidth = 3;
    g.stroke();
    g.fillStyle = '#2d2438';
    g.beginPath();
    g.arc(x, y, 12, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = '#3d3149';
  g.lineWidth = 6;
  g.strokeRect(3, 3, 250, 194);
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

/** Faz o material sumir aos poucos no fim da pista (longe da câmera). */
function withFarFade(mat, uZ) {
  mat.transparent = true;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFadeZ = uZ;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uFadeZ;\nvarying float vFadeD;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n\tvFadeD = -(modelMatrix * vec4(transformed, 1.0)).z / uFadeZ;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFadeD;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n\tgl_FragColor.a *= 1.0 - smoothstep(0.76, 1.0, vFadeD);');
  };
  mat.customProgramCacheKey = () => 'farfade';
  return mat;
}

/** Notas instanciadas: transparência por instância (aFade) e brilho próprio na cor da instância. */
function withInstanceFade(mat, glow) {
  mat.transparent = true;
  const uGlow = { value: glow };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = uGlow;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvFade = aFade;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;\nuniform float uGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n\ttotalEmissiveRadiance += vColor.rgb * uGlow;\n#endif')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n\tgl_FragColor.a *= vFade;');
  };
  mat.customProgramCacheKey = () => 'instfade';
  return mat;
}

// ------------------------------------------------------------ shaders
const BOARD_VS = /* glsl */ `
varying vec3 vP;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vP = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BOARD_FS = /* glsl */ `
uniform float uL, uZ, uPulse, uPower, uElim, uFog, uTime, uMirror;
uniform vec3 uLaneCol[5];
uniform float uLaneGlow[5];
uniform float uBeat[${MAX_BEATS}];
uniform float uBar[${MAX_BEATS}];
uniform vec3 uNear, uFar, uPNear, uPFar, uAccent;
varying vec3 vP;
void main() {
  float d = -vP.z / uZ;
  float lp = vP.x + uL * 0.5;
  float li = clamp(floor(lp), 0.0, uL - 1.0);
  float ci = uMirror > 0.5 ? uL - 1.0 - li : li;
  vec3 lc = uLaneCol[0];
  float lg = uLaneGlow[0];
  for (int i = 1; i < 5; i++) {
    if (float(i) == ci) { lc = uLaneCol[i]; lg = uLaneGlow[i]; }
  }
  float dd = clamp(d, -0.05, 1.0);
  vec3 col = mix(mix(uNear, uFar, smoothstep(-0.05, 1.0, dd)), mix(uPNear, uPFar, smoothstep(-0.05, 1.0, dd)), uPower);
  col += lc * (0.005 + 0.012 * (1.0 - dd));
  // sulcos entre as cores
  float fr = fract(lp);
  float aa = fwidth(lp);
  float inner = step(0.5, lp) * step(lp, uL - 0.5);
  float edge = min(fr, 1.0 - fr);
  col *= 1.0 - 0.6 * (1.0 - smoothstep(0.012, 0.012 + aa * 1.5, edge)) * inner;
  col += vec3(0.02) * (1.0 - smoothstep(0.0, 0.01 + aa, abs(fr - 0.03))) * inner;
  // verniz: reflexo diagonal das luzes do palco
  float gl = (vP.x * 0.16 - dd * 1.3 + 0.3) * 5.0;
  col += vec3(0.03, 0.02, 0.035) * exp(-gl * gl) * (1.0 - dd);
  // luz da cor quando o botão é apertado ou acerta
  float across = 1.0 - pow(abs(fr - 0.5) * 2.0, 2.0) * 0.6;
  col += lc * lg * 0.45 * exp(-max(dd, 0.0) * 4.5) * across;
  // trastes (batidas): fio claro com sombra logo à frente
  float zw = fwidth(d);
  for (int i = 0; i < ${MAX_BEATS}; i++) {
    float bd = uBeat[i];
    if (bd < -0.5) continue;
    float w = mix(0.0003, 0.0006, uBar[i]);
    float x = d - bd;
    float fade = clamp((1.0 - bd) * 3.0, 0.0, 1.0);
    float line = 1.0 - smoothstep(w, w + zw * 1.5, abs(x));
    float sh = smoothstep(-4.0 * w - zw, -4.0 * w, x) * (1.0 - smoothstep(-w - zw, -w, x));
    col *= 1.0 - 0.4 * sh * fade;
    col += mix(vec3(0.05), vec3(0.32, 0.22, 0.3), uBar[i]) * line * fade;
  }
  // bandeja dos botões, um pouco mais escura, e o fio de neon da linha de acerto
  float sz = abs(vP.z);
  col *= 1.0 - 0.35 * (1.0 - smoothstep(0.36, 0.46, sz));
  col += uAccent * (0.2 + 0.6 * uPulse) * exp(-sz * 14.0) * 0.55;
  col += vec3(1.0) * (1.0 - smoothstep(0.014, 0.014 + fwidth(vP.z) * 1.5, sz)) * (0.45 + 0.5 * uPulse);
  // eliminado: pista avermelhada
  col = mix(col, col * vec3(1.2, 0.25, 0.3) + vec3(0.1, 0.0, 0.015), uElim * 0.85);
  // Névoa (ataque)
  if (uFog > 0.0) {
    float n = sin(vP.x * 1.7 + uTime * 0.8) * sin(vP.z * 0.35 - uTime * 0.6) * 0.5 + 0.5;
    float band = smoothstep(0.55, 0.12, dd) * smoothstep(-0.08, 0.04, dd);
    col = mix(col, vec3(0.32, 0.3, 0.4), uFog * band * (0.5 + 0.3 * n));
  }
  gl_FragColor = vec4(col, 1.0 - smoothstep(0.76, 1.0, d));
}`;

const TAIL_VS = /* glsl */ `
attribute float aSide;
attribute float aD;
varying float vSide;
varying float vD;
void main() {
  vSide = aSide;
  vD = aD;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const TAIL_FS = /* glsl */ `
uniform vec3 uColor;
uniform float uHeld, uMissed, uAlpha;
varying float vSide;
varying float vD;
void main() {
  float s = min(abs(vSide), 1.0);
  float core = exp(-s * s * 28.0);
  float body = 1.0 - smoothstep(0.55, 1.0, s);
  vec3 c = uColor * body * (0.7 + 1.6 * uHeld) + vec3(1.0) * core * (0.35 + 2.2 * uHeld) * (1.0 - uMissed);
  float a = max(body * 0.88, core) * uAlpha * (1.0 - smoothstep(0.8, 1.0, vD));
  gl_FragColor = vec4(c, a);
}`;

const DECAL_VS = /* glsl */ `
attribute float aFade;
varying vec2 vUv;
varying float vFade;
varying vec3 vCol;
void main() {
  vUv = uv;
  vFade = aFade;
  vCol = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR
  vCol = instanceColor;
  #endif
  vec4 p = vec4(position, 1.0);
  #ifdef USE_INSTANCING
  p = instanceMatrix * p;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * p;
}`;

const GLOW_FS = /* glsl */ `
varying vec2 vUv;
varying float vFade;
varying vec3 vCol;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float a = pow(max(0.0, 1.0 - r), 2.2);
  gl_FragColor = vec4(vCol * a * vFade, 1.0);
}`;

const SHADOW_FS = /* glsl */ `
varying vec2 vUv;
varying float vFade;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  gl_FragColor = vec4(0.0, 0.0, 0.0, pow(max(0.0, 1.0 - r), 1.4) * 0.6 * vFade);
}`;

const BEAM_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const BEAM_FS = /* glsl */ `
uniform vec3 uColor;
uniform float uK;
varying vec2 vUv;
void main() {
  float across = max(0.0, 1.0 - pow(min(abs(vUv.x - 0.5) * 2.0, 1.0), 2.0));
  float up = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.8);
  gl_FragColor = vec4(uColor * across * up * uK, 1.0);
}`;

const CONE_VS = /* glsl */ `
varying float vAlong;
varying float vFacing;
void main() {
  vAlong = -position.y;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vFacing = abs(dot(n, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;

const CONE_FS = /* glsl */ `
uniform vec3 uColor;
uniform float uK;
varying float vAlong;
varying float vFacing;
void main() {
  float a = pow(clamp(1.0 - vAlong, 0.0, 1.0), 1.3) * pow(clamp(vFacing, 0.0, 1.0), 1.6);
  gl_FragColor = vec4(uColor * a * uK, 1.0);
}`;

const FLOOR_VS = /* glsl */ `
varying vec3 vW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FLOOR_FS = /* glsl */ `
uniform float uScroll, uPulse;
uniform vec3 uGrid, uCam;
uniform vec4 uPool[8];
uniform vec3 uPoolCol[8];
varying vec3 vW;
void main() {
  float cell = 3.0;
  vec2 g = vec2(vW.x / cell, (vW.z - uScroll * cell) / cell);
  vec2 gw = fwidth(g);
  vec2 l = 1.0 - smoothstep(vec2(0.0), gw * 1.5 + 0.02, abs(fract(g - 0.5) - 0.5));
  float line = max(l.x, l.y);
  float dist = length(vW.xz - uCam.xz);
  float fade = exp(-dist * 0.018) * smoothstep(0.0, 0.6, 1.0 / max(gw.y * 8.0, 0.0001));
  vec3 c = mix(vec3(0.018, 0.008, 0.03), vec3(0.006, 0.003, 0.012), smoothstep(10.0, 140.0, dist));
  c += uGrid * line * fade * (0.5 + 0.6 * uPulse);
  for (int i = 0; i < 8; i++) {
    vec2 dp = vW.xz - uPool[i].xz;
    c += uPoolCol[i] * exp(-dot(dp, dp) / max(uPool[i].w, 0.01)) * uPool[i].y;
  }
  gl_FragColor = vec4(c, 1.0);
}`;

const WALL_FS = /* glsl */ `
uniform vec3 uGlow;
uniform float uPulse;
varying vec3 vW;
void main() {
  float h = vW.y;
  vec3 c = mix(vec3(0.03, 0.012, 0.06), vec3(0.004, 0.002, 0.01), smoothstep(0.0, 45.0, h));
  c += uGlow * exp(-h * 0.25) * (0.8 + 0.4 * uPulse);
  gl_FragColor = vec4(c, 1.0);
}`;

const SCREEN_VS = BEAM_VS;
const SCREEN_FS = /* glsl */ `
uniform float uTime, uPulse, uBeat, uPower;
uniform vec3 uA, uB;
varying vec2 vUv;
float hash(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  vec3 base = mix(uA, uB, vUv.x) * (0.12 + 0.1 * uPulse);
  // equalizador: barras que pulam na batida
  float bars = 28.0;
  float bi = floor(vUv.x * bars);
  float bx = fract(vUv.x * bars);
  float beat = floor(uBeat);
  float h = mix(hash(bi + beat * 13.1), hash(bi + (beat + 1.0) * 13.1), fract(uBeat)) * (0.35 + 0.65 * uPulse);
  h = mix(h, 0.15 + 0.7 * abs(sin(bi * 0.5 + uTime * 0.7)), 0.35);
  float on = step(vUv.y * 1.15, h) * step(0.12, bx) * step(bx, 0.88);
  float seg = step(0.3, fract(vUv.y * 22.0));
  vec3 c = base + mix(uA, uB, vUv.y + 0.2) * on * seg * (0.5 + 0.7 * uPulse);
  // linhas de varredura
  c *= 0.75 + 0.25 * step(0.5, fract(vUv.y * 90.0));
  // borda
  float e = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  c += (uA + uB) * 0.4 * (1.0 - smoothstep(0.0, 0.01, e));
  gl_FragColor = vec4(c, 1.0);
}`;

const DUST_VS = /* glsl */ `
uniform float uTime, uSize;
attribute float aSeed;
varying float vA;
void main() {
  vec3 p = position;
  p.y = mod(p.y + uTime * (0.25 + aSeed * 0.6), 26.0);
  p.x += sin(uTime * 0.3 + aSeed * 30.0) * 0.8;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uSize * (0.6 + aSeed) * (30.0 / -mv.z);
  vA = (0.35 + 0.65 * aSeed) * (0.6 + 0.4 * sin(uTime * 2.0 + aSeed * 50.0));
  gl_Position = projectionMatrix * mv;
}`;

const DUST_FS = /* glsl */ `
uniform vec3 uColor;
varying float vA;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(uColor * pow(max(0.0, 1.0 - r), 2.0) * vA, 1.0);
}`;

const additive = (uniforms, vs, fs, extra = {}) =>
  new T.ShaderMaterial({ uniforms, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, blending: T.AdditiveBlending, ...extra });

// ------------------------------------------------------------ cena
export class Stage3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.ok = false;
    const r = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
    this.renderer = r;
    r.toneMapping = T.NeutralToneMapping;
    r.toneMappingExposure = 1.0;
    r.setClearColor(0x030107, 1);
    this.glowTex = glowTexture();
    this.quality = 1; // multiplica a resolução; cai sozinho se o aparelho não der conta
    this.frameTimes = [];
    this.lastFrame = 0;
    this.adaptAt = 0;
    this.lanes = 0;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ok = false;
    });

    this.buildStage();
    this.boardScene = new T.Scene();
    this.boardCam = new T.PerspectiveCamera(FOV, 1, 0.1, 400);
    this.uZ = { value: 30 };
    // reflexos de metal: um "estúdio" virtual para os trilhos, aros e botões
    const pm = new T.PMREMGenerator(r);
    this.boardScene.environment = pm.fromScene(new T.RoomEnvironment(), 0.04).texture;
    this.boardScene.environmentIntensity = 0.35;
    this.stageScene.environment = this.boardScene.environment;
    this.stageScene.environmentIntensity = 0.12;
    pm.dispose();
    const hemi = new T.HemisphereLight(0x9a7bd0, 0x12081c, 0.6);
    const key = new T.DirectionalLight(0xffe8f4, 1.0);
    key.position.set(-2, 8, 6);
    this.boardScene.add(hemi, key);
    this.laneLights = LANE_COLORS.map((hex) => {
      const l = new T.PointLight(hex, 0, 4.5, 2);
      this.boardScene.add(l);
      return l;
    });

    // pós-processamento: as duas cenas, bloom e saída (tons + sRGB)
    const rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4 });
    this.composer = new T.EffectComposer(r, rt);
    this.stagePass = new T.RenderPass(this.stageScene, this.stageCam);
    this.boardPass = new T.RenderPass(this.boardScene, this.boardCam);
    this.boardPass.clear = false;
    this.boardPass.clearDepth = true;
    this.bloom = new T.UnrealBloomPass(new T.Vector2(256, 256), 0.55, 0.45, 0.82);
    this.composer.addPass(this.stagePass);
    this.composer.addPass(this.boardPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new T.OutputPass());
    this.ok = true;
  }

  show(on) {
    this.canvas.style.display = on ? 'block' : 'none';
    // não mede o desempenho logo no começo (compilação de shaders, música carregando)
    if (on) {
      this.adaptAt = performance.now() + 3000;
      this.frameTimes.length = 0;
    }
  }

  // ---------------------------------------------------------- palco
  buildStage() {
    const s = new T.Scene();
    this.stageScene = s;
    this.stageCam = new T.PerspectiveCamera(FOV, 1, 0.5, 600);
    this.stageCam.position.set(0, 2.6, 14);

    // chão com grade de neon que anda na batida, e as poças de luz dos holofotes
    this.floorU = {
      uScroll: { value: 0 }, uPulse: { value: 0 }, uGrid: { value: C('#ff2e63', 0.55) }, uCam: { value: new T.Vector3(0, 0, 14) },
      uPool: { value: Array.from({ length: 8 }, () => new T.Vector4()) }, uPoolCol: { value: Array.from({ length: 8 }, () => new T.Color()) },
    };
    const floor = new T.Mesh(new T.PlaneGeometry(400, 400), new T.ShaderMaterial({ uniforms: this.floorU, vertexShader: FLOOR_VS, fragmentShader: FLOOR_FS }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = -150;
    s.add(floor);

    // parede do fundo, com o brilho do horizonte
    this.wallU = { uGlow: { value: C('#ff2e63', 0.5) }, uPulse: { value: 0 } };
    const wall = new T.Mesh(new T.PlaneGeometry(500, 160), new T.ShaderMaterial({ uniforms: this.wallU, vertexShader: FLOOR_VS, fragmentShader: WALL_FS }));
    wall.position.set(0, 80, -110);
    s.add(wall);

    // telão de LED com equalizador
    this.screenU = { uTime: { value: 0 }, uPulse: { value: 0 }, uBeat: { value: 0 }, uPower: { value: 0 }, uA: { value: C('#ff2e63') }, uB: { value: C('#a855f7') } };
    const screen = new T.Mesh(new T.PlaneGeometry(100, 30), new T.ShaderMaterial({ uniforms: this.screenU, vertexShader: SCREEN_VS, fragmentShader: SCREEN_FS }));
    screen.position.set(0, STAGE.top + 16.5, STAGE.back - 3);
    this.screen = screen;
    s.add(screen);

    // iluminação: refletores no fundo do palco jogando fachos para cima (atrás da banda), e fachos que descem de fora da tela.
    // Nada pendurado no alto: a pista sai do fundo do palco, não de uma estrutura.
    this.beams = [];
    const cone = new T.ConeGeometry(1, 1, 32, 1, true);
    cone.translate(0, -0.5, 0); // ponta na origem, abre para -y
    const metal = new T.MeshStandardMaterial({ color: 0x2c2438, roughness: 0.45, metalness: 0.8 });
    const baseGeo = new T.BoxGeometry(2.4, 1, 2.4);
    const headGeo = new T.CylinderGeometry(0.8, 0.9, 1.2, 20);
    const lensGeo = new T.SphereGeometry(0.62, 16, 12);
    const UP = [-0.62, -0.24, 0.24, 0.62]; // posição dos refletores de chão (fração da metade da largura visível)
    const DOWN = [-0.88, -0.5, 0.5, 0.88]; // fachos que vêm de cima
    for (let k = 0; k < 8; k++) {
      const up = k < 4;
      const u = { uColor: { value: new T.Color() }, uK: { value: 0.1 } };
      const beam = new T.Mesh(cone, additive(u, CONE_VS, CONE_FS, { side: T.DoubleSide }));
      beam.scale.set(up ? 4.6 : 6, up ? 85 : 95, up ? 4.6 : 6);
      const pivot = new T.Group();
      pivot.add(beam);
      s.add(pivot);
      const b = { pivot, u, up, fx: up ? UP[k] : DOWN[k - 4], z: up ? STAGE.back + 3 : -26, lens: null, fixture: null };
      if (up) {
        const fixture = new T.Group();
        const base = new T.Mesh(baseGeo, metal);
        base.position.y = 0.5;
        const head = new T.Mesh(headGeo, metal);
        head.position.y = 1.6;
        const lens = new T.Mesh(lensGeo, new T.MeshBasicMaterial({ color: 0xffffff }));
        lens.position.y = 2.25;
        fixture.add(base, head, lens);
        fixture.position.set(0, STAGE.top, b.z);
        s.add(fixture);
        pivot.position.set(0, STAGE.top + 2.3, b.z);
        b.lens = lens;
        b.fixture = fixture;
      }
      this.beams.push(b);
    }
    s.add(new T.AmbientLight(0x2a1640, 0.6));
    // o show: palco, banda, plateia perto do palco, fumaça e faíscas
    this.venue = new Venue(s, this.glowTex, { uPool: this.floorU.uPool, uPoolCol: this.floorU.uPoolCol });

    // poeira no ar
    const N = 420;
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 90;
      pos[i * 3 + 1] = Math.random() * 26;
      pos[i * 3 + 2] = -70 + Math.random() * 78;
      seed[i] = Math.random();
    }
    const dg = new T.BufferGeometry();
    dg.setAttribute('position', new T.BufferAttribute(pos, 3));
    dg.setAttribute('aSeed', new T.BufferAttribute(seed, 1));
    this.dustU = { uTime: { value: 0 }, uSize: { value: 6 }, uColor: { value: C('#ffb3d9', 0.9) } };
    const dust = new T.Points(dg, additive(this.dustU, DUST_VS, DUST_FS));
    dust.frustumCulled = false;
    s.add(dust);
  }

  // ---------------------------------------------------------- pista
  buildBoard(L, Z) {
    if (this.board) {
      this.boardScene.remove(this.board);
      this.board.traverse((o) => {
        o.geometry?.dispose();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of mats) m.dispose();
      });
    }
    const g = new T.Group();
    this.board = g;
    this.lanes = L;
    this.Z = Z;
    this.uZ.value = Z;
    const BW = L * 1.05;
    const zN = -BOTTOM_D * Z; // ponta de perto da pista (abaixo da linha de acerto)
    const len = zN + Z;
    const zc = (zN - Z) / 2;
    const rail = 0.15;
    const thick = 0.3;

    // superfície
    this.boardU = {
      uL: { value: L }, uZ: { value: Z }, uPulse: { value: 0 }, uPower: { value: 0 }, uElim: { value: 0 }, uFog: { value: 0 }, uTime: { value: 0 }, uMirror: { value: 0 },
      uLaneCol: { value: LANE_COLORS.map((h) => C(h)) }, uLaneGlow: { value: [0, 0, 0, 0, 0] },
      uBeat: { value: new Array(MAX_BEATS).fill(-1) }, uBar: { value: new Array(MAX_BEATS).fill(0) },
      uNear: { value: C('#2a1a42') }, uFar: { value: C('#0d0817') }, uPNear: { value: C('#4c1778') }, uPFar: { value: C('#1c0a33') }, uAccent: { value: C('#ff3d7f', 1.4) },
    };
    const top = new T.Mesh(new T.PlaneGeometry(BW, len), new T.ShaderMaterial({ uniforms: this.boardU, vertexShader: BOARD_VS, fragmentShader: BOARD_FS, transparent: true }));
    top.rotation.x = -Math.PI / 2;
    top.position.z = zc;
    top.renderOrder = 0;
    g.add(top);

    // corpo do tabuleiro (a frente aparece embaixo da linha de acerto)
    const body = new T.Mesh(new T.BoxGeometry(BW + rail * 2, thick, len), withFarFade(new T.MeshStandardMaterial({ color: 0x2b1f3d, roughness: 0.45, metalness: 0.6 }), this.uZ));
    body.position.set(0, -thick / 2 - 0.002, zc);
    g.add(body);
    // luzinhas na frente, uma por cor
    this.leds = [];
    for (let l = 0; l < L; l++) {
      const m = new T.Mesh(new T.BoxGeometry(0.42, 0.05, 0.02), new T.MeshBasicMaterial({ color: C(LANE_COLORS[l], 0.25) }));
      m.position.set(l + 0.5 - L / 2, -thick * 0.5, zN + 0.012);
      g.add(m);
      this.leds.push(m);
    }

    // trilhos cromados com fita de neon
    this.railMat = withFarFade(new T.MeshStandardMaterial({ color: 0xb7a8d4, roughness: 0.42, metalness: 1, envMapIntensity: 0.45 }), this.uZ);
    this.neonMats = [];
    for (const sgn of [-1, 1]) {
      const rm = new T.Mesh(new T.BoxGeometry(rail, 0.16, len), this.railMat);
      rm.position.set(sgn * (BW / 2 + rail / 2), 0.08 - 0.002, zc);
      g.add(rm);
      const ng = new T.BoxGeometry(0.045, 0.05, len);
      const colors = [];
      const p = ng.attributes.position;
      const near = C('#ff3d7f');
      const far = C('#a855f7');
      for (let i = 0; i < p.count; i++) {
        const k = (p.getZ(i) + len / 2) / len; // 1 perto, 0 longe
        const cc = far.clone().lerp(near, k);
        colors.push(cc.r, cc.g, cc.b);
      }
      ng.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
      const nm = withFarFade(new T.MeshBasicMaterial({ vertexColors: true, color: new T.Color(2.6, 2.6, 2.6) }), this.uZ);
      this.neonMats.push(nm);
      const neon = new T.Mesh(ng, nm);
      neon.position.set(sgn * (BW / 2 - 0.01), 0.03, zc);
      g.add(neon);
    }

    // botões: carcaça de metal, anel colorido e copo que acende
    this.buttons = [];
    const housingGeo = new T.CylinderGeometry(0.43, 0.45, 0.16, 48);
    const ringGeo = new T.TorusGeometry(0.33, 0.07, 18, 56);
    const cupGeo = new T.CylinderGeometry(0.25, 0.23, 0.04, 40);
    const housingMat = new T.MeshStandardMaterial({ color: 0x2c2438, roughness: 0.32, metalness: 0.85 });
    for (let l = 0; l < L; l++) {
      const col = C(LANE_COLORS[l]);
      const grp = new T.Group();
      const housing = new T.Mesh(housingGeo, housingMat);
      housing.position.y = 0.08;
      const cap = new T.Group();
      const ringMat = new T.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.18, roughness: 0.28, metalness: 0.35 });
      const ring = new T.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      const cupMat = new T.MeshStandardMaterial({ color: 0x07040b, emissive: col, emissiveIntensity: 0, roughness: 0.2, metalness: 0.2 });
      const cup = new T.Mesh(cupGeo, cupMat);
      cup.position.y = -0.02;
      cap.add(ring, cup);
      cap.position.y = 0.17;
      grp.add(housing, cap);
      g.add(grp);
      this.buttons.push({ grp, cap, ringMat, cupMat, col });
    }

    // notas: corpo, aro prateado e miolo, instanciados (3 desenhos para todas as notas)
    this.fadeAttr = new T.InstancedBufferAttribute(new Float32Array(MAX_GEMS), 1);
    this.fadeAttr.setUsage(T.DynamicDrawUsage);
    const lathe = new T.LatheGeometry(
      [[0, 0], [0.43, 0], [0.47, 0.035], [0.47, 0.11], [0.44, 0.15], [0.3, 0.155], [0, 0.155]].map(([x, y]) => new T.Vector2(x, y)),
      48,
    );
    const rimGeo = new T.TorusGeometry(0.28, 0.028, 10, 48);
    rimGeo.rotateX(-Math.PI / 2);
    rimGeo.translate(0, 0.158, 0);
    const coreGeo = new T.CylinderGeometry(0.135, 0.135, 0.02, 32);
    coreGeo.translate(0, 0.158, 0);
    for (const geo of [lathe, rimGeo, coreGeo]) geo.setAttribute('aFade', this.fadeAttr);
    const mk = (geo, mat) => {
      const m = new T.InstancedMesh(geo, mat, MAX_GEMS);
      m.instanceMatrix.setUsage(T.DynamicDrawUsage);
      m.instanceColor = new T.InstancedBufferAttribute(new Float32Array(MAX_GEMS * 3), 3);
      m.instanceColor.setUsage(T.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      g.add(m);
      return m;
    };
    this.gemBody = mk(lathe, withInstanceFade(new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.15 }), 0.08));
    this.gemRim = mk(rimGeo, withInstanceFade(new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15, metalness: 1 }), 0));
    this.gemCore = mk(coreGeo, withInstanceFade(new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0.3 }), 0.9));

    // sombra embaixo das notas e brilho colorido no tabuleiro (decalques instanciados)
    const decal = new T.PlaneGeometry(1, 1);
    decal.rotateX(-Math.PI / 2);
    const decalFade = new T.InstancedBufferAttribute(new Float32Array(MAX_GEMS * 2), 1);
    decalFade.setUsage(T.DynamicDrawUsage);
    const shadowGeo = decal.clone();
    shadowGeo.setAttribute('aFade', this.fadeAttr);
    const glowGeo = decal.clone();
    glowGeo.setAttribute('aFade', decalFade);
    this.glowFade = decalFade;
    this.gemShadow = new T.InstancedMesh(shadowGeo, new T.ShaderMaterial({ vertexShader: DECAL_VS, fragmentShader: SHADOW_FS, transparent: true, depthWrite: false }), MAX_GEMS);
    this.gemGlow = new T.InstancedMesh(glowGeo, additive({}, DECAL_VS, GLOW_FS), MAX_GEMS * 2);
    this.gemGlow.instanceColor = new T.InstancedBufferAttribute(new Float32Array(MAX_GEMS * 6), 3);
    for (const m of [this.gemShadow, this.gemGlow]) {
      m.instanceMatrix.setUsage(T.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      m.renderOrder = 1;
      g.add(m);
    }

    // caudas (notas longas): fitas que se redesenham a cada quadro
    this.tails = [];
    const SEG = 24;
    for (let i = 0; i < MAX_TAILS; i++) {
      const geo = new T.BufferGeometry();
      const pos = new Float32Array((SEG + 1) * 2 * 3);
      const side = new Float32Array((SEG + 1) * 2);
      const dd = new Float32Array((SEG + 1) * 2);
      const idx = [];
      for (let k = 0; k <= SEG; k++) {
        side[k * 2] = -1;
        side[k * 2 + 1] = 1;
        if (k < SEG) idx.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2);
      }
      geo.setAttribute('position', new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage));
      geo.setAttribute('aSide', new T.BufferAttribute(side, 1));
      geo.setAttribute('aD', new T.BufferAttribute(dd, 1).setUsage(T.DynamicDrawUsage));
      geo.setIndex(idx);
      const u = { uColor: { value: new T.Color() }, uHeld: { value: 0 }, uMissed: { value: 0 }, uAlpha: { value: 1 } };
      const mesh = new T.Mesh(geo, new T.ShaderMaterial({ uniforms: u, vertexShader: TAIL_VS, fragmentShader: TAIL_FS, transparent: true, depthWrite: false, side: T.DoubleSide }));
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 2;
      g.add(mesh);
      this.tails.push({ mesh, u, pos, dd, SEG });
    }

    // efeitos de acerto por cor: feixe de luz, onda no chão e clarão
    this.fx = [];
    const beamGeo = new T.PlaneGeometry(1, 1);
    beamGeo.translate(0, 0.5, 0);
    const ringFxGeo = new T.RingGeometry(0.42, 0.5, 56);
    ringFxGeo.rotateX(-Math.PI / 2);
    for (let l = 0; l < L; l++) {
      const col = C(LANE_COLORS[l]);
      const bu = { uColor: { value: col.clone().multiplyScalar(2) }, uK: { value: 0 } };
      const beam = new T.Mesh(beamGeo, additive(bu, BEAM_VS, BEAM_FS, { side: T.DoubleSide }));
      beam.renderOrder = 3;
      const ringMat = new T.MeshBasicMaterial({ color: col.clone().multiplyScalar(1.1), transparent: true, blending: T.AdditiveBlending, depthWrite: false });
      const ring = new T.Mesh(ringFxGeo, ringMat);
      ring.position.y = 0.03;
      ring.renderOrder = 3;
      const flare = new T.Sprite(new T.SpriteMaterial({ map: this.glowTex, color: col.clone().multiplyScalar(1.3), blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
      flare.renderOrder = 4;
      const core = new T.Sprite(new T.SpriteMaterial({ map: this.glowTex, color: new T.Color(1.8, 1.8, 1.8), blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
      core.renderOrder = 4;
      g.add(beam, ring, flare, core);
      this.fx.push({ beam, bu, ring, ringMat, flare, core });
    }
    this.boardScene.add(g);
  }

  /**
   * Ajusta câmeras e pista ao tamanho da tela. view: a vista 2D da sua pista (makeView); horizon: altura (px) do
   * horizonte do palco.
   */
  fit({ W, H, dpr, view, horizon }) {
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    this.view = view;
    this._horizon = horizon;
    const r = this.renderer;
    // resolução: no máximo 1,5x (em tela retina o bloom e o antisserrilhamento custam caro); cai se o aparelho sofrer
    const pr = Math.min(dpr, 1.5) * this.quality;
    const samples = pr >= 1.25 ? 2 : 4;
    const c1 = this.composer.renderTarget1;
    if (c1.samples !== samples) {
      for (const t of [c1, this.composer.renderTarget2]) {
        t.samples = samples;
        t.dispose();
      }
    }
    r.setPixelRatio(pr);
    r.setSize(W, H, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(W, H);
    // câmera da pista: reproduz a projeção da vista 2D (mesma linha de acerto, mesma largura, mesma perspectiva)
    const f = H / 2 / Math.tan(((FOV / 2) * Math.PI) / 180);
    const t = (H / 2 - view.horizonY) / f;
    const A = (f * Math.sqrt(1 + t * t)) / view.laneW;
    const h = ((view.strikeY - view.horizonY) * A) / (f * (1 + t * t));
    const c = A - t * h;
    const Z = view.K * A;
    const cam = this.boardCam;
    cam.aspect = W / H;
    cam.fov = FOV;
    cam.position.set(0, h, c);
    cam.rotation.set(-Math.atan(t), 0, 0);
    cam.updateProjectionMatrix();
    this.camBase = { h, c, pitch: -Math.atan(t) };
    if (view.lanes !== this.lanes || Math.abs((this.Z || 0) - Z) > 1e-3) this.buildBoard(view.lanes, Z);
    for (let l = 0; l < view.lanes; l++) {
      const x = l + 0.5 - view.lanes / 2;
      this.laneLights[l].position.set(x, 0.7, 0.3);
    }
    for (let l = view.lanes; l < 5; l++) this.laneLights[l].intensity = 0;
    // câmera do palco: horizonte na altura pedida
    const sc = this.stageCam;
    // tela estreita (celular em pé): câmera mais afastada, para a banda caber
    const narrow = W < 760 || H < 480;
    // um pouco acima das cabeças da plateia: ela ocupa o chão até a frente sem tapar a banda
    sc.position.set(0, 8, narrow ? 30 : 14);
    this.floorU.uCam.value.copy(sc.position);
    this.venue.setCamera(sc.position.z);
    sc.aspect = W / H;
    sc.rotation.set(-Math.atan((H / 2 - horizon) / f), 0, 0);
    sc.updateProjectionMatrix();
    // telão menor em tela estreita (celular em pé), senão ele toma o fundo todo
    this.screen.scale.setScalar(Math.min(1, Math.max(0.5, (W / H) / 1.4)));
    // refletores espalhados pela largura visível; os fachos de cima nascem logo acima da borda da tela (fora dela)
    const tanHalf = Math.tan(((FOV / 2) * Math.PI) / 180);
    const topAng = ((FOV / 2) * Math.PI) / 180 + sc.rotation.x;
    for (const b of this.beams) {
      const dist = sc.position.z - b.z;
      const x = b.fx * tanHalf * (W / H) * dist;
      b.pivot.position.x = x;
      if (b.fixture) b.fixture.position.x = x;
      else b.pivot.position.set(x, sc.position.y + Math.tan(topAng) * dist + 8, b.z);
    }
    // a banda fica dos lados da pista: mede quanto da largura a pista cobre na altura dos pés dos músicos
    sc.updateMatrixWorld();
    const feet = new T.Vector3(0, STAGE.top, -53).project(sc);
    const fy = ((1 - feet.y) / 2) * H;
    const sTop = 1 / (1 + view.K);
    const s = Math.max(sTop, Math.min(1, (fy - view.horizonY) / (view.strikeY - view.horizonY)));
    const half = ((view.width * s) / 2) * 1.05 + view.laneW * 0.15 * s;
    this.venue.layout({ halfW: (z) => tanHalf * (W / H) * (sc.position.z - z), clear: half / (W / 2), narrow });
  }

  /** Compila os shaders antes da partida, para não travar na contagem. */
  warmup() {
    try {
      if (!this.board) this.buildBoard(5, 30);
      this.renderer.compile(this.stageScene, this.stageCam);
      this.renderer.compile(this.boardScene, this.boardCam);
    } catch {
      /* compila na primeira vez que desenhar */
    }
  }

  laneX(l, mirror) {
    const L = this.lanes;
    return (mirror ? L - 1 - l : l) + 0.5 - L / 2;
  }

  /** Desenha um quadro. f: estado da partida (veja game.js). */
  render(f) {
    if (!this.ok || !this.board) return;
    const now = f.now;
    this.adapt(now);
    const L = this.lanes;
    const Z = this.Z;
    const pulse = beatPulse(f.t, f.beatDur, f.beats);
    const U = this.boardU;

    // câmera: Tremor (ataque) e o tranco do Poder Vilão
    const cam = this.boardCam;
    const base = this.camBase;
    cam.position.set(0, base.h, base.c);
    cam.rotation.set(base.pitch, 0, 0);
    if (f.tremor) {
      cam.position.x += Math.sin(now * 0.05) * 0.12;
      cam.position.y += Math.cos(now * 0.037) * 0.08;
      cam.rotation.z = Math.sin(now * 0.004) * 0.03;
    }
    const z = f.kick > 0 ? 1 + 0.045 * Math.sin(f.kick * Math.PI) : 1;
    if (z !== this._zoom) {
      cam.zoom = z;
      cam.updateProjectionMatrix();
      this._zoom = z;
    }

    // tabuleiro
    U.uPulse.value = pulse;
    U.uPower.value += ((f.power ? 1 : 0) - U.uPower.value) * 0.15;
    U.uElim.value = f.elim ? 1 : 0;
    U.uFog.value += ((f.fog ? 1 : 0) - U.uFog.value) * 0.1;
    U.uTime.value = now / 1000;
    U.uMirror.value = f.mirror ? 1 : 0;
    U.uAccent.value.set(f.power ? '#e879f9' : '#ff3d7f').multiplyScalar(1.4);
    const neonK = f.power ? 2.6 : 1.7 + pulse * 0.6;
    for (const m of this.neonMats) m.color.setScalar(neonK);
    for (let l = 0; l < L; l++) {
      const age = now - (f.flash?.[l] || -1e9);
      const k = age < 260 ? 1 - age / 260 : 0;
      const pressed = !!f.pressed?.[l];
      const held = (f.holding?.[l] ?? -1) >= 0;
      U.uLaneGlow.value[l] = Math.max(pressed ? 0.12 : 0, k * 0.4, held ? 0.14 : 0);
    }
    // trastes
    const beats = U.uBeat.value;
    const bars = U.uBar.value;
    beats.fill(-1);
    if (f.beats?.length || f.beatDur) {
      const tLo = f.t + BOTTOM_D * f.look;
      const tHi = f.t + f.look;
      let first;
      let last;
      if (f.beats?.length) {
        first = firstAtOrAfter(f.beats, tLo);
        last = firstAtOrAfter(f.beats, tHi) - 1;
      } else {
        first = Math.max(0, Math.ceil(tLo / f.beatDur));
        last = Math.floor(tHi / f.beatDur);
      }
      let n = 0;
      for (let k = first; k <= last && n < MAX_BEATS; k++, n++) {
        const bt = f.beats?.length ? f.beats[k] : k * f.beatDur;
        beats[n] = (bt - f.t) / f.look;
        bars[n] = k % 4 === 0 ? 1 : 0;
      }
    }

    // botões e efeitos de acerto
    for (let l = 0; l < L; l++) {
      const x = this.laneX(l, f.mirror);
      const b = this.buttons[l];
      const pressed = !!f.pressed?.[l];
      const age = now - (f.flash?.[l] || -1e9);
      const k = age < 240 ? 1 - age / 240 : 0;
      const held = (f.holding?.[l] ?? -1) >= 0;
      b.grp.position.x = x;
      b.cap.position.y = pressed ? 0.12 : 0.17;
      b.ringMat.emissiveIntensity = 0.18 + (pressed ? 0.6 : 0) + k * 0.5;
      b.cupMat.emissiveIntensity = (pressed ? 0.7 : 0) + k * 0.5 + (held ? 0.5 : 0);
      this.leds[l].material.color.set(LANE_COLORS[l]).multiplyScalar(pressed || k > 0 ? 1.6 : 0.25);
      this.leds[l].position.x = x;
      const fl = held ? 0.4 + 0.12 * Math.sin(now * 0.04 + l) : 0;
      this.laneLights[l].position.x = x;
      this.laneLights[l].intensity = (pressed ? 0.4 : 0) + k * 1.1 + fl * 0.8;
      const fx = this.fx[l];
      fx.beam.position.set(x, 0.05, 0);
      fx.beam.scale.set(0.34 + 0.16 * k, 1.8 + 0.8 * k, 1);
      fx.bu.uK.value = k * 0.22;
      fx.beam.visible = k > 0;
      fx.ring.position.set(x, 0.03, 0);
      fx.ring.scale.setScalar(1 + (1 - k) * 1.3);
      fx.ringMat.opacity = k * 0.5;
      fx.ring.visible = k > 0;
      const glow = Math.max(k, fl);
      fx.flare.position.set(x, 0.25, 0.05);
      fx.flare.scale.setScalar(0.85 + glow * 0.35);
      fx.flare.material.opacity = glow * 0.32;
      fx.flare.visible = glow > 0.01;
      fx.core.position.set(x, 0.25, 0.08);
      fx.core.scale.setScalar(0.4 + k * 0.2);
      fx.core.material.opacity = Math.max(k, fl) * 0.22;
      fx.core.visible = fx.flare.visible;
    }

    this.updateNotes(f, now);
    this.updateTails(f, now);
    this.updateStage(f, now, pulse);
    this.composer.render();
  }

  updateNotes(f, now) {
    const notes = f.notes;
    const Z = this.Z;
    const t = f.t;
    const look = f.look;
    const i0 = lowerBound(notes, t + BOTTOM_D * look - 0.05);
    const i1 = lowerBound(notes, t + look * 1.02);
    const M = this._m || (this._m = new T.Matrix4());
    const S = this._s || (this._s = new T.Matrix4());
    const col = this._c || (this._c = new T.Color());
    const dark = new T.Color(0.012, 0.008, 0.02);
    const gray = new T.Color(0.12, 0.12, 0.15);
    const purple = C('#a855f7', 1.6);
    const fade = this.fadeAttr.array;
    const gfade = this.glowFade.array;
    let n = 0;
    let gn = 0;
    for (let i = i0; i < i1 && n < MAX_GEMS; i++) {
      const note = notes[i];
      const st = f.states[i];
      if (st === 1) continue;
      const d = (note.t - t) / look;
      if (d > 1.02 || d < BOTTOM_D) continue;
      let a = Math.min(1, (1.02 - d) / 0.16);
      if (f.fog) a *= Math.max(0, Math.min(1, (d - 0.12) / 0.33));
      if (a <= 0.01) continue;
      const power = note.pp >= 0 && !(f.broken && f.broken.has(note.pp));
      const x = this.laneX(note.lane, f.mirror);
      const z = -d * Z;
      M.makeTranslation(x, 0, z);
      this.gemBody.setMatrixAt(n, M);
      this.gemRim.setMatrixAt(n, M);
      this.gemCore.setMatrixAt(n, M);
      S.makeScale(1.25, 1, 1.25).setPosition(x, 0.004, z + 0.05);
      this.gemShadow.setMatrixAt(n, S);
      if (st === 2) col.copy(gray);
      else if (power) col.setRGB(1, 0.96, 1.05);
      else col.set(LANE_COLORS[note.lane]);
      this.gemBody.setColorAt(n, col);
      this.gemRim.setColorAt(n, st === 2 ? gray : col.setRGB(0.9, 0.88, 0.95));
      this.gemCore.setColorAt(n, st === 2 ? dark : power ? col.set(LANE_COLORS[note.lane]).multiplyScalar(1.6) : dark);
      fade[n] = a * (st === 2 ? 0.7 : 1);
      // brilho da nota no tabuleiro quando chega perto, e halo roxo das notas de Poder Vilão
      if (st === 0 && gn < MAX_GEMS * 2) {
        if (d < 0.6 && !(f.fog && d < 0.45)) {
          S.makeScale(1.7, 1, 1.7).setPosition(x, 0.006, z);
          this.gemGlow.setMatrixAt(gn, S);
          this.gemGlow.setColorAt(gn, col.set(LANE_COLORS[note.lane]));
          gfade[gn++] = 0.55 * (1 - Math.max(0, d) / 0.6) * a;
        }
        if (power && gn < MAX_GEMS * 2) {
          const p = 0.6 + 0.3 * Math.sin(now * 0.012 + i);
          S.makeScale(2.3, 1, 2.3).setPosition(x, 0.008, z);
          this.gemGlow.setMatrixAt(gn, S);
          this.gemGlow.setColorAt(gn, purple);
          gfade[gn++] = p * a;
        }
      }
      n++;
    }
    for (const m of [this.gemBody, this.gemRim, this.gemCore, this.gemShadow]) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.fadeAttr.needsUpdate = true;
    this.gemGlow.count = gn;
    this.gemGlow.instanceMatrix.needsUpdate = true;
    this.gemGlow.instanceColor.needsUpdate = true;
    this.glowFade.needsUpdate = true;
  }

  updateTails(f, now) {
    const notes = f.notes;
    const Z = this.Z;
    const t = f.t;
    const look = f.look;
    const i0 = lowerBound(notes, t + BOTTOM_D * look - maxSustain(notes) - 0.1);
    const i1 = lowerBound(notes, t + look * 1.02);
    let used = 0;
    for (let i = i0; i < i1 && used < MAX_TAILS; i++) {
      const n = notes[i];
      if (!n.dur) continue;
      const st = f.states[i];
      const held = f.holding && f.holding[n.lane] === i;
      if (st === 1 && !held) continue;
      let d0 = held ? 0 : (n.t - t) / look;
      let d1 = (n.t + n.dur - t) / look;
      if (d1 < BOTTOM_D || d0 > 1) continue;
      d0 = Math.max(d0, BOTTOM_D);
      d1 = Math.min(d1, 1);
      const tail = this.tails[used++];
      const x0 = this.laneX(n.lane, f.mirror);
      const w = held ? 0.2 : 0.16;
      const { pos, dd, SEG } = tail;
      for (let k = 0; k <= SEG; k++) {
        const d = d0 + ((d1 - d0) * k) / SEG;
        let x = x0;
        if (held) x += Math.sin(now * 0.025 + k * 1.1) * 0.05;
        const z = -d * Z;
        pos[k * 6] = x - w;
        pos[k * 6 + 1] = 0.05;
        pos[k * 6 + 2] = z;
        pos[k * 6 + 3] = x + w;
        pos[k * 6 + 4] = 0.05;
        pos[k * 6 + 5] = z;
        dd[k * 2] = dd[k * 2 + 1] = d;
      }
      tail.mesh.geometry.attributes.position.needsUpdate = true;
      tail.mesh.geometry.attributes.aD.needsUpdate = true;
      tail.u.uColor.value.set(st === 2 ? '#4a4a58' : LANE_COLORS[n.lane]);
      tail.u.uHeld.value = held ? 1 : 0;
      tail.u.uMissed.value = st === 2 ? 1 : 0;
      tail.u.uAlpha.value = st === 2 ? 0.55 : f.fog && !held ? 0.55 : 0.95;
      tail.mesh.visible = true;
    }
    for (let k = used; k < this.tails.length; k++) this.tails[k].mesh.visible = false;
  }

  updateStage(f, now, pulse) {
    const pa = !!f.power;
    const tm = now / 1000;
    this.floorU.uScroll.value = f.beatPos;
    this.floorU.uPulse.value = pulse;
    this.floorU.uGrid.value.set(pa ? '#c084fc' : '#ff2e63').multiplyScalar(0.38);
    this.wallU.uPulse.value = pulse;
    this.wallU.uGlow.value.set(pa ? '#c026d3' : '#ff2e63').multiplyScalar(0.45);
    this.screenU.uTime.value = tm;
    this.screenU.uPulse.value = pulse;
    this.screenU.uBeat.value = f.beatPos;
    this.screenU.uA.value.set(pa ? '#a855f7' : '#ff2e63');
    this.screenU.uB.value.set(pa ? '#e879f9' : '#a855f7');
    this.dustU.uTime.value = tm;
    this.dustU.uColor.value.set(pa ? '#f0abfc' : '#ffb3d9').multiplyScalar(0.9);
    this.dustU.uSize.value = 6 * Math.min(this.dpr, 1.5) * this.quality;
    const cols = pa
      ? ['#e879f9', '#a855f7', '#a855f7', '#e879f9', '#c026d3', '#f0abfc', '#f0abfc', '#c026d3']
      : ['#ff2e63', '#a855f7', '#a855f7', '#ff2e63', '#7c3aed', '#f43f5e', '#f43f5e', '#7c3aed'];
    const DOWN = this._down || (this._down = new T.Vector3(0, -1, 0));
    const dir = this._dir || (this._dir = new T.Vector3());
    this.beams.forEach((b, k) => {
      if (b.up) {
        // fachos para cima, abrindo em leque e balançando
        const ang = Math.sin(now * 0.0004 + k * 1.7) * 0.5 + b.fx * 0.35;
        dir.set(Math.sin(ang), Math.cos(ang), 0.15 + 0.12 * Math.sin(now * 0.0003 + k * 2.3)).normalize();
      } else {
        // fachos que descem de cima, na direção da plateia
        const ang = Math.sin(now * 0.00033 + k * 1.3) * 0.35 - b.fx * 0.25;
        dir.set(Math.sin(ang) * 0.6, -1, 0.45 + 0.15 * Math.sin(now * 0.00025 + k)).normalize();
      }
      b.pivot.quaternion.setFromUnitVectors(DOWN, dir);
      b.u.uColor.value.set(cols[k]);
      b.u.uK.value = (b.up ? 0.2 : 0.08) + (b.up ? 0.2 : 0.15) * pulse + (pa ? 0.05 : 0);
      if (b.lens) b.lens.material.color.set(cols[k]).multiplyScalar(3 + 3 * pulse);
      // poça de luz no chão: em volta do refletor, ou onde o facho de cima encosta
      const P = this.floorU.uPool.value[k];
      const p = b.pivot.position;
      if (b.up) P.set(0, 0, 0, 1); // em cima do palco: não acende o chão da plateia
      else {
        const s = p.y / -dir.y;
        P.set(p.x + dir.x * s, 0.16 + 0.26 * pulse, p.z + dir.z * s, 14 + s * 0.5);
      }
      this.floorU.uPoolCol.value[k].set(cols[k]);
    });
    this.venue.update(f, now, pulse, f.beatPos, Math.min(this.dpr || 1, 1.5) * this.quality);
  }

  /** Se o aparelho não segura ~45 quadros por segundo, desenha em resolução menor (e, no fim, sem bloom). */
  adapt(now) {
    const dt = now - this.lastFrame;
    this.lastFrame = now;
    if (dt > 0 && dt < 250) this.frameTimes.push(dt);
    if (this.frameTimes.length < 90) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    if (now < this.adaptAt) return;
    if (avg > 22 && this.quality > 0.5) {
      this.quality = Math.max(0.5, this.quality - 0.15);
      this.adaptAt = now + 1500;
      if (this.view) this.fit({ W: this.W, H: this.H, dpr: this.dpr, view: this.view, horizon: this._horizon ?? this.H * 0.47 });
    } else if (avg > 22 && this.bloom.enabled) {
      this.bloom.enabled = false;
    }
  }
}

/** Cria a cena 3D, ou devolve null se o aparelho não tiver WebGL 2. */
export function createStage3D(canvas) {
  try {
    const test = document.createElement('canvas').getContext('webgl2');
    if (!test) return null;
    const s = new Stage3D(canvas);
    return s.ok ? s : null;
  } catch (err) {
    console.warn('Band Hero: modo 3D indisponível', err);
    return null;
  }
}
