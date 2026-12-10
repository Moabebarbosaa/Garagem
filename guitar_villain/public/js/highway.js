// Band Hero — desenho da pista em 3D (usada tanto na sua pista quanto nas mini-pistas dos rivais).
// A pista é um tabuleiro com espessura e trilhos metálicos, as notas são discos com lateral e brilho, e os botões
// afundam quando você aperta. O que não muda de um quadro para outro (tabuleiro, sprites) é desenhado uma vez só.
export const LANE_COLORS = ['#22d65e', '#ff3348', '#ffd21f', '#2b8cff', '#ff8a1c'];
// até onde a pista vai abaixo da linha de acerto (fração do comprimento; com a pista mais funda, um pouco menos)
export const BOTTOM_D = -0.035;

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

export function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255;
  let g = (n >> 8) & 255;
  let b = n & 255;
  const f = (c) => Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt));
  r = f(r);
  g = f(g);
  b = f(b);
  return `rgb(${r},${g},${b})`;
}

export function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function makeView(cx, topY, strikeY, width, lanes, K = 2.3) {
  const H = (strikeY - topY) / (1 - 1 / (1 + K));
  return { cx, topY, strikeY, width, lanes, K, horizonY: strikeY - H, laneW: width / lanes };
}

export function project(v, d) {
  const s = 1 / (1 + Math.max(d, -0.5) * v.K);
  return { y: v.horizonY + (v.strikeY - v.horizonY) * s, s };
}

export function laneX(v, lane, s, mirror) {
  const l = mirror ? v.lanes - 1 - lane : lane;
  return v.cx + ((l + 0.5) / v.lanes - 0.5) * v.width * s;
}

/** Fração da batida (0 logo na batida, até 1) transformada num pulso que decai: 1 na batida, perto de 0 antes da próxima. */
export function beatPulse(t, beatDur, beats) {
  if (t <= 0) return 0;
  if (beats?.length) {
    const k = firstAtOrAfter(beats, t + 1e-6) - 1;
    if (k < 0) return 0;
    const span = (k + 1 < beats.length ? beats[k + 1] : beats[k] + (beatDur || 0.5)) - beats[k];
    return Math.exp(-((t - beats[k]) / span) * 5);
  }
  if (!beatDur) return 0;
  return Math.exp(-((t % beatDur) / beatDur) * 5);
}

function makeCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil(w));
  cv.height = Math.max(1, Math.ceil(h));
  return cv;
}

function ell(g, x, y, rx, ry) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fill();
}

// ------------------------------------------------------------ brilho (halo redondo, usado com 'lighter')
const glows = new Map();
export function glowSprite(color) {
  let cv = glows.get(color);
  if (cv) return cv;
  const S = 64;
  cv = makeCanvas(S * 2, S * 2);
  const g = cv.getContext('2d');
  const gr = g.createRadialGradient(S, S, 0, S, S, S);
  gr.addColorStop(0, rgba(color, 1));
  gr.addColorStop(0.22, rgba(color, 0.6));
  gr.addColorStop(0.55, rgba(color, 0.16));
  gr.addColorStop(1, rgba(color, 0));
  g.fillStyle = gr;
  g.fillRect(0, 0, S * 2, S * 2);
  glows.set(color, cv);
  return cv;
}

// ------------------------------------------------------------ notas: discos 3D
const GEM = { w: 200, h: 140, cx: 100, cy: 56, rx: 84, ry: 40, depth: 17 };
const gems = new Map();
function gemSprite(color, kind) {
  const key = color + kind;
  if (gems.has(key)) return gems.get(key);
  const { w, h, cx, cy, rx, ry, depth } = GEM;
  const cv = makeCanvas(w, h);
  const g = cv.getContext('2d');
  const missed = kind === 'x';
  const power = kind === 'p';
  const top = missed ? '#5b5966' : power ? '#f6efff' : color;
  const side = missed ? '#2b2933' : power ? '#7c3aed' : color;

  // sombra no tabuleiro
  g.fillStyle = 'rgba(0,0,0,0.5)';
  ell(g, cx, cy + depth + 7, rx * 1.02, ry * 1.05);

  // lateral (cilindro)
  const sg = g.createLinearGradient(cx - rx, 0, cx + rx, 0);
  sg.addColorStop(0, shade(side, -0.78));
  sg.addColorStop(0.3, shade(side, -0.45));
  sg.addColorStop(0.55, shade(side, -0.25));
  sg.addColorStop(1, shade(side, -0.8));
  g.fillStyle = sg;
  g.beginPath();
  g.moveTo(cx - rx, cy);
  g.lineTo(cx - rx, cy + depth);
  g.ellipse(cx, cy + depth, rx, ry, 0, Math.PI, 0, true);
  g.lineTo(cx + rx, cy);
  g.closePath();
  g.fill();
  // fio de luz na base (reflexo da barra de acerto)
  g.strokeStyle = missed ? 'rgba(255,255,255,0.08)' : rgba(power ? '#e9d5ff' : color, 0.55);
  g.lineWidth = 2.5;
  g.beginPath();
  g.ellipse(cx, cy + depth, rx - 1, ry - 1, 0, Math.PI * 0.12, Math.PI * 0.88);
  g.stroke();

  // topo
  const tg = g.createRadialGradient(cx - rx * 0.32, cy - ry * 0.55, 2, cx, cy, rx * 1.05);
  tg.addColorStop(0, shade(top, missed ? 0.15 : 0.6));
  tg.addColorStop(0.5, top);
  tg.addColorStop(1, shade(top, -0.38));
  g.fillStyle = tg;
  ell(g, cx, cy, rx, ry);

  // aro prateado
  const rg = g.createLinearGradient(0, cy - ry, 0, cy + ry);
  rg.addColorStop(0, missed ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.95)');
  rg.addColorStop(0.55, missed ? 'rgba(160,160,170,0.15)' : 'rgba(205,200,225,0.7)');
  rg.addColorStop(1, missed ? 'rgba(80,80,90,0.15)' : 'rgba(120,110,140,0.55)');
  g.strokeStyle = rg;
  g.lineWidth = 5;
  g.beginPath();
  g.ellipse(cx, cy, rx * 0.66, ry * 0.66, 0, 0, Math.PI * 2);
  g.stroke();

  // miolo escuro com anel da cor
  const ig = g.createRadialGradient(cx, cy + ry * 0.1, 1, cx, cy, rx * 0.38);
  if (power) {
    ig.addColorStop(0, shade(color, 0.55));
    ig.addColorStop(0.6, color);
    ig.addColorStop(1, shade(color, -0.4));
  } else {
    ig.addColorStop(0, missed ? '#26242c' : '#2a2035');
    ig.addColorStop(1, missed ? '#141218' : '#07040b');
  }
  g.fillStyle = ig;
  ell(g, cx, cy, rx * 0.38, ry * 0.38);
  if (!missed) {
    g.strokeStyle = power ? 'rgba(255,255,255,0.8)' : rgba(color, 0.9);
    g.lineWidth = 3;
    g.beginPath();
    g.ellipse(cx, cy, rx * 0.38, ry * 0.38, 0, 0, Math.PI * 2);
    g.stroke();
  }

  // brilho especular
  g.fillStyle = missed ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.75)';
  g.beginPath();
  g.ellipse(cx - rx * 0.36, cy - ry * 0.5, rx * 0.26, ry * 0.15, -0.12, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = missed ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.9)';
  ell(g, cx + rx * 0.08, cy - ry * 0.62, rx * 0.07, ry * 0.07);
  // contorno de cima
  g.strokeStyle = missed ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.45)';
  g.lineWidth = 2;
  g.beginPath();
  g.ellipse(cx, cy, rx - 1, ry - 1, 0, Math.PI * 1.05, Math.PI * 1.95);
  g.stroke();
  gems.set(key, cv);
  return cv;
}

// ------------------------------------------------------------ botões (trastes) 3D: afundam quando apertados
const BTN = { w: 240, h: 170, cx: 120, cy: 66, rx: 100, ry: 54, depth: 22 };
const buttons = new Map();
function buttonSprite(color, pressed) {
  const key = color + (pressed ? '1' : '0');
  if (buttons.has(key)) return buttons.get(key);
  const { w, h, cx, rx, ry, depth } = BTN;
  const cv = makeCanvas(w, h);
  const g = cv.getContext('2d');
  const press = pressed ? depth * 0.45 : 0;
  const cy = BTN.cy + press;
  const dep = depth - press;

  // sombra
  g.fillStyle = 'rgba(0,0,0,0.55)';
  ell(g, cx, BTN.cy + depth + 8, rx * 1.04, ry * 1.04);

  // carcaça: lateral metálica
  const sg = g.createLinearGradient(cx - rx, 0, cx + rx, 0);
  sg.addColorStop(0, '#0c0912');
  sg.addColorStop(0.28, '#3b3249');
  sg.addColorStop(0.5, '#241c30');
  sg.addColorStop(1, '#09060d');
  g.fillStyle = sg;
  g.beginPath();
  g.moveTo(cx - rx, cy);
  g.lineTo(cx - rx, cy + dep);
  g.ellipse(cx, cy + dep, rx, ry, 0, Math.PI, 0, true);
  g.lineTo(cx + rx, cy);
  g.closePath();
  g.fill();
  // filete da cor na base da lateral
  g.strokeStyle = rgba(color, pressed ? 0.9 : 0.45);
  g.lineWidth = 3;
  g.beginPath();
  g.ellipse(cx, cy + dep, rx - 1.5, ry - 1.5, 0, Math.PI * 0.1, Math.PI * 0.9);
  g.stroke();

  // tampo da carcaça
  const hg = g.createLinearGradient(0, cy - ry, 0, cy + ry);
  hg.addColorStop(0, '#5a5068');
  hg.addColorStop(0.45, '#2a2234');
  hg.addColorStop(1, '#120d19');
  g.fillStyle = hg;
  ell(g, cx, cy, rx, ry);

  // anel colorido
  const cg = g.createLinearGradient(0, cy - ry, 0, cy + ry);
  cg.addColorStop(0, shade(color, pressed ? 0.7 : 0.45));
  cg.addColorStop(0.5, color);
  cg.addColorStop(1, shade(color, -0.45));
  g.strokeStyle = cg;
  g.lineWidth = rx * 0.17;
  g.beginPath();
  g.ellipse(cx, cy, rx * 0.8, ry * 0.8, 0, 0, Math.PI * 2);
  g.stroke();

  // cavidade
  const crx = rx * 0.64;
  const cry = ry * 0.64;
  g.save();
  g.beginPath();
  g.ellipse(cx, cy, crx, cry, 0, 0, Math.PI * 2);
  g.clip();
  if (pressed) {
    const pg = g.createRadialGradient(cx, cy + cry * 0.15, 2, cx, cy, crx * 1.05);
    pg.addColorStop(0, '#ffffff');
    pg.addColorStop(0.35, shade(color, 0.55));
    pg.addColorStop(0.8, color);
    pg.addColorStop(1, shade(color, -0.3));
    g.fillStyle = pg;
    g.fillRect(cx - crx, cy - cry, crx * 2, cry * 2);
  } else {
    g.fillStyle = '#050308';
    g.fillRect(cx - crx, cy - cry, crx * 2, cry * 2);
    // fundo do copo, visto pela borda de cima
    const fg = g.createRadialGradient(cx, cy + cry * 0.55, 2, cx, cy + cry * 0.4, crx);
    fg.addColorStop(0, rgba(color, 0.42));
    fg.addColorStop(0.6, rgba(color, 0.12));
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = fg;
    ell(g, cx, cy + cry * 0.42, crx * 0.95, cry * 0.85);
    // sombra da parede de cima
    const wg = g.createLinearGradient(0, cy - cry, 0, cy);
    wg.addColorStop(0, 'rgba(0,0,0,0.9)');
    wg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = wg;
    g.fillRect(cx - crx, cy - cry, crx * 2, cry);
  }
  g.restore();
  g.strokeStyle = pressed ? 'rgba(255,255,255,0.7)' : 'rgba(0,0,0,0.8)';
  g.lineWidth = 2;
  g.beginPath();
  g.ellipse(cx, cy, crx, cry, 0, 0, Math.PI * 2);
  g.stroke();

  // brilho especular no aro
  g.strokeStyle = 'rgba(255,255,255,0.6)';
  g.lineWidth = 3;
  g.beginPath();
  g.ellipse(cx, cy, rx * 0.9, ry * 0.9, 0, Math.PI * 1.12, Math.PI * 1.55);
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.25)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.ellipse(cx, cy, rx - 1, ry - 1, 0, Math.PI * 1.02, Math.PI * 1.98);
  g.stroke();
  buttons.set(key, cv);
  return cv;
}

// ------------------------------------------------------------ tabuleiro (desenhado uma vez por tamanho de tela)
function geometry(v) {
  const pB = project(v, BOTTOM_D);
  const pT = project(v, 1);
  return { pB, pT, halfB: ((v.width * pB.s) / 2) * 1.05, halfT: ((v.width * pT.s) / 2) * 1.05 };
}

function boardPath(g, v, G) {
  g.beginPath();
  g.moveTo(v.cx - G.halfB, G.pB.y);
  g.lineTo(v.cx - G.halfT, G.pT.y);
  g.lineTo(v.cx + G.halfT, G.pT.y);
  g.lineTo(v.cx + G.halfB, G.pB.y);
  g.closePath();
}

function boardLayer(v, power, mini, dpr) {
  const key = `${power ? 'p' : 'n'}${mini ? 'm' : ''}${dpr}`;
  v._layers ||= {};
  if (v._layers[key]) return v._layers[key];
  const G = geometry(v);
  const { pB, pT, halfB, halfT } = G;
  const rail = v.laneW * (mini ? 0.1 : 0.15);
  const thick = v.laneW * (mini ? 0.12 : 0.24);
  const pad = mini ? 16 : 40;
  const x0 = v.cx - halfB - rail * pB.s - pad;
  const x1 = v.cx + halfB + rail * pB.s + pad;
  const y0 = pT.y - pad;
  const y1 = pB.y + thick + pad;
  const cv = makeCanvas((x1 - x0) * dpr, (y1 - y0) * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -y0 * dpr);
  const accentNear = power ? '#f0abfc' : '#ff3d7f';
  const accentFar = power ? '#c084fc' : '#a855f7';

  // contorno completo (tabuleiro + trilhos + frente), usado para a sombra
  const outer = () => {
    g.beginPath();
    g.moveTo(v.cx - halfB - rail * pB.s, pB.y + thick);
    g.lineTo(v.cx - halfB - rail * pB.s, pB.y);
    g.lineTo(v.cx - halfT - rail * pT.s, pT.y);
    g.lineTo(v.cx + halfT + rail * pT.s, pT.y);
    g.lineTo(v.cx + halfB + rail * pB.s, pB.y);
    g.lineTo(v.cx + halfB + rail * pB.s, pB.y + thick);
    g.closePath();
  };
  // sombra projetada: o tabuleiro "flutua" sobre o palco
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.85)';
  g.shadowBlur = (mini ? 10 : 34) * dpr;
  g.shadowOffsetY = (mini ? 4 : 14) * dpr;
  g.fillStyle = '#07040b';
  outer();
  g.fill();
  g.restore();
  // brilho neon em volta
  if (!mini) {
    g.save();
    g.shadowColor = rgba(power ? '#c026d3' : '#ff2e63', power ? 0.75 : 0.45);
    g.shadowBlur = 30 * dpr;
    g.strokeStyle = rgba(power ? '#e879f9' : '#ff2e63', 0.25);
    g.lineWidth = 2;
    outer();
    g.stroke();
    g.restore();
  }

  // superfície
  boardPath(g, v, G);
  const bg = g.createLinearGradient(0, pT.y, 0, pB.y);
  if (power) {
    bg.addColorStop(0, '#1c0a33');
    bg.addColorStop(0.5, '#2d1050');
    bg.addColorStop(1, '#43146f');
  } else {
    bg.addColorStop(0, '#0d0817');
    bg.addColorStop(0.5, '#160e24');
    bg.addColorStop(1, '#231637');
  }
  g.fillStyle = bg;
  g.fill();
  g.save();
  boardPath(g, v, G);
  g.clip();
  // faixa de cada cor, mais forte perto dos botões
  for (let l = 0; l < v.lanes; l++) {
    const f0 = l / v.lanes - 0.5;
    const f1 = (l + 1) / v.lanes - 0.5;
    const lg = g.createLinearGradient(0, pT.y, 0, pB.y);
    lg.addColorStop(0, rgba(LANE_COLORS[l], 0));
    lg.addColorStop(0.6, rgba(LANE_COLORS[l], mini ? 0.03 : 0.035));
    lg.addColorStop(1, rgba(LANE_COLORS[l], mini ? 0.06 : 0.07));
    g.fillStyle = lg;
    g.beginPath();
    g.moveTo(v.cx + f0 * v.width * pB.s, pB.y);
    g.lineTo(v.cx + f0 * v.width * pT.s, pT.y);
    g.lineTo(v.cx + f1 * v.width * pT.s, pT.y);
    g.lineTo(v.cx + f1 * v.width * pB.s, pB.y);
    g.closePath();
    g.fill();
  }
  // verniz: reflexo diagonal das luzes do palco
  if (!mini) {
    g.globalCompositeOperation = 'lighter';
    const span = pB.y - pT.y;
    const sh = g.createLinearGradient(v.cx - halfB, pB.y - span * 0.15, v.cx + halfB, pB.y - span * 0.75);
    sh.addColorStop(0, 'rgba(255,255,255,0)');
    sh.addColorStop(0.42, 'rgba(255,255,255,0)');
    sh.addColorStop(0.5, 'rgba(255,220,255,0.045)');
    sh.addColorStop(0.58, 'rgba(255,255,255,0)');
    sh.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sh;
    g.fillRect(v.cx - halfB, pT.y, halfB * 2, span);
    // luz que sobe da barra de acerto
    const lgw = g.createRadialGradient(v.cx, pB.y, 4, v.cx, pB.y, halfB * 1.2);
    lgw.addColorStop(0, rgba(power ? '#e879f9' : '#ff6b9a', 0.13));
    lgw.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = lgw;
    g.fillRect(v.cx - halfB, pT.y, halfB * 2, span);
    g.globalCompositeOperation = 'source-over';
  }
  // sulcos entre as cores (linha escura + fio de luz ao lado = entalhe)
  for (let l = 1; l < v.lanes; l++) {
    const f = l / v.lanes - 0.5;
    g.lineWidth = mini ? 1 : 2;
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.beginPath();
    g.moveTo(v.cx + f * v.width * pB.s, pB.y);
    g.lineTo(v.cx + f * v.width * pT.s, pT.y);
    g.stroke();
    if (!mini) {
      g.lineWidth = 1;
      g.strokeStyle = 'rgba(255,255,255,0.08)';
      g.beginPath();
      g.moveTo(v.cx + f * v.width * pB.s + 1.5, pB.y);
      g.lineTo(v.cx + f * v.width * pT.s + 0.6, pT.y);
      g.stroke();
    }
  }
  g.restore();

  // trilhos metálicos
  for (const sgn of [-1, 1]) {
    const ib = v.cx + sgn * halfB;
    const it = v.cx + sgn * halfT;
    const ob = ib + sgn * rail * pB.s;
    const ot = it + sgn * rail * pT.s;
    const mg = g.createLinearGradient(ib, 0, ob, 0);
    mg.addColorStop(0, power ? '#f5d0fe' : '#cbbfe0');
    mg.addColorStop(0.35, power ? '#a855f7' : '#6f6188');
    mg.addColorStop(0.7, power ? '#4c1d95' : '#2c2338');
    mg.addColorStop(1, '#0b0711');
    g.fillStyle = mg;
    g.beginPath();
    g.moveTo(ib, pB.y);
    g.lineTo(it, pT.y);
    g.lineTo(ot, pT.y);
    g.lineTo(ob, pB.y);
    g.closePath();
    g.fill();
    // fita de neon na borda de dentro
    const ng = g.createLinearGradient(0, pB.y, 0, pT.y);
    ng.addColorStop(0, accentNear);
    ng.addColorStop(1, accentFar);
    g.save();
    if (!mini) {
      g.shadowColor = accentNear;
      g.shadowBlur = 14 * dpr;
    }
    g.strokeStyle = ng;
    g.lineWidth = mini ? 1.5 : 3;
    g.beginPath();
    g.moveTo(ib - sgn * 1, pB.y);
    g.lineTo(it - sgn * 0.5, pT.y);
    g.stroke();
    g.restore();
  }

  // frente do tabuleiro (espessura)
  const fx0 = v.cx - halfB - rail * pB.s;
  const fx1 = v.cx + halfB + rail * pB.s;
  const ff = g.createLinearGradient(0, pB.y, 0, pB.y + thick);
  ff.addColorStop(0, power ? '#3b1466' : '#2b1f3d');
  ff.addColorStop(1, '#07040b');
  g.fillStyle = ff;
  g.beginPath();
  g.moveTo(fx0, pB.y);
  g.lineTo(fx1, pB.y);
  g.lineTo(fx1 - thick * 0.25, pB.y + thick);
  g.lineTo(fx0 + thick * 0.25, pB.y + thick);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.28)';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(fx0, pB.y + 0.5);
  g.lineTo(fx1, pB.y + 0.5);
  g.stroke();
  // luzinhas na frente, uma por cor (apagadas; acendem quando o botão é apertado)
  if (!mini) {
    for (let l = 0; l < v.lanes; l++) {
      const x = laneX(v, l, pB.s, false);
      g.fillStyle = rgba(LANE_COLORS[l], 0.28);
      g.fillRect(x - v.laneW * 0.2, pB.y + thick * 0.42, v.laneW * 0.4, Math.max(2, thick * 0.16));
    }
  }

  // bandeja da barra de acerto
  const sy = v.strikeY;
  const r = v.laneW * 0.4;
  const tw = (v.width / 2) * 1.04;
  g.fillStyle = 'rgba(0,0,0,0.38)';
  g.fillRect(v.cx - tw, sy - r * 0.62, tw * 2, r * 1.32);
  g.fillStyle = 'rgba(255,255,255,0.1)';
  g.fillRect(v.cx - tw, sy + r * 0.7, tw * 2, 1);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(v.cx - tw, sy - r * 0.62, tw * 2, 1.5);

  // névoa no fundo: a pista some aos poucos na distância
  g.save();
  g.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -y0 * dpr);
  g.globalCompositeOperation = 'destination-out';
  const fade = g.createLinearGradient(0, pT.y - 2, 0, pT.y + (pB.y - pT.y) * 0.26);
  fade.addColorStop(0, 'rgba(0,0,0,1)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fade;
  g.fillRect(x0, y0, x1 - x0, pT.y + (pB.y - pT.y) * 0.26 - y0);
  g.restore();

  const layer = { cv, x: x0, y: y0, w: x1 - x0, h: y1 - y0, thick };
  v._layers[key] = layer;
  return layer;
}

/**
 * Desenha uma pista completa.
 * o: { t, look, chart, states, beatDur, beats, pressed, flash, holding, dropped, mirror, fog, powerActive, mini, now, broken }
 * beats (opcional): tempos de cada batida, a partir de um tempo forte (músicas em MP3, cujo andamento pode oscilar)
 */
export function drawHighway(c, v, o) {
  const L = v.lanes;
  const notes = o.chart.notes;
  const G = geometry(v);
  const { pB, pT, halfB } = G;
  const now = o.now;
  const mini = !!o.mini;
  const m = c.getTransform();
  const dpr = v.dpr || Math.round(Math.hypot(m.a, m.b) * 4) / 4 || 1;
  const layer = boardLayer(v, !!o.powerActive, mini, dpr);
  const pulse = beatPulse(o.t, o.beatDur, o.beats);
  const accent = o.powerActive ? '#e879f9' : '#ff3d7f';

  // tabuleiro pronto
  c.drawImage(layer.cv, layer.x, layer.y, layer.w, layer.h);

  c.save();
  boardPath(c, v, G);
  c.clip();

  // luz da cor subindo pela pista quando o botão está apertado
  if (!mini && o.pressed) {
    c.globalCompositeOperation = 'lighter';
    const pTop = project(v, 0.4);
    for (let l = 0; l < L; l++) {
      const age = now - (o.flash?.[l] || -1e9);
      const lit = o.pressed[l] ? 0.16 : 0;
      const k = Math.max(lit, age < 260 ? 0.18 * (1 - age / 260) : 0);
      if (k <= 0.01) continue;
      const li = o.mirror ? L - 1 - l : l;
      const f0 = li / L - 0.5;
      const f1 = (li + 1) / L - 0.5;
      const gr = c.createLinearGradient(0, v.strikeY, 0, pTop.y);
      gr.addColorStop(0, rgba(LANE_COLORS[l], k));
      gr.addColorStop(1, rgba(LANE_COLORS[l], 0));
      c.fillStyle = gr;
      c.beginPath();
      c.moveTo(v.cx + f0 * v.width * pB.s, pB.y);
      c.lineTo(v.cx + f0 * v.width * pTop.s, pTop.y);
      c.lineTo(v.cx + f1 * v.width * pTop.s, pTop.y);
      c.lineTo(v.cx + f1 * v.width * pB.s, pB.y);
      c.closePath();
      c.fill();
    }
    c.globalCompositeOperation = 'source-over';
  }

  // linhas de tempo: trastes com relevo (fio de luz em cima, sombra embaixo)
  if (o.beats?.length || o.beatDur) {
    const tLo = o.t + BOTTOM_D * o.look;
    const tHi = o.t + o.look;
    const beatAt = o.beats?.length ? (k) => o.beats[k] : (k) => k * o.beatDur;
    let first;
    let last;
    if (o.beats?.length) {
      first = firstAtOrAfter(o.beats, tLo);
      last = firstAtOrAfter(o.beats, tHi) - 1;
    } else {
      first = Math.max(0, Math.ceil(tLo / o.beatDur));
      last = Math.floor(tHi / o.beatDur);
    }
    for (let k = first; k <= last; k++) {
      const d = (beatAt(k) - o.t) / o.look;
      const p = project(v, d);
      const hw = ((v.width * p.s) / 2) * 1.05;
      const bar = k % 4 === 0;
      const fade = Math.min(1, (1 - d) * 3);
      const th = (bar ? 3.4 : 1.6) * p.s * (mini ? 0.6 : 1);
      c.fillStyle = `rgba(0,0,0,${(bar ? 0.4 : 0.25) * fade})`;
      c.fillRect(v.cx - hw, p.y, hw * 2, th * 1.2);
      c.fillStyle = bar ? `rgba(255,225,245,${0.34 * fade})` : `rgba(255,255,255,${0.11 * fade})`;
      c.fillRect(v.cx - hw, p.y - th, hw * 2, th);
    }
  }

  // Névoa (ataque): uma neblina cobre a parte de baixo da pista
  if (o.fog) {
    const pF = project(v, 0.5);
    const fg = c.createLinearGradient(0, pF.y, 0, pB.y);
    fg.addColorStop(0, 'rgba(190,180,215,0)');
    fg.addColorStop(0.45, 'rgba(190,180,215,0.32)');
    fg.addColorStop(1, 'rgba(150,140,175,0.42)');
    c.fillStyle = fg;
    c.fillRect(v.cx - halfB, pF.y, halfB * 2, pB.y - pF.y);
    if (!mini) {
      c.globalCompositeOperation = 'lighter';
      for (let k = 0; k < 3; k++) {
        const wx = v.cx + Math.sin(now * 0.0006 + k * 2.1) * halfB * 0.6;
        const wy = pF.y + (pB.y - pF.y) * (0.35 + 0.2 * k);
        c.globalAlpha = 0.18;
        c.drawImage(glowSprite('#d8d0ea'), wx - halfB * 0.6, wy - 40, halfB * 1.2, 80);
      }
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
    }
  }
  c.restore();

  // barra de acerto: fio de neon que pulsa na batida
  const sy = v.strikeY;
  const r = v.laneW * 0.4;
  const tw = (v.width / 2) * 1.04;
  if (!mini) {
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = rgba(accent, 0.1 + 0.22 * pulse);
    c.fillRect(v.cx - tw, sy - 4, tw * 2, 8);
    c.fillStyle = `rgba(255,255,255,${0.45 + 0.4 * pulse})`;
    c.fillRect(v.cx - tw, sy - 0.75, tw * 2, 1.5);
    c.globalCompositeOperation = 'source-over';
  }

  // botões
  const bsc = r / BTN.rx;
  for (let l = 0; l < L; l++) {
    const x = laneX(v, l, 1, o.mirror);
    const col = LANE_COLORS[l];
    const pressed = !!(o.pressed && o.pressed[l]);
    if (pressed && !mini) {
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = 0.55;
      c.drawImage(glowSprite(col), x - r * 1.9, sy - r * 1.2, r * 3.8, r * 2.4);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
    }
    c.drawImage(buttonSprite(col, pressed), x - BTN.cx * bsc, sy - BTN.cy * bsc, BTN.w * bsc, BTN.h * bsc);
    // luzinha da frente acende
    if (!mini && (pressed || now - (o.flash?.[l] || -1e9) < 200)) {
      const fx = laneX(v, l, pB.s, o.mirror);
      c.globalCompositeOperation = 'lighter';
      c.fillStyle = col;
      c.fillRect(fx - v.laneW * 0.2, pB.y + layer.thick * 0.42, v.laneW * 0.4, Math.max(2, layer.thick * 0.16));
      c.globalAlpha = 0.5;
      c.drawImage(glowSprite(col), fx - v.laneW * 0.45, pB.y + layer.thick * 0.5 - 14, v.laneW * 0.9, 28);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
    }
  }

  // janela visível de notas
  const tMin = o.t + BOTTOM_D * o.look - maxSustain(notes) - 0.1; // sustentações longas começam antes
  const tMax = o.t + o.look * 1.02;
  const i0 = lowerBound(notes, tMin);
  const i1 = lowerBound(notes, tMax);

  // caudas (notas longas): tubo com núcleo claro
  for (let i = i0; i < i1; i++) {
    const n = notes[i];
    if (!n.dur) continue;
    const st = o.states[i];
    const held = o.holding && o.holding[n.lane] === i;
    if (st === 1 && !held) continue;
    if (st === 0 && mini && n.t < o.t - 0.05) continue;
    let d0 = held ? 0 : (n.t - o.t) / o.look;
    let d1 = (n.t + n.dur - o.t) / o.look;
    if (d1 < BOTTOM_D || d0 > 1) continue;
    d0 = Math.max(d0, BOTTOM_D);
    d1 = Math.min(d1, 1);
    const col = st === 2 ? '#555566' : LANE_COLORS[n.lane];
    const seg = mini ? 8 : 16;
    const pts = [];
    for (let k = 0; k <= seg; k++) {
      const d = d0 + ((d1 - d0) * k) / seg;
      const p = project(v, d);
      let x = laneX(v, n.lane, p.s, o.mirror);
      if (held) x += Math.sin(now * 0.025 + k * 1.3) * v.laneW * 0.05 * p.s;
      pts.push([x, p.y, v.laneW * p.s]);
    }
    let alpha = st === 2 ? 0.5 : 0.9;
    if (o.fog && !held) alpha *= 0.6;
    const tube = (wf) => {
      c.beginPath();
      for (let k = 0; k < pts.length; k++) {
        const [x, y, lw] = pts[k];
        k ? c.lineTo(x - lw * wf, y) : c.moveTo(x - lw * wf, y);
      }
      for (let k = pts.length - 1; k >= 0; k--) {
        const [x, y, lw] = pts[k];
        c.lineTo(x + lw * wf, y);
      }
      c.closePath();
      c.fill();
    };
    if (!mini && st !== 2) {
      c.globalCompositeOperation = 'lighter';
      c.fillStyle = rgba(col, held ? 0.32 : 0.14);
      tube(held ? 0.3 : 0.24);
      c.globalCompositeOperation = 'source-over';
    }
    c.fillStyle = st === 2 ? rgba('#3a3a46', alpha) : held ? shade(col, 0.1) : rgba(col, alpha * 0.85);
    tube(held ? 0.14 : 0.11);
    c.fillStyle = st === 2 ? rgba('#6a6a78', alpha) : held ? shade(col, 0.55) : rgba(col, alpha);
    c.globalAlpha = 1;
    tube(held ? 0.07 : 0.05);
    if (!mini) {
      c.strokeStyle = held ? 'rgba(255,255,255,0.95)' : `rgba(255,255,255,${st === 2 ? 0.15 : 0.45})`;
      c.lineWidth = held ? 2.2 : 1.4;
      c.beginPath();
      pts.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.stroke();
    }
  }

  // reflexo colorido das notas no tabuleiro (só na sua pista)
  if (!mini) {
    c.globalCompositeOperation = 'lighter';
    for (let i = i1 - 1; i >= i0; i--) {
      const n = notes[i];
      if (o.states[i] !== 0) continue;
      const d = (n.t - o.t) / o.look;
      if (d > 0.6 || d < BOTTOM_D) continue;
      if (o.fog && d < 0.45) continue;
      const p = project(v, d);
      const x = laneX(v, n.lane, p.s, o.mirror);
      const rw = v.laneW * p.s * 0.75;
      c.globalAlpha = 0.3 * (1 - Math.max(0, d) / 0.6);
      c.drawImage(glowSprite(LANE_COLORS[n.lane]), x - rw, p.y - rw * 0.32, rw * 2, rw * 0.9);
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }

  // notas (de trás para frente)
  for (let i = i1 - 1; i >= i0; i--) {
    const n = notes[i];
    const st = o.states[i];
    if (st === 1) continue;
    const d = (n.t - o.t) / o.look;
    if (d > 1.02 || d < BOTTOM_D) continue;
    if (st === 0 && mini && d < -0.01) continue;
    const p = project(v, d);
    const x = laneX(v, n.lane, p.s, o.mirror);
    let alpha = Math.min(1, (1.02 - d) / 0.16);
    if (o.fog) alpha *= Math.max(0, Math.min(1, (d - 0.12) / 0.33));
    if (alpha <= 0.01) continue;
    const power = n.pp >= 0 && !(o.broken && o.broken.has(n.pp));
    const spr = gemSprite(LANE_COLORS[n.lane], st === 2 ? 'x' : power ? 'p' : 'n');
    const sc = (v.laneW * p.s * 0.47) / GEM.rx;
    // longe da câmera o disco é visto mais de lado: fica mais achatado
    const sy2 = sc * (0.62 + 0.38 * Math.min(1, p.s));
    c.globalAlpha = alpha * (st === 2 ? 0.7 : 1);
    if (power && st === 0 && !mini) {
      c.globalCompositeOperation = 'lighter';
      const a = 0.55 + 0.25 * Math.sin(now * 0.012 + i);
      c.globalAlpha = alpha * a;
      const gw = v.laneW * p.s * 0.95;
      c.drawImage(glowSprite('#a855f7'), x - gw, p.y - gw * 0.5, gw * 2, gw * 1.05);
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = alpha;
    }
    c.drawImage(spr, x - GEM.cx * sc, p.y - GEM.cy * sy2, GEM.w * sc, GEM.h * sy2);
    c.globalAlpha = 1;
  }

  // nota longa segurada: chama no botão
  if (!mini && o.holding) {
    c.globalCompositeOperation = 'lighter';
    for (let l = 0; l < L; l++) {
      if (o.holding[l] < 0) continue;
      const x = laneX(v, l, 1, o.mirror);
      const fl = 0.75 + 0.25 * Math.sin(now * 0.04 + l);
      c.globalAlpha = 0.4 * fl;
      c.drawImage(glowSprite(LANE_COLORS[l]), x - r * 1.6, sy - r * 1.3, r * 3.2, r * 2.2);
      c.globalAlpha = 0.25 * fl;
      c.drawImage(glowSprite('#ffffff'), x - r * 0.6, sy - r * 0.45, r * 1.2, r * 0.8);
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }

  // acerto: feixe de luz, onda de choque e clarão no botão
  if (o.flash) {
    const dur = 240;
    c.globalCompositeOperation = 'lighter';
    for (let l = 0; l < L; l++) {
      const age = now - (o.flash[l] || -1e9);
      if (age > dur) continue;
      const k = 1 - age / dur;
      const x = laneX(v, l, 1, o.mirror);
      const col = LANE_COLORS[l];
      if (!mini) {
        const bh = (v.strikeY - v.topY) * (0.16 + 0.08 * k);
        const bw = v.laneW * (0.28 + 0.12 * k);
        const bg = c.createLinearGradient(0, sy, 0, sy - bh);
        bg.addColorStop(0, rgba(col, 0.28 * k));
        bg.addColorStop(0.25, rgba(col, 0.12 * k));
        bg.addColorStop(1, rgba(col, 0));
        c.fillStyle = bg;
        c.beginPath();
        c.moveTo(x - bw * 0.6, sy);
        c.lineTo(x - bw * 0.25, sy - bh);
        c.lineTo(x + bw * 0.25, sy - bh);
        c.lineTo(x + bw * 0.6, sy);
        c.closePath();
        c.fill();
        const rr = r * (1 + (1 - k) * 1.1);
        c.strokeStyle = rgba(col, 0.45 * k);
        c.lineWidth = 2 * k + 0.5;
        c.beginPath();
        c.ellipse(x, sy, rr, rr * 0.55, 0, 0, Math.PI * 2);
        c.stroke();
      }
      c.globalAlpha = 0.45 * k;
      c.drawImage(glowSprite(col), x - r * 1.4, sy - r * 0.9, r * 2.8, r * 1.8);
      c.globalAlpha = 0.35 * k;
      c.drawImage(glowSprite('#ffffff'), x - r * 0.7, sy - r * 0.45, r * 1.4, r * 0.9);
      c.globalAlpha = 1;
    }
    c.globalCompositeOperation = 'source-over';
  }
}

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
