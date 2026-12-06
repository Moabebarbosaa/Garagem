// Guitar Villain — o show no fundo do modo 3D: palco, banda (vocal, guitarra, baixo, teclado e bateria), plateia em
// pé perto do palco, fumaça e chuva de faíscas quando alguém ativa o Poder Vilão. Tudo se mexe no ritmo da música.
// Os músicos são bonecos simples (cilindros e esferas) com "ossos" (grupos) que giram a cada quadro.
// Usa só as peças do Three.js que já estão no pacote de public/vendor (veja tools/three-vendor.js).
import * as T from '../vendor/three-0.187.0.min.js';

const PI = Math.PI;
const TAU = PI * 2;
export const STAGE = { front: -49, back: -88, top: 3 }; // palco: frente, fundo e altura do piso
const FRONT_Z = -53; // vocal, guitarra e baixo
const BACK_Z = -68; // teclado e bateria (em cima dos praticáveis)

const C = (hex, k = 1) => new T.Color(hex).multiplyScalar(k);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (x) => {
  x = clamp01(x);
  return x * x * (3 - 2 * x);
};

/** Peça de braço/perna: cilindro com o "pivô" na ponta de cima, pendurado para baixo. */
function limb(len, rTop, rBot, mat, seg = 10) {
  const g = new T.CylinderGeometry(rTop, rBot, len, seg);
  g.translate(0, -len / 2, 0);
  return new T.Mesh(g, mat);
}

function std(color, roughness = 0.7, metalness = 0.05, extra = {}) {
  return new T.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}

/** Teclado visto de cima: teclas brancas e pretas. */
function keysTexture() {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 64;
  const g = cv.getContext('2d');
  g.fillStyle = '#f4f1f8';
  g.fillRect(0, 0, 512, 64);
  const n = 36;
  const w = 512 / n;
  g.strokeStyle = '#9a94a6';
  for (let i = 1; i < n; i++) {
    g.beginPath();
    g.moveTo(i * w, 0);
    g.lineTo(i * w, 64);
    g.stroke();
  }
  g.fillStyle = '#111016';
  for (let i = 0; i < n; i++) if ([0, 1, 3, 4, 5].includes(i % 7)) g.fillRect((i + 0.65) * w, 0, w * 0.7, 38);
  const t = new T.CanvasTexture(cv);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

/** Pele da frente do bumbo: anel colorido, sem marca. */
function drumHeadTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  g.fillStyle = '#1a1020';
  g.fillRect(0, 0, 256, 256);
  const gr = g.createRadialGradient(128, 128, 20, 128, 128, 128);
  gr.addColorStop(0, '#2a1838');
  gr.addColorStop(0.62, '#3d1f55');
  gr.addColorStop(0.7, '#ff2e63');
  gr.addColorStop(0.76, '#a855f7');
  gr.addColorStop(0.82, '#2a1838');
  gr.addColorStop(1, '#120a18');
  g.fillStyle = gr;
  g.beginPath();
  g.arc(128, 128, 126, 0, TAU);
  g.fill();
  // um "V" estilizado de vilão no meio
  g.strokeStyle = '#ffd6e6';
  g.lineWidth = 14;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(84, 92);
  g.lineTo(128, 170);
  g.lineTo(172, 92);
  g.stroke();
  const t = new T.CanvasTexture(cv);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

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
  float a = pow(clamp(1.0 - vAlong, 0.0, 1.0), 0.8) * pow(clamp(vFacing, 0.0, 1.0), 1.4);
  gl_FragColor = vec4(uColor * a * uK, 1.0);
}`;

// plateia: silhuetas instanciadas que pulam na batida (o pulo é feito no shader, sem custo de CPU)
const CROWD_VS = /* glsl */ `
attribute float aPhase;
uniform float uBeat, uEnergy, uArms, uCamZ;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
varying float vNear;
void main() {
  vec3 p = position;
  #ifdef ARMS
  p.y *= uArms;
  #endif
  vec4 wp = vec4(p, 1.0);
  #ifdef USE_INSTANCING
  wp = instanceMatrix * wp;
  #endif
  // quem ficaria colado na câmera (ou atrás dela) não aparece
  float dist = uCamZ - wp.z;
  if (dist < 12.0) wp.y -= 1000.0;
  // pulo na batida; perto da câmera o pulo é menor, senão ocupa a tela
  float j = max(0.0, sin((uBeat + aPhase) * 6.2832));
  wp.y += j * j * (0.15 + 0.9 * uEnergy) * clamp(dist / 35.0, 0.25, 1.0);
  vec4 mv = viewMatrix * modelMatrix * wp;
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vW = wp.xyz;
  vNear = 1.0 - clamp((dist - 12.0) / 34.0, 0.0, 1.0); // 1 colado na câmera, 0 perto do palco
  gl_Position = projectionMatrix * mv;
}`;
const CROWD_FS = /* glsl */ `
uniform vec3 uRim;
uniform float uPulse;
uniform vec4 uPool[8];
uniform vec3 uPoolCol[8];
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
varying float vNear;
void main() {
  // silhueta escura; a luz do palco (de trás e de cima) só contorna cabeça, ombros e braços
  float rim = pow(1.0 - clamp(abs(dot(vN, vV)), 0.0, 1.0), 3.0);
  float top = smoothstep(0.15, 1.0, vN.y);
  float upper = smoothstep(2.4, 4.4, vW.y);
  // perto da câmera: silhueta quase preta, só um fio de luz no alto da cabeça
  vec3 c = vec3(0.007, 0.003, 0.012) + uRim * (rim * 0.45 + top * 0.5) * upper * (0.55 + 0.45 * uPulse) * (1.0 - 0.85 * vNear);
  // os fachos que descem passam pela plateia e acendem cabeças e braços
  for (int i = 0; i < 8; i++) {
    vec2 dp = vW.xz - uPool[i].xz;
    c += uPoolCol[i] * exp(-dot(dp, dp) / max(uPool[i].w, 0.01)) * uPool[i].y * top * upper * 1.2 * (1.0 - vNear);
  }
  gl_FragColor = vec4(c, 1.0);
}`;

// chuva de faíscas (Poder Vilão): cada faísca é calculada no shader a partir do tempo desde o disparo
const PYRO_VS = /* glsl */ `
attribute vec3 aVel;
attribute float aDelay;
attribute float aFx;
uniform float uT, uHalfW, uSize;
varying float vLife;
void main() {
  float t = uT - aDelay;
  if (t < 0.0 || t > 1.3) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vLife = 0.0;
    return;
  }
  vec3 p = vec3(aFx * uHalfW, position.y, position.z) + aVel * t + vec3(0.0, -24.0 * t * t, 0.0);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vLife = 1.0 - t / 1.3;
  gl_PointSize = uSize * (0.5 + vLife) * (40.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const PYRO_FS = /* glsl */ `
uniform vec3 uColor;
varying float vLife;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = pow(max(0.0, 1.0 - r), 2.0) * vLife;
  gl_FragColor = vec4(mix(uColor, vec3(3.0, 2.6, 2.2), vLife * 0.6) * a, 1.0);
}`;

// fita de LED na beirada do palco: pontos de luz correndo
const LIP_VS = /* glsl */ `
varying vec3 vW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const LIP_FS = /* glsl */ `
uniform vec3 uA, uB;
uniform float uTime, uPulse;
varying vec3 vW;
void main() {
  float chase = 0.5 + 0.5 * sin(vW.x * 0.45 - uTime * 7.0);
  vec3 c = mix(uA, uB, 0.5 + 0.5 * sin(vW.x * 0.05 + uTime * 0.6));
  gl_FragColor = vec4(c * (0.35 + 0.9 * chase * chase) * (0.8 + 0.7 * uPulse), 1.0);
}`;

const add = (uniforms, vs, fs, extra = {}) =>
  new T.ShaderMaterial({ uniforms, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, blending: T.AdditiveBlending, ...extra });

// ------------------------------------------------------------ músicos
/** Boneco com ossos: raiz (pés no chão do palco), tronco, cabeça, ombros e cotovelos. */
function person(look, seated = false) {
  const skin = std(look.skin, 0.65);
  const shirt = std(look.shirt, 0.75);
  const pants = std(look.pants, 0.8);
  const hairM = std(look.hair, 0.6);
  const root = new T.Group();
  const hipY = seated ? 3.3 : 4.5;
  if (!seated) {
    for (const sx of [-1, 1]) {
      const leg = limb(hipY - 0.2, 0.42, 0.3, pants);
      leg.position.set(sx * 0.48, hipY, 0);
      leg.rotation.z = sx * 0.06;
      root.add(leg);
      const shoe = new T.Mesh(new T.BoxGeometry(0.62, 0.38, 1.1), std(0x0c0a10, 0.5));
      shoe.position.set(sx * 0.62, 0.19, 0.25);
      root.add(shoe);
    }
  }
  const pelvis = new T.Mesh(new T.CylinderGeometry(0.78, 0.72, 0.9, 12), pants);
  pelvis.position.y = hipY;
  root.add(pelvis);
  const torso = new T.Group();
  torso.position.y = hipY + 0.3;
  root.add(torso);
  const chestG = new T.CylinderGeometry(1.02, 0.76, 3.0, 14);
  chestG.translate(0, 1.5, 0);
  const chest = new T.Mesh(chestG, shirt);
  chest.scale.z = 0.72;
  torso.add(chest);
  const neck = new T.Mesh(new T.CylinderGeometry(0.28, 0.32, 0.55, 10), skin);
  neck.position.y = 3.15;
  torso.add(neck);
  const head = new T.Group();
  head.position.y = 3.35;
  torso.add(head);
  const skull = new T.Mesh(new T.SphereGeometry(0.62, 18, 14), skin);
  skull.position.y = 0.55;
  skull.scale.set(0.95, 1.12, 1);
  head.add(skull);
  const cap = new T.Mesh(new T.SphereGeometry(0.67, 18, 12, 0, TAU, 0, PI * 0.55), hairM);
  cap.position.set(0, 0.62, -0.06);
  cap.rotation.x = 0.45; // cobre o alto e a nuca, deixa o rosto à mostra
  head.add(cap);
  if (look.longHair) {
    const back = new T.Mesh(new T.CylinderGeometry(0.62, 0.78, 1.8, 14, 1, true, PI * 0.15, PI * 1.7), hairM);
    back.position.set(0, -0.05, -0.12);
    back.rotation.y = PI;
    head.add(back);
  }
  const arm = (sx) => {
    const sh = new T.Group();
    sh.position.set(sx * 1.12, 2.78, 0);
    torso.add(sh);
    const ball = new T.Mesh(new T.SphereGeometry(0.33, 10, 8), shirt);
    sh.add(ball);
    sh.add(limb(1.65, 0.28, 0.23, look.sleeves ? shirt : skin));
    const el = new T.Group();
    el.position.y = -1.65;
    sh.add(el);
    el.add(limb(1.5, 0.22, 0.18, skin));
    const hand = new T.Group();
    hand.position.y = -1.55;
    el.add(hand);
    hand.add(new T.Mesh(new T.SphereGeometry(0.25, 10, 8), skin));
    return { sh, el, hand };
  };
  // o boneco olha para a plateia (+z): o braço direito dele fica do lado -x da tela, o esquerdo do lado +x
  const R = arm(-1);
  const L = arm(1);
  return { root, torso, head, R, L, hipY, torsoY: torso.position.y };
}

/** Guitarra ou baixo: corpo de duas "bolas" achatadas, braço e mão. O braço aponta para +x. */
function guitar(color, bass) {
  const g = new T.Group();
  const body = std(color, 0.22, 0.15);
  const wood = std(0x3a2414, 0.5);
  const dark = std(0x111016, 0.4);
  const b1 = new T.Mesh(new T.CylinderGeometry(1.0, 1.0, 0.34, 26), body);
  b1.rotation.x = PI / 2;
  b1.scale.set(1.15, 1, 1);
  const b2 = new T.Mesh(new T.CylinderGeometry(0.74, 0.74, 0.34, 22), body);
  b2.rotation.x = PI / 2;
  b2.position.set(0.95, 0.08, 0);
  const guard = new T.Mesh(new T.CylinderGeometry(0.42, 0.42, 0.05, 16), std(0xf2eef6, 0.4));
  guard.rotation.x = PI / 2;
  guard.position.set(0.35, -0.2, 0.19);
  const len = bass ? 4.8 : 3.5;
  const neck = new T.Mesh(new T.BoxGeometry(len, 0.27, 0.15), wood);
  neck.position.set(1.25 + len / 2, 0.08, 0.06);
  const headstock = new T.Mesh(new T.BoxGeometry(0.85, 0.45, 0.13), dark);
  headstock.position.set(1.25 + len + 0.42, 0.12, 0.06);
  g.add(b1, b2, guard, neck, headstock);
  return g;
}

function cylinderAt(parent, r, h, mat, x, y, z, rx = 0, rz = 0, seg = 22) {
  const m = new T.Mesh(new T.CylinderGeometry(r, r, h, seg), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, 0, rz);
  parent.add(m);
  return m;
}

export class Venue {
  /** pools: uniformes das poças de luz do chão (uPool, uPoolCol), para os fachos acenderem a plateia também. */
  constructor(scene, glowTex, pools = {}) {
    this.scene = scene;
    this.glowTex = glowTex;
    this.pools = pools;
    this.band = {};
    this.lastPowerAt = 0;
    this.buildStage();
    this.buildBand();
    this.buildCrowd();
    this.buildFx();
  }

  // ---------------------------------------------------------- palco
  buildStage() {
    const s = this.scene;
    const depth = STAGE.front - STAGE.back;
    const zc = (STAGE.front + STAGE.back) / 2;
    const floorMat = std(0x150d20, 0.32, 0.45);
    const sideMat = std(0x0b0710, 0.6, 0.3);
    const deck = new T.Mesh(new T.BoxGeometry(220, STAGE.top, depth), [sideMat, sideMat, floorMat, sideMat, sideMat, sideMat]);
    deck.position.set(0, STAGE.top / 2, zc);
    s.add(deck);
    // fita de LED na beirada da frente
    this.lipU = { uA: { value: C('#ff2e63', 1.6) }, uB: { value: C('#a855f7', 1.6) }, uTime: { value: 0 }, uPulse: { value: 0 } };
    const lipMat = new T.ShaderMaterial({ uniforms: this.lipU, vertexShader: LIP_VS, fragmentShader: LIP_FS });
    const lip = new T.Mesh(new T.BoxGeometry(220, 0.35, 0.2), lipMat);
    lip.position.set(0, STAGE.top - 0.25, STAGE.front + 0.12);
    s.add(lip);
    // praticáveis (bateria e teclado), com fita de LED também
    this.risers = {};
    for (const [key, w, h, d] of [['drums', 17, 1.7, 11], ['keys', 11, 1.0, 7]]) {
      const r = new T.Group();
      const box = new T.Mesh(new T.BoxGeometry(w, h, d), [sideMat, sideMat, floorMat, sideMat, sideMat, sideMat]);
      box.position.y = STAGE.top + h / 2;
      const strip = new T.Mesh(new T.BoxGeometry(w, 0.22, 0.15), lipMat);
      strip.position.set(0, STAGE.top + h - 0.15, d / 2 + 0.08);
      r.add(box, strip);
      r.position.z = BACK_Z - 1;
      s.add(r);
      this.risers[key] = { group: r, h };
    }
    // retornos (caixas inclinadas na frente do palco) e amplificadores atrás de guitarra e baixo
    const boxMat = std(0x0d0a12, 0.55, 0.3);
    this.monitors = [];
    for (let i = 0; i < 4; i++) {
      const m = new T.Mesh(new T.BoxGeometry(2.4, 0.8, 1.3), boxMat);
      m.rotation.x = -0.45;
      m.position.set(0, STAGE.top + 0.4, STAGE.front - 1.2);
      s.add(m);
      this.monitors.push(m);
    }
    this.amps = [];
    for (let i = 0; i < 2; i++) {
      const a = new T.Group();
      const cab = new T.Mesh(new T.BoxGeometry(4.2, 4.2, 2.2), [boxMat, boxMat, boxMat, boxMat, std(0x2a2034, 0.85), boxMat]);
      cab.position.y = STAGE.top + 2.1;
      const head = new T.Mesh(new T.BoxGeometry(4.2, 1.2, 2), std(0x1a1222, 0.4, 0.3));
      head.position.y = STAGE.top + 4.8;
      a.add(cab, head);
      a.position.z = FRONT_Z - 9;
      s.add(a);
      this.amps.push(a);
    }
    // caixas de som grandes nas laterais do palco
    this.stacks = [];
    const grill = this.speakerTexture();
    const front = std(0xffffff, 0.75, 0.15, { map: grill });
    const side = std(0x120d18, 0.6, 0.3);
    const cab = new T.BoxGeometry(8, 6.2, 5);
    for (const sx of [-1, 1]) {
      const g = new T.Group();
      for (let col = 0; col < 2; col++) {
        for (let row = 0; row < 3; row++) {
          const m = new T.Mesh(cab, [side, side, side, side, front, side]);
          m.position.set(sx * col * 8.4, 3.1 + row * 6.35, -col * 2);
          g.add(m);
        }
      }
      g.rotation.y = -sx * 0.2;
      g.position.z = STAGE.front - 6;
      s.add(g);
      this.stacks.push({ g, sx });
    }
    // luzes: contraluz atrás da banda (recorta as silhuetas), luz de frente e o canhão que segue o seu músico
    this.rims = [C('#ff2e63'), C('#a855f7'), C('#ff2e63')].map((col, i) => {
      const l = new T.PointLight(col, 0, 120, 1.5);
      l.position.set((i - 1) * 30, 20, STAGE.back - 1); // atrás da banda: recorta a silhueta sem estourar
      s.add(l);
      return l;
    });
    const key = new T.DirectionalLight(0xe9dcff, 0.9);
    key.position.set(0, 30, 40);
    key.target.position.set(0, 6, FRONT_Z);
    s.add(key, key.target);
    this.spot = new T.PointLight(0xfff1f8, 0, 20, 1.6);
    s.add(this.spot);
    const cone = new T.ConeGeometry(1, 1, 28, 1, true);
    cone.translate(0, -0.5, 0);
    this.spotU = { uColor: { value: C('#fff3fa') }, uK: { value: 0 } };
    this.spotBeam = new T.Mesh(cone, add(this.spotU, CONE_VS, CONE_FS, { side: T.DoubleSide }));
    s.add(this.spotBeam);
  }

  speakerTexture() {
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
      g.arc(x, y, 44, 0, TAU);
      g.fill();
      g.strokeStyle = '#4a3d5a';
      g.lineWidth = 3;
      g.stroke();
    }
    const t = new T.CanvasTexture(cv);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  }

  // ---------------------------------------------------------- banda
  buildBand() {
    const s = this.scene;
    const looks = {
      singer: { skin: 0xc99a7e, shirt: 0xf2e9f7, pants: 0x1a1424, hair: 0x2a1a12, longHair: true, sleeves: true },
      guitar: { skin: 0xe0b495, shirt: 0x7a1030, pants: 0x121018, hair: 0x0e0b10, longHair: true, sleeves: false },
      bass: { skin: 0x8d5c42, shirt: 0x1f3a7a, pants: 0x18161e, hair: 0x120c0a, sleeves: false },
      keys: { skin: 0xd8a888, shirt: 0x5b2a8a, pants: 0x16121c, hair: 0x9a3a7a, sleeves: true },
      drums: { skin: 0xb98468, shirt: 0x2a2a30, pants: 0x121016, hair: 0x1a120c, sleeves: false },
    };
    for (const [key, look] of Object.entries(looks)) {
      const p = person(look, key === 'drums');
      p.key = key;
      p.ph = Math.random();
      s.add(p.root);
      this.band[key] = p;
    }
    // guitarra e baixo penduradas no tronco
    const gt = this.band.guitar;
    gt.inst = guitar(0xd21f3c, false);
    gt.inst.position.set(-0.55, 0.95, 0.95);
    gt.inst.rotation.z = 0.42;
    gt.torso.add(gt.inst);
    const bs = this.band.bass;
    bs.inst = guitar(0x2d6cdf, true);
    bs.inst.position.set(-0.55, 0.85, 0.95);
    bs.inst.rotation.z = 0.32;
    bs.torso.add(bs.inst);
    // microfone na mão do vocal
    const sg = this.band.singer;
    const mic = new T.Group();
    const metal = std(0x9a96a6, 0.25, 0.9);
    cylinderAt(mic, 0.11, 0.9, std(0x141218, 0.4), 0, -0.1, 0, 0, 0, 10);
    const ball = new T.Mesh(new T.SphereGeometry(0.2, 12, 10), metal);
    ball.position.y = 0.42;
    mic.add(ball);
    mic.rotation.x = -0.4;
    sg.R.hand.add(mic);
    // teclado num suporte em X, na frente do tecladista
    const kb = this.band.keys;
    kb.inst = new T.Group();
    const dark = std(0x111016, 0.35, 0.3);
    const top = std(0xffffff, 0.4, 0.1, { map: keysTexture() });
    const board = new T.Mesh(new T.BoxGeometry(5.6, 0.4, 1.6), [dark, dark, top, dark, dark, dark]);
    board.position.set(0, 4.9, 1.9);
    board.rotation.x = 0.1;
    kb.inst.add(board);
    for (const sx of [-1, 1]) {
      const leg = new T.Mesh(new T.BoxGeometry(0.16, 5.2, 0.16), dark);
      leg.position.set(sx * 1.6, 2.4, 1.9);
      leg.rotation.z = sx * 0.55;
      const leg2 = leg.clone();
      leg2.rotation.z = -sx * 0.55;
      kb.inst.add(leg, leg2);
    }
    kb.root.add(kb.inst);
    // bateria: bumbo virado para a plateia, caixa, tons e pratos dourados
    const dr = this.band.drums;
    dr.kit = new T.Group();
    const shell = std(0x7a1648, 0.3, 0.35);
    const headM = std(0xece6f2, 0.6);
    const brass = std(0xd9a531, 0.22, 0.95);
    const stand = std(0x77737f, 0.3, 0.9);
    cylinderAt(dr.kit, 1.75, 1.6, shell, 0, 1.75, 2.3, PI / 2, 0, 28);
    const kickHead = new T.Mesh(new T.CylinderGeometry(1.7, 1.7, 0.05, 28), std(0xffffff, 0.6, 0, { map: drumHeadTexture() }));
    kickHead.rotation.set(PI / 2, PI / 2, 0);
    kickHead.position.set(0, 1.75, 3.12);
    dr.kit.add(kickHead);
    dr.snare = cylinderAt(dr.kit, 0.85, 0.5, shell, -1.5, 3.7, 1.5, 0.15, 0);
    cylinderAt(dr.kit, 0.84, 0.04, headM, -1.5, 3.97, 1.47, 0.15, 0);
    dr.tom = cylinderAt(dr.kit, 0.72, 0.65, shell, 0.4, 4.5, 2.1, 0.55, 0);
    dr.floor = cylinderAt(dr.kit, 1.0, 1.3, shell, 2.1, 2.7, 1.2, 0, 0);
    cylinderAt(dr.kit, 0.99, 0.04, headM, 2.1, 3.37, 1.2, 0, 0);
    dr.crash = cylinderAt(dr.kit, 1.4, 0.05, brass, -2.7, 6.6, 2.0, 0.35, 0.25, 30);
    dr.ride = cylinderAt(dr.kit, 1.5, 0.05, brass, 2.9, 6.0, 1.7, 0.3, -0.2, 30);
    dr.hat = cylinderAt(dr.kit, 0.9, 0.08, brass, -2.6, 4.6, 0.9, 0.08, 0, 26);
    for (const [x, h, z] of [[-2.7, 6.6, 2.0], [2.9, 6.0, 1.7], [-2.6, 4.6, 0.9]]) cylinderAt(dr.kit, 0.07, h, stand, x, h / 2, z, 0, 0, 6);
    const stool = cylinderAt(dr.kit, 0.9, 0.5, std(0x18141e, 0.5), 0, 3.0, -0.2);
    stool.scale.z = 0.9;
    dr.root.add(dr.kit);
    // baquetas nas mãos do baterista
    for (const side of [dr.R, dr.L]) {
      const stick = new T.Mesh(new T.CylinderGeometry(0.05, 0.07, 2.0, 6), std(0xe8d2a6, 0.5));
      stick.rotation.x = PI / 2;
      stick.position.set(0, -0.1, 0.9);
      side.hand.add(stick);
    }
  }

  // ---------------------------------------------------------- plateia perto do palco
  buildCrowd() {
    const s = this.scene;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const people = [];
    // fileiras da frente do palco até perto da câmera (a câmera mais afastada, a do celular, fica em z = 30);
    // cada fileira só ocupa a largura que dá para ver naquela distância
    for (let z = STAGE.front + 2.5, k = 0; z < 27; k++) {
      const ext = Math.min(110, 1.35 * (30 - z) + 6);
      for (let x = -ext; x < ext; x += 2.0 + rnd() * 0.9) people.push({ x: x + (rnd() - 0.5) * 0.8, z: z + (rnd() - 0.5) * 1.0, s: 0.88 + rnd() * 0.24, ph: rnd(), arms: rnd() < 0.28 });
      z += 2.3 + k * 0.02;
    }
    this.crowdU = {
      uBeat: { value: 0 }, uEnergy: { value: 0.5 }, uArms: { value: 1 }, uRim: { value: C('#ff4d8a') }, uPulse: { value: 0 }, uCamZ: { value: 14 },
      uPool: this.pools.uPool || { value: Array.from({ length: 8 }, () => new T.Vector4()) },
      uPoolCol: this.pools.uPoolCol || { value: Array.from({ length: 8 }, () => new T.Color()) },
    };
    const mat = (arms) =>
      new T.ShaderMaterial({ uniforms: this.crowdU, vertexShader: CROWD_VS, fragmentShader: CROWD_FS, defines: arms ? { ARMS: '' } : {} });
    const bodyGeo = new T.CylinderGeometry(0.98, 0.78, 3.2, 10); // ombros largos; embaixo quase da mesma largura (sem vão entre as pessoas)
    bodyGeo.translate(0, 1.6, 0);
    const headGeo = new T.SphereGeometry(0.58, 12, 9);
    headGeo.translate(0, 3.85, 0);
    const armGeo = new T.CylinderGeometry(0.13, 0.16, 2.5, 6);
    armGeo.translate(0, 1.3, 0);
    const mk = (geo, list, m) => {
      const mesh = new T.InstancedMesh(geo, m, list.length);
      const ph = new Float32Array(list.length);
      const tmp = new T.Group();
      list.forEach((p, i) => {
        tmp.position.set(p.x + (p.dx || 0), p.y || 0, p.z);
        tmp.rotation.set(0, 0, p.rz || 0);
        tmp.scale.setScalar(p.s);
        tmp.updateMatrix();
        mesh.setMatrixAt(i, tmp.matrix);
        ph[i] = p.ph;
      });
      geo.setAttribute('aPhase', new T.InstancedBufferAttribute(ph, 1));
      mesh.frustumCulled = false;
      s.add(mesh);
      return mesh;
    };
    const bodyMat = mat(false);
    mk(bodyGeo, people, bodyMat);
    mk(headGeo, people, bodyMat);
    const raisers = people.filter((p) => p.arms);
    const armMat = mat(true);
    // braços para cima, em V (cada braço é um pedaço girado a partir do ombro)
    mk(armGeo, raisers.map((p) => ({ ...p, dx: -0.8 * p.s, y: 2.9 * p.s, rz: 0.35 })), armMat);
    mk(armGeo.clone(), raisers.map((p) => ({ ...p, dx: 0.8 * p.s, y: 2.9 * p.s, rz: -0.35 })), armMat);
  }

  // ---------------------------------------------------------- fumaça e faíscas
  buildFx() {
    const s = this.scene;
    this.haze = [];
    for (let i = 0; i < 7; i++) {
      const sp = new T.Sprite(new T.SpriteMaterial({ map: this.glowTex, color: C(i % 2 ? '#a855f7' : '#ff2e63', 0.35), blending: T.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5 }));
      sp.scale.set(46, 9, 1);
      sp.position.set((i - 3) * 22, STAGE.top + 2.2, STAGE.front - 4 - (i % 3) * 6);
      s.add(sp);
      this.haze.push({ sp, x0: sp.position.x, ph: i * 1.7 });
    }
    // faíscas: 4 fontes na beirada do palco
    const N = 360;
    const pos = new Float32Array(N * 3);
    const vel = new Float32Array(N * 3);
    const delay = new Float32Array(N);
    const fx = new Float32Array(N);
    const fountains = [-0.62, -0.28, 0.28, 0.62];
    for (let i = 0; i < N; i++) {
      const f = fountains[i % 4];
      fx[i] = f;
      pos[i * 3 + 1] = STAGE.top + 0.3;
      pos[i * 3 + 2] = STAGE.front - 0.6;
      const a = (Math.random() - 0.5) * 0.5;
      const sp = 22 + Math.random() * 12;
      vel[i * 3] = Math.sin(a) * sp * 0.5;
      vel[i * 3 + 1] = Math.cos(a) * sp;
      vel[i * 3 + 2] = (Math.random() - 0.3) * 4;
      delay[i] = Math.random() * 0.9;
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    g.setAttribute('aVel', new T.BufferAttribute(vel, 3));
    g.setAttribute('aDelay', new T.BufferAttribute(delay, 1));
    g.setAttribute('aFx', new T.BufferAttribute(fx, 1));
    this.pyroU = { uT: { value: 99 }, uHalfW: { value: 50 }, uSize: { value: 8 }, uColor: { value: C('#ffb347', 3.2) } };
    const pts = new T.Points(g, add(this.pyroU, PYRO_VS, PYRO_FS));
    pts.frustumCulled = false;
    s.add(pts);
  }

  /** A câmera do palco mudou de lugar (no celular ela fica mais afastada). */
  setCamera(z) {
    this.crowdU.uCamZ.value = z;
  }

  /**
   * Distribui a banda e o cenário na largura visível. halfW(z): metade da largura visível na profundidade z;
   * clear: fração do centro da tela coberta pela pista (a banda fica dos lados dela).
   */
  layout({ halfW, clear, narrow }) {
    const lo = Math.min(0.75, clear + 0.07);
    const span = Math.max(0.2, 0.95 - lo);
    const at = (side, k, z) => side * (lo + k * span) * halfW(z);
    const place = (key, side, k, z, faceIn = 0.22) => {
      const p = this.band[key];
      const x = at(side, k, z);
      p.root.position.set(x, STAGE.top + (key === 'drums' ? this.risers.drums.h : key === 'keys' ? this.risers.keys.h : 0), z);
      p.baseRot = -Math.sign(x) * faceIn;
      p.root.rotation.y = p.baseRot;
      return x;
    };
    // esquerda: vocal (perto do centro), guitarra e teclado (atrás); direita: baixo e bateria (atrás)
    place('singer', -1, 0, FRONT_Z + 1, 0.15);
    const gx = place('guitar', -1, 0.42, FRONT_Z);
    const kx = place('keys', -1, 0.8, BACK_Z, 0.3);
    const bx = place('bass', 1, 0.12, FRONT_Z);
    const dx = place('drums', 1, 0.62, BACK_Z, 0.25);
    this.risers.keys.group.position.x = kx;
    this.risers.drums.group.position.x = dx;
    this.amps[0].position.x = gx - 2.5;
    this.amps[1].position.x = bx + 2.5;
    const sx = this.band.singer.root.position.x;
    [sx, gx, bx, bx + Math.sign(bx) * 8].forEach((x, i) => (this.monitors[i].position.x = x));
    for (const st of this.stacks) st.g.position.x = st.sx * (halfW(st.g.position.z) * (narrow ? 1.05 : 0.97) + 2);
    this.rims.forEach((l, i) => (l.position.x = (i - 1) * halfW(BACK_Z) * 0.55));
    this.pyroU.uHalfW.value = halfW(STAGE.front);
    this.halfW = halfW;
  }

  /** Um quadro de animação. f: estado da partida; bp: posição em batidas; pulse: 1 na batida, caindo até a próxima. */
  update(f, now, pulse, bp, dpr) {
    const pa = !!f.power;
    const tm = now / 1000;
    const energy = f.elim ? 0.05 : clamp01(0.25 + (f.rock ?? 0.5) * 0.75) * (pa ? 1.2 : 1);
    const beatFrac = bp - Math.floor(bp);
    const nod = Math.pow(1 - beatFrac, 4) * (bp > 0 ? 1 : 0);
    const bar = Math.floor(bp / 4);
    const playing = bp > 0;
    // quem você está tocando: some quando você erra (como o som), e o canhão de luz fica nele
    const mine = f.part === 'full' ? (['guitar', 'bass', 'keys'].includes(f.src) ? f.src : 'guitar') : f.part === 'vocals' ? 'singer' : f.part || 'guitar';
    const muted = (key) => !!f.muted && key === mine;

    // palco
    this.lipU.uTime.value = tm;
    this.lipU.uPulse.value = pulse;
    this.lipU.uA.value.set(pa ? '#e879f9' : '#ff2e63').multiplyScalar(1.6);
    this.lipU.uB.value.set(pa ? '#a855f7' : '#a855f7').multiplyScalar(1.6);
    this.rims.forEach((l, i) => {
      l.color.set(pa ? (i === 1 ? '#e879f9' : '#a855f7') : i === 1 ? '#a855f7' : '#ff2e63');
      l.intensity = (900 + 1300 * pulse) * (pa ? 1.4 : 1);
    });

    // banda
    for (const p of Object.values(this.band)) {
      const stop = muted(p.key) || !playing;
      const n = stop ? 0 : nod;
      p.head.rotation.set(0.28 * n - (muted(p.key) ? 0.25 : 0), 0, 0);
      p.torso.position.y = p.torsoY - 0.14 * n;
      p.root.rotation.y = p.baseRot + Math.sin(bp * PI * 0.25 + p.ph * 6) * 0.08;
    }
    const strum = (p, speed = 2) => (muted(p.key) || !playing ? 0 : Math.sin(bp * TAU * speed));
    // guitarra: palhetada em colcheias, pulinho no começo do compasso quando a plateia está empolgada
    const gt = this.band.guitar;
    gt.R.sh.rotation.set(-0.3, 0, 0.15);
    gt.R.el.rotation.set(-1.15 + 0.32 * strum(gt), 0, 0.55);
    gt.L.sh.rotation.set(-0.75, 0, 0.95);
    gt.L.el.rotation.set(-1.0, 0, -0.95 + 0.08 * Math.sin(bp * PI));
    gt.torso.rotation.z = 0.05 * Math.sin(bp * PI);
    const jump = playing && energy > 0.75 && !muted('guitar') ? Math.max(0, Math.sin(clamp01((bp % 4) / 0.9) * PI)) * (bar % 2 ? 1 : 0) : 0;
    gt.root.position.y = STAGE.top + jump * 1.4;
    // baixo: notas em semínimas, corpo balançando
    const bs = this.band.bass;
    bs.R.sh.rotation.set(-0.25, 0, 0.12);
    bs.R.el.rotation.set(-1.2 + 0.25 * strum(bs, 1), 0, 0.5);
    bs.L.sh.rotation.set(-0.7, 0, 1.0);
    bs.L.el.rotation.set(-0.9, 0, -0.8 + 0.1 * Math.sin(bp * PI * 0.5));
    bs.torso.rotation.z = -0.06 * Math.sin(bp * PI);
    // vocal: microfone na boca; a outra mão sobe a cada 4 compassos
    const sg = this.band.singer;
    sg.R.sh.rotation.set(-1.15, 0, 0.35);
    sg.R.el.rotation.set(-1.75, 0, 0.2);
    const raise = playing ? smooth(Math.sin(((bp % 16) / 16) * PI) * 1.6 - 0.4) : 0;
    sg.L.sh.rotation.set(-0.3 - raise * 0.4, 0, 0.18 + raise * 2.3);
    sg.L.el.rotation.set(-0.3 - raise * 0.2, 0, 0);
    sg.torso.rotation.z = 0.08 * Math.sin(bp * PI * 0.5);
    sg.torso.rotation.x = 0.1 * (playing ? nod : 0);
    // tecladista: mãos correndo pelo teclado
    const kb = this.band.keys;
    const run = muted('keys') || !playing ? 0 : Math.sin(bp * PI);
    kb.R.sh.rotation.set(-0.95, 0, 0.3 + 0.18 * run);
    kb.R.el.rotation.set(-0.55, 0, 0);
    kb.L.sh.rotation.set(-0.95, 0, -0.3 + 0.18 * run);
    kb.L.el.rotation.set(-0.55, 0, 0);
    kb.torso.rotation.x = 0.12;
    // baterista: baquetada a cada batida, alternando, e prato no começo do compasso
    const dr = this.band.drums;
    const hit = muted('drums') || !playing ? 0 : Math.pow(1 - beatFrac, 3);
    const side = Math.floor(bp) % 2;
    const crash = playing && !muted('drums') && Math.floor(bp) % 4 === 0 ? Math.pow(1 - beatFrac, 2) : 0;
    dr.R.sh.rotation.set(-0.85 - (side ? 0 : 0.5 * (1 - hit)) - crash * 0.9, 0, 0.35 + crash * 0.6);
    dr.R.el.rotation.set(-0.8 + (side ? 0 : 0.5 * hit), 0, 0);
    dr.L.sh.rotation.set(-0.85 - (side ? 0.5 * (1 - hit) : 0), 0, -0.35);
    dr.L.el.rotation.set(-0.8 + (side ? 0.5 * hit : 0), 0, 0);
    dr.crash.rotation.set(0.35 + crash * 0.25 * Math.sin(tm * 30), 0, 0.25);
    dr.hat.rotation.set(0.08 + hit * 0.05, 0, 0);
    dr.torso.rotation.x = 0.15 + 0.05 * hit;

    // canhão de luz no seu músico (fica avermelhado e fraco quando você erra)
    const me = this.band[mine];
    const mp = me.root.position;
    const top = new T.Vector3(mp.x * 0.7, 42, mp.z + 22);
    const target = new T.Vector3(mp.x, STAGE.top, mp.z);
    const dir = target.clone().sub(top);
    const len = dir.length();
    this.spotBeam.position.copy(top);
    this.spotBeam.scale.set(3.2, len, 3.2);
    this.spotBeam.quaternion.setFromUnitVectors(new T.Vector3(0, -1, 0), dir.normalize());
    const sk = f.muted ? 0.08 : 0.22 + 0.1 * pulse;
    this.spotU.uK.value += (sk - this.spotU.uK.value) * 0.2;
    this.spotU.uColor.value.set(f.muted ? '#ff5a6e' : '#fff3fa');
    this.spot.position.set(mp.x, STAGE.top + 14, mp.z + 6);
    this.spot.color.set(f.muted ? '#ff5a6e' : '#fff1f8');
    this.spot.intensity = f.muted ? 18 : 55 + 25 * pulse;

    // plateia
    this.crowdU.uBeat.value = bp;
    this.crowdU.uEnergy.value = energy;
    this.crowdU.uArms.value = 0.55 + 0.45 * clamp01(energy);
    this.crowdU.uPulse.value = pulse;
    this.crowdU.uRim.value.set(pa ? '#e879f9' : '#ff4d8a');

    // fumaça
    for (const h of this.haze) {
      h.sp.position.x = h.x0 + Math.sin(tm * 0.15 + h.ph) * 8;
      h.sp.material.opacity = 0.35 + 0.2 * Math.sin(tm * 0.3 + h.ph) + 0.15 * pulse;
      h.sp.material.color.set(pa ? '#c026d3' : h.ph % 2 > 1 ? '#a855f7' : '#ff2e63').multiplyScalar(0.35);
    }

    // faíscas quando alguém ativa o Poder Vilão
    if (f.powerAt && f.powerAt !== this.lastPowerAt) {
      this.lastPowerAt = f.powerAt;
      this.pyroStart = now;
    }
    this.pyroU.uT.value = this.pyroStart ? (now - this.pyroStart) / 1000 : 99;
    this.pyroU.uSize.value = 8 * (dpr || 1);
  }
}
