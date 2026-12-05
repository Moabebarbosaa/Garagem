// Guitar Villain — desenho da pista em perspectiva (usada tanto na sua pista quanto nas mini-pistas dos rivais).
export const LANE_COLORS = ['#22d65e', '#ff3348', '#ffd21f', '#2b8cff', '#ff8a1c'];
export const BOTTOM_D = -0.05;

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

// ------------------------------------------------------------ sprites das notas
const sprites = new Map();
function ell(g, x, y, rx, ry) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fill();
}

function gemSprite(color, kind) {
  const key = color + kind;
  if (sprites.has(key)) return sprites.get(key);
  const w = 128;
  const h = 84;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d');
  const cx = 64;
  const cy = 36;
  const rx = 56;
  const ry = 27;
  const missed = kind === 'x';
  const power = kind === 'p';
  g.fillStyle = 'rgba(0,0,0,0.5)';
  ell(g, cx, cy + 13, rx, ry);
  g.fillStyle = missed ? '#2a2a33' : power ? '#6d28d9' : shade(color, -0.5);
  ell(g, cx, cy + 8, rx, ry);
  const top = missed ? '#4a4a55' : power ? '#f5ecff' : color;
  const grad = g.createRadialGradient(cx - 16, cy - 10, 3, cx, cy, rx);
  grad.addColorStop(0, missed ? '#6a6a75' : shade(top.startsWith('#') ? top : '#ffffff', 0.5));
  grad.addColorStop(1, top);
  g.fillStyle = grad;
  ell(g, cx, cy, rx, ry);
  g.lineWidth = 4;
  g.strokeStyle = power ? color : missed ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.5)';
  g.beginPath();
  g.ellipse(cx, cy, rx - 2, ry - 2, 0, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = power ? color : missed ? '#222' : 'rgba(12,8,18,0.85)';
  ell(g, cx, cy, rx * 0.36, ry * 0.36);
  g.fillStyle = missed ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.8)';
  ell(g, cx - 18, cy - 11, 13, 5);
  sprites.set(key, cv);
  return cv;
}

/**
 * Desenha uma pista completa.
 * o: { t, look, chart, states, beatDur, beats, pressed, flash, holding, dropped, mirror, fog, powerActive, mini, now, broken }
 * beats (opcional): tempos de cada batida, a partir de um tempo forte (músicas em MP3, cujo andamento pode oscilar)
 */
export function drawHighway(c, v, o) {
  const L = v.lanes;
  const notes = o.chart.notes;
  const pB = project(v, BOTTOM_D);
  const pT = project(v, 1);
  const halfB = (v.width * pB.s) / 2 * 1.05;
  const halfT = (v.width * pT.s) / 2 * 1.05;
  const now = o.now;

  // tabuleiro
  c.save();
  c.beginPath();
  c.moveTo(v.cx - halfB, pB.y);
  c.lineTo(v.cx - halfT, pT.y);
  c.lineTo(v.cx + halfT, pT.y);
  c.lineTo(v.cx + halfB, pB.y);
  c.closePath();
  const bg = c.createLinearGradient(0, pT.y, 0, pB.y);
  bg.addColorStop(0, o.powerActive ? 'rgba(60,10,90,0.2)' : 'rgba(12,8,18,0.2)');
  bg.addColorStop(0.3, o.powerActive ? 'rgba(62,16,98,0.88)' : 'rgba(20,13,28,0.9)');
  bg.addColorStop(1, o.powerActive ? 'rgba(92,28,140,0.95)' : 'rgba(34,24,44,0.96)');
  c.fillStyle = bg;
  c.fill();
  c.clip();

  // trastes / linhas de pista
  c.lineWidth = o.mini ? 1 : 1.5;
  c.strokeStyle = 'rgba(255,255,255,0.07)';
  for (let l = 1; l < L; l++) {
    const f = l / L - 0.5;
    c.beginPath();
    c.moveTo(v.cx + f * v.width * pB.s, pB.y);
    c.lineTo(v.cx + f * v.width * pT.s, pT.y);
    c.stroke();
  }

  // linhas de tempo (batidas)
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
      const hw = (v.width * p.s) / 2;
      const bar = k % 4 === 0;
      c.strokeStyle = `rgba(255,255,255,${(bar ? 0.28 : 0.1) * Math.min(1, (1 - d) * 3)})`;
      c.lineWidth = (bar ? 3 : 1.2) * p.s * (o.mini ? 0.6 : 1);
      c.beginPath();
      c.moveTo(v.cx - hw, p.y);
      c.lineTo(v.cx + hw, p.y);
      c.stroke();
    }
  }
  c.restore();

  // trilhos laterais
  c.lineWidth = o.mini ? 2 : 4;
  c.strokeStyle = o.powerActive ? '#c084fc' : 'rgba(200,190,220,0.35)';
  if (o.powerActive && !o.mini) {
    c.shadowColor = '#a855f7';
    c.shadowBlur = 18;
  }
  c.beginPath();
  c.moveTo(v.cx - halfB, pB.y);
  c.lineTo(v.cx - halfT, pT.y);
  c.moveTo(v.cx + halfB, pB.y);
  c.lineTo(v.cx + halfT, pT.y);
  c.stroke();
  c.shadowBlur = 0;

  // barra de acerto
  const sy = v.strikeY;
  const r = v.laneW * 0.36;
  c.fillStyle = 'rgba(255,255,255,0.08)';
  c.fillRect(v.cx - v.width / 2, sy - r * 0.62, v.width, r * 1.24);

  // botões (trastes coloridos)
  for (let l = 0; l < L; l++) {
    const x = laneX(v, l, 1, o.mirror);
    const col = LANE_COLORS[l];
    const pressed = o.pressed && o.pressed[l];
    c.fillStyle = pressed ? rgba(col, 0.75) : '#0d0a13';
    c.beginPath();
    c.ellipse(x, sy, r, r * 0.55, 0, 0, Math.PI * 2);
    c.fill();
    c.lineWidth = r * (o.mini ? 0.25 : 0.2);
    c.strokeStyle = col;
    c.stroke();
    if (pressed && !o.mini) {
      c.fillStyle = 'rgba(255,255,255,0.35)';
      c.beginPath();
      c.ellipse(x - r * 0.25, sy - r * 0.15, r * 0.35, r * 0.15, 0, 0, Math.PI * 2);
      c.fill();
    }
  }

  // janela visível de notas
  const tMin = o.t + BOTTOM_D * o.look - 2; // sustentações longas podem começar antes
  const tMax = o.t + o.look * 1.02;
  let i0 = lowerBound(notes, tMin);
  let i1 = lowerBound(notes, tMax);

  // caudas (notas longas)
  for (let i = i0; i < i1; i++) {
    const n = notes[i];
    if (!n.dur) continue;
    const st = o.states[i];
    const held = o.holding && o.holding[n.lane] === i;
    if (st === 1 && !held) continue;
    if (st === 0 && o.mini && n.t < o.t - 0.05) continue;
    let d0 = held ? 0 : (n.t - o.t) / o.look;
    let d1 = (n.t + n.dur - o.t) / o.look;
    if (d1 < BOTTOM_D || d0 > 1) continue;
    d0 = Math.max(d0, BOTTOM_D);
    d1 = Math.min(d1, 1);
    const col = st === 2 ? '#555566' : LANE_COLORS[n.lane];
    const seg = 14;
    const left = [];
    const right = [];
    for (let k = 0; k <= seg; k++) {
      const d = d0 + ((d1 - d0) * k) / seg;
      const p = project(v, d);
      let x = laneX(v, n.lane, p.s, o.mirror);
      if (held) x += Math.sin(now * 0.025 + k * 1.3) * v.laneW * 0.05 * p.s;
      const w = v.laneW * (held ? 0.15 : 0.12) * p.s;
      left.push([x - w, p.y]);
      right.push([x + w, p.y]);
    }
    let alpha = st === 2 ? 0.5 : 0.85;
    if (o.fog && !held) alpha *= 0.6;
    c.fillStyle = held ? shade(col, 0.35) : rgba(col.startsWith('#') ? col : '#555566', alpha);
    c.beginPath();
    left.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
    for (let k = right.length - 1; k >= 0; k--) c.lineTo(right[k][0], right[k][1]);
    c.closePath();
    c.fill();
    if (held) {
      c.strokeStyle = 'rgba(255,255,255,0.8)';
      c.lineWidth = 2;
      c.beginPath();
      left.forEach(([x, y], k) => {
        const xx = (x + right[k][0]) / 2;
        k ? c.lineTo(xx, y) : c.moveTo(xx, y);
      });
      c.stroke();
    }
  }

  // notas (de trás para frente)
  for (let i = i1 - 1; i >= i0; i--) {
    const n = notes[i];
    const st = o.states[i];
    if (st === 1) continue;
    const d = (n.t - o.t) / o.look;
    if (d > 1.02 || d < BOTTOM_D) continue;
    if (st === 0 && o.mini && d < -0.01) continue;
    const p = project(v, d);
    const x = laneX(v, n.lane, p.s, o.mirror);
    let alpha = Math.min(1, (1.02 - d) / 0.14);
    if (o.fog) alpha *= Math.max(0, Math.min(1, (d - 0.12) / 0.33));
    if (alpha <= 0.01) continue;
    const power = n.pp >= 0 && !(o.broken && o.broken.has(n.pp));
    const spr = gemSprite(LANE_COLORS[n.lane], st === 2 ? 'x' : power ? 'p' : 'n');
    const sc = (v.laneW * p.s * 0.42) / 56;
    c.globalAlpha = alpha * (st === 2 ? 0.7 : 1);
    if (power && st === 0 && !o.mini) {
      c.fillStyle = 'rgba(168,85,247,0.35)';
      c.beginPath();
      c.ellipse(x, p.y, 70 * sc, 40 * sc, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.drawImage(spr, x - 64 * sc, p.y - 36 * sc, 128 * sc, 84 * sc);
    c.globalAlpha = 1;
  }

  // brilho de acerto nos botões
  if (o.flash) {
    for (let l = 0; l < L; l++) {
      const age = now - (o.flash[l] || -1e9);
      if (age > 180) continue;
      const k = 1 - age / 180;
      const x = laneX(v, l, 1, o.mirror);
      c.fillStyle = rgba(LANE_COLORS[l], 0.5 * k);
      c.beginPath();
      c.ellipse(x, sy, r * (1.2 + (1 - k) * 0.8), r * 0.7 * (1.2 + (1 - k) * 0.8), 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = `rgba(255,255,255,${0.7 * k})`;
      c.beginPath();
      c.ellipse(x, sy, r * 0.7, r * 0.38, 0, 0, Math.PI * 2);
      c.fill();
    }
  }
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
