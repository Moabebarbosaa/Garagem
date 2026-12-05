// Guitar Villain — compositor de músicas originais.
// Tudo é gerado a partir de uma seed, então todos os jogadores de uma sala ouvem e veem exatamente a mesma música.
import { RNG } from './rng.js';
import { isUpload, uploadedSong } from './library.js';

export const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  minorPent: [0, 3, 5, 7, 10],
  majorPent: [0, 2, 4, 7, 9],
};

// Ritmos da guitarra solo (16 semicolcheias por compasso).
// x = ataque, - = nota continua soando, . = pausa
const RHYTHMS = {
  sparse: ['x-------x-------', 'x-----x-x-------', 'x---x---x-------', 'x-------x---x---', 'x-----------x---', 'x---------x-x---'],
  medium: ['x---x-x-x---x---', 'x-x-x---x-x-x---', 'x---x---x-x-x---', 'x-x-x-x-x-------', '..x-x-x-x---x---', 'x---x-x---x-x---', 'x-x---x-x-x-x---'],
  busy: ['x-x-x-x-x-x-x-x-', 'x-xxx-x-x-xxx-x-', 'x-x-xxx-x-x-x---', 'xx-x-xx-x-x-x---', 'x-x-x-xxx-x-x---'],
  shred: ['xxxxxxxxxxxxx---', 'xxxx-xxxx-xxxx--', 'x-xxx-xxx-xxx-x-', 'xxxxxxxx-x-x-x--', 'xxx-xxx-xxx-x---'],
  riff: ['x.x.xx.xx.x.x...', 'x..x..x.x.x.x...', 'x.xx.xx.x.xx.x..', 'x..x..x...x.x...', 'xx.x.x.xx.x.x...'],
  syncop: ['x--x--x-x--x--x-', 'x--x--x---x-x---', '..x--x--x--x-x--', 'x--x---x--x-x---'],
};

const LEAD_TIERS = {
  rock: { intro: ['riff'], verse: ['medium', 'medium', 'sparse', 'medium'], chorus: ['sparse', 'medium'], solo: ['busy', 'shred', 'busy', 'shred'], outro: ['sparse'] },
  synthwave: { intro: ['sparse'], verse: ['medium', 'sparse'], chorus: ['sparse', 'medium'], solo: ['busy', 'medium', 'busy', 'shred'], outro: ['sparse'] },
  baiao: { intro: ['syncop'], verse: ['syncop', 'medium'], chorus: ['syncop', 'sparse'], solo: ['busy', 'syncop', 'shred', 'busy'], outro: ['sparse'] },
  punk: { intro: ['riff'], verse: ['busy', 'medium'], chorus: ['medium', 'sparse'], solo: ['shred', 'busy'], outro: ['sparse'] },
  metal: { intro: ['riff'], verse: ['riff', 'busy'], chorus: ['medium', 'sparse'], solo: ['shred', 'shred', 'busy', 'shred'], outro: ['sparse'] },
};

// k bumbo, s caixa, h chimbal fechado, o chimbal aberto/condução, c prato, t triângulo
const DRUMS = {
  rock: {
    intro: { k: 'x.......x.x.....', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' },
    verse: { k: 'x.......x.x.....', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' },
    chorus: { k: 'x.....x.x.x.....', s: '....x.......x...', o: 'x.x.x.x.x.x.x.x.' },
    solo: { k: 'x.x...x.x.x...x.', s: '....x.......x...', o: 'x.x.x.x.x.x.x.x.' },
  },
  synthwave: {
    intro: { k: 'x.......x.......', s: '....x.......x...', h: '..x...x...x...x.' },
    verse: { k: 'x.......x.x.....', s: '....x.......x...', h: 'xxxxxxxxxxxxxxxx' },
    chorus: { k: 'x...x...x...x...', s: '....x.......x...', h: 'xxxxxxxxxxxxxxxx' },
    solo: { k: 'x...x...x...x...', s: '....x.......x...', h: 'xxxxxxxxxxxxxxxx' },
  },
  baiao: {
    intro: { k: 'x..x..x.x..x..x.', s: '....x.......x...', t: 'xxxxxxxxxxxxxxxx' },
    verse: { k: 'x..x..x.x..x..x.', s: '....x.......x...', t: 'xxxxxxxxxxxxxxxx' },
    chorus: { k: 'x..x..x.x..x..x.', s: '....x..x....x..x', t: 'xxxxxxxxxxxxxxxx' },
    solo: { k: 'x..x..x.x..x..x.', s: '....x..x....x..x', t: 'xxxxxxxxxxxxxxxx' },
  },
  punk: {
    intro: { k: 'x...x...x...x...', s: '..x...x...x...x.', h: 'x.x.x.x.x.x.x.x.' },
    verse: { k: 'x...x...x...x...', s: '..x...x...x...x.', h: 'x.x.x.x.x.x.x.x.' },
    chorus: { k: 'x.x...x.x.x...x.', s: '....x.......x...', o: 'x.x.x.x.x.x.x.x.' },
    solo: { k: 'x...x...x...x...', s: '..x...x...x...x.', o: 'x.x.x.x.x.x.x.x.' },
  },
  metal: {
    intro: { k: 'x.xxx.xxx.xxx.xx', s: '....x.......x...', h: 'x...x...x...x...' },
    verse: { k: 'x.xxx.xxx.xxx.xx', s: '....x.......x...', h: 'x...x...x...x...' },
    chorus: { k: 'xxxxxxxxxxxxxxxx', s: '....x.......x...', c: 'x...x...x...x...' },
    solo: { k: 'xxxxxxxxxxxxxxxx', s: '..x...x...x...x.', o: 'x.x.x.x.x.x.x.x.' },
  },
};

export const LEAD_TONE = {
  rock: { wave: 'sawtooth', drive: 45, lp: 3600, level: 0.2, rev: 0.16, delay: 0.05 },
  punk: { wave: 'sawtooth', drive: 70, lp: 3300, level: 0.19, rev: 0.1, delay: 0 },
  metal: { wave: 'sawtooth', drive: 110, lp: 3900, level: 0.19, rev: 0.18, delay: 0.08 },
  baiao: { wave: 'sawtooth', drive: 14, lp: 3000, level: 0.22, rev: 0.2, delay: 0.06 },
  synthwave: { wave: 'square', drive: 2, lp: 4200, level: 0.2, rev: 0.3, delay: 0.32, padDelay: 0.25 },
};

export const STYLE_LABEL = { rock: 'Rock', synthwave: 'Synthwave', baiao: 'Baião elétrico', punk: 'Punk', metal: 'Metal', mp3: 'MP3' };

const FORM_DEFAULT = [['intro', 4], ['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['solo', 8], ['chorus', 8], ['outro', 4]];

export const CATALOG = [
  {
    id: 'estrada-de-neon', title: 'Estrada de Neon', artist: 'Turbo 1987', style: 'synthwave', bpm: 100, tonic: 69,
    scale: 'minor', leadScale: 'minor', stars: 1, seed: 1001,
    prog: { intro: [0, 5, 2, 6], verse: [0, 5, 2, 6], chorus: [5, 2, 6, 0], solo: [0, 3, 5, 6], outro: [5, 2, 6, 0] },
    form: [['intro', 4], ['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['solo', 8], ['outro', 4]],
  },
  {
    id: 'riff-do-vilao', title: 'Riff do Vilão', artist: 'Os Malfeitores', style: 'rock', bpm: 126, tonic: 64,
    scale: 'minor', leadScale: 'minorPent', stars: 2, seed: 2002,
    prog: { intro: [0, 0, 6, 5], verse: [0, 0, 6, 5], chorus: [5, 6, 0, 0], solo: [0, 6, 5, 6], outro: [5, 6, 0, 0] },
  },
  {
    id: 'baiao-eletrico', title: 'Baião Elétrico', artist: 'Trio Sertão Fuzz', style: 'baiao', bpm: 118, tonic: 62,
    scale: 'mixolydian', leadScale: 'mixolydian', stars: 3, seed: 3003,
    prog: { intro: [0, 0, 6, 0], verse: [0, 0, 6, 0], chorus: [3, 0, 6, 0], solo: [0, 6, 3, 0], outro: [3, 0, 6, 0] },
  },
  {
    id: 'furia-no-asfalto', title: 'Fúria no Asfalto', artist: 'Cruz Credo', style: 'punk', bpm: 172, tonic: 64,
    scale: 'major', leadScale: 'majorPent', stars: 4, seed: 4004,
    prog: { intro: [0, 4, 5, 3], verse: [0, 4, 5, 3], chorus: [3, 4, 0, 0], solo: [5, 3, 0, 4], outro: [3, 4, 0, 0] },
    form: [['intro', 4], ['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['solo', 8], ['chorus', 8], ['chorus', 8], ['outro', 4]],
  },
  {
    id: 'sinfonia-do-caos', title: 'Sinfonia do Caos', artist: 'Legião Sombria', style: 'metal', bpm: 148, tonic: 62,
    scale: 'harmonicMinor', leadScale: 'harmonicMinor', stars: 5, seed: 5005,
    prog: { intro: [0, 0, 5, 4], verse: [0, 0, 5, 4], chorus: [5, 3, 4, 0], solo: [0, 5, 3, 4], outro: [5, 3, 4, 0] },
    form: [['intro', 4], ['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['solo', 8], ['solo', 8], ['chorus', 8], ['outro', 4]],
  },
];

// ---------------------------------------------------------------- música aleatória
const RANDOM_STYLE = {
  rock: { bpm: [112, 140], scales: [['minor', 'minorPent'], ['dorian', 'minorPent'], ['minor', 'minor']] },
  synthwave: { bpm: [92, 116], scales: [['minor', 'minor'], ['dorian', 'dorian']] },
  baiao: { bpm: [108, 128], scales: [['mixolydian', 'mixolydian']] },
  punk: { bpm: [160, 188], scales: [['major', 'majorPent'], ['major', 'major']] },
  metal: { bpm: [138, 168], scales: [['harmonicMinor', 'harmonicMinor'], ['minor', 'minorPent']] },
};
const PROG_POOLS = {
  minor: [[0, 5, 2, 6], [0, 3, 6, 0], [0, 6, 5, 6], [0, 3, 4, 0], [5, 6, 0, 0], [0, 5, 3, 4]],
  dorian: [[0, 3, 0, 3], [0, 6, 3, 0], [0, 3, 6, 0]],
  harmonicMinor: [[0, 5, 3, 4], [0, 3, 4, 0], [0, 0, 5, 4]],
  mixolydian: [[0, 6, 3, 0], [0, 0, 6, 3], [3, 0, 6, 0]],
  major: [[0, 4, 5, 3], [0, 3, 4, 3], [0, 5, 3, 4], [3, 4, 0, 0]],
};
const TITLE_A = ['Riff', 'Lamento', 'Grito', 'Fúria', 'Pesadelo', 'Dança', 'Balada', 'Marcha', 'Rugido', 'Feitiço', 'Trovão', 'Veneno'];
const TITLE_B = ['do Vilão', 'de Neon', 'Sem Freio', 'da Meia-Noite', 'do Abismo', 'Elétrico', 'Proibido', 'do Sertão', 'Infernal', 'Cromado', 'Radioativo', 'de Aço'];
const TONICS = [60, 62, 64, 65, 67, 69];

export function randomDef(seed) {
  const r = new RNG((seed ^ 0x5bd1e995) >>> 0);
  const style = r.pick(Object.keys(RANDOM_STYLE));
  const cfg = RANDOM_STYLE[style];
  const [scale, leadScale] = r.pick(cfg.scales);
  const pool = PROG_POOLS[scale];
  const bpm = r.int(cfg.bpm[0], cfg.bpm[1]);
  const verse = r.pick(pool);
  const chorus = r.pick(pool);
  const solo = r.pick(pool);
  const stars = Math.max(1, Math.min(5, Math.round((bpm - 90) / 22) + (style === 'metal' ? 1 : 0) + 1));
  return {
    id: 'random',
    title: `${r.pick(TITLE_A)} ${r.pick(TITLE_B)}`,
    artist: `Gerada pela seed ${seed}`,
    style, bpm, tonic: r.pick(TONICS), scale, leadScale, stars, seed: seed >>> 0,
    prog: { intro: verse, verse, chorus, solo, outro: chorus },
  };
}

export function songDef(sel) {
  if (sel.id === 'random') return randomDef(sel.seed || 1);
  return CATALOG.find((s) => s.id === sel.id) || CATALOG[1];
}

const cache = new Map();
export function getSong(sel) {
  if (isUpload(sel.id)) return uploadedSong(sel.id); // MP3 enviado (library.js)
  const key = sel.id === 'random' ? `random:${sel.seed}` : sel.id;
  if (!cache.has(key)) cache.set(key, generateSong(songDef(sel)));
  return cache.get(key);
}

// ---------------------------------------------------------------- teoria
function chordOf(def, deg) {
  const sc = SCALES[def.scale];
  const tonicPc = def.tonic % 12;
  const pcAt = (d) => (tonicPc + sc[((d % 7) + 7) % 7]) % 12;
  const rootPc = pcAt(deg);
  const pcs = [rootPc, pcAt(deg + 2), pcAt(deg + 4)];
  const root = 57 + ((rootPc - 9 + 12) % 12);
  const third = root + ((pcs[1] - rootPc + 12) % 12);
  const fifth = third + ((pcs[2] - pcs[1] + 12) % 12);
  return {
    deg, rootPc, pcs,
    bass: 33 + ((rootPc - 9 + 12) % 12),
    pow: 40 + ((rootPc - 4 + 12) % 12),
    triad: [root, third, fifth],
  };
}

function parseRhythm(pat) {
  const out = [];
  for (let i = 0; i < 16; i++) {
    if (pat[i] !== 'x') continue;
    let d = 1;
    while (i + d < 16 && pat[i + d] === '-') d++;
    out.push({ step: i, dur: d });
  }
  return out;
}

function nearestPcIdx(rng, P, cur, pcs, lo, hi) {
  const cands = [];
  for (let i = lo; i <= hi; i++) if (pcs.includes(P[i] % 12)) cands.push(i);
  if (!cands.length) return cur;
  cands.sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur) || a - b);
  return cands.length > 1 && rng.chance(0.3) ? cands[1] : cands[0];
}

function phrase(rng, nBars, tierAt, chords, P, lo, hi, startIdx, endOnRoot) {
  let cur = Math.max(lo, Math.min(hi, startIdx));
  let dir = rng.chance(0.5) ? 1 : -1;
  const out = [];
  for (let b = 0; b < nBars; b++) {
    const onsets = parseRhythm(rng.pick(RHYTHMS[tierAt(b)]));
    const ch = chords[b % chords.length];
    for (const o of onsets) {
      const strong = o.step % 8 === 0;
      if (strong || o.dur >= 6 || out.length === 0) {
        cur = nearestPcIdx(rng, P, cur, ch.pcs, lo, hi);
      } else {
        const s = rng.pick([1, 1, 1, 1, 2, 2, 0, 3]);
        if (rng.chance(0.22)) dir = -dir;
        let n = cur + dir * s;
        if (n > hi || n < lo) {
          dir = -dir;
          n = cur + dir * s;
        }
        cur = Math.max(lo, Math.min(hi, n));
      }
      out.push({ bar: b, step: o.step, dur: o.dur, idx: cur, ch: false });
    }
  }
  if (endOnRoot && out.length) {
    const last = out[out.length - 1];
    last.idx = nearestPcIdx(rng, P, last.idx, [chords[(nBars - 1) % chords.length].rootPc], lo, hi);
  }
  return out;
}

function makeMelody(rng, style, role, bars, chords, P, tonicIdx, range) {
  const [lo, hi] = range;
  const tiers = LEAD_TIERS[style][role] || ['medium'];
  const tierAt = (b) => tiers[b % tiers.length];
  const flag = (notes, test, p) => notes.forEach((n) => (n.ch = test(n) && rng.chance(p)));

  if (role === 'intro') {
    const rb = Math.min(2, bars);
    const riff = phrase(rng, rb, tierAt, chords, P, lo, hi, lo + 2, true);
    flag(riff, (n) => n.step % 8 === 0, 0.7);
    const out = [];
    for (let rep = 0; rep * rb < bars; rep++) {
      for (const n of riff) if (n.bar + rep * rb < bars) out.push({ ...n, bar: n.bar + rep * rb });
    }
    return out;
  }
  if (role === 'outro') {
    const body = phrase(rng, bars - 1, () => 'sparse', chords, P, lo, hi, tonicIdx, true);
    flag(body, (n) => n.step % 8 === 0 && n.dur >= 4, 0.5);
    const last = body.length ? body[body.length - 1].idx : tonicIdx;
    body.push({ bar: bars - 1, step: 0, dur: 14, idx: nearestPcIdx(rng, P, last, [chords[bars - 1].rootPc], lo, hi), ch: true });
    return body;
  }
  if (role === 'solo') {
    const notes = phrase(rng, bars, tierAt, chords, P, lo, hi, Math.round((lo + hi) / 2), true);
    const last = notes[notes.length - 1];
    if (last) last.dur = Math.max(last.dur, 16 - last.step);
    return notes;
  }
  // verso / refrão: frase A + repetição com final resolvendo na tônica
  const half = Math.max(1, Math.floor(bars / 2));
  const start = role === 'chorus' ? Math.min(hi, tonicIdx + 3) : tonicIdx;
  const A = phrase(rng, half, tierAt, chords.slice(0, half), P, lo, hi, start, false);
  if (role === 'chorus') flag(A, (n) => n.step % 8 === 0 && n.dur >= 4, 0.6);
  else flag(A, (n) => n.step % 8 === 0 && n.dur >= 6, 0.35);
  const lastA = A.length ? A[A.length - 1].idx : start;
  const end = phrase(rng, 1, () => 'sparse', [chords[bars - 1]], P, lo, hi, lastA, true).map((n) => ({ ...n, bar: bars - 1 }));
  return [...A, ...A.filter((n) => n.bar < half - 1).map((n) => ({ ...n, bar: n.bar + half })), ...end];
}

// ---------------------------------------------------------------- acompanhamento
function drumsBar(style, role, t0, sd, ev, first, fill) {
  const set = DRUMS[style][role] || DRUMS[style][role === 'outro' ? 'chorus' : 'verse'];
  for (let s = 0; s < 16; s++) {
    const t = t0 + s * sd;
    if (fill && s >= 12) {
      ev.push({ t, i: 'snare', v: 0.45 + (s - 12) * 0.12 });
      ev.push({ t, i: 'tom', f: [210, 170, 130, 100][s - 12], v: 0.7 });
      continue;
    }
    if (first && s === 0) ev.push({ t, i: 'crash', v: 0.9 });
    if (set.k && set.k[s] === 'x') ev.push({ t, i: 'kick', v: style === 'metal' && set.k === 'xxxxxxxxxxxxxxxx' ? 0.7 : 1 });
    if (set.s && set.s[s] === 'x') ev.push({ t, i: 'snare', v: style === 'baiao' ? (s % 4 === 0 ? 0.5 : 0.3) : 0.9 });
    if (set.h && set.h[s] === 'x') ev.push({ t, i: 'hat', v: s % 4 === 0 ? 0.5 : 0.3 });
    if (set.o && set.o[s] === 'x') ev.push({ t, i: 'hat', v: s % 4 === 0 ? 0.45 : 0.35, open: true });
    if (set.c && set.c[s] === 'x' && !(first && s === 0)) ev.push({ t, i: 'crash', v: 0.35 });
    if (set.t && set.t[s] === 'x') ev.push({ t, i: 'tri', v: s % 4 === 2 ? 0.9 : 0.5, open: s % 4 === 2 });
  }
}

function bassBar(style, role, t0, sd, ch, ev) {
  const r = ch.bass;
  const add = (step, m, len, v = 0.9) => ev.push({ t: t0 + step * sd, i: 'bass', m, d: len * sd, v });
  switch (style) {
    case 'synthwave':
      for (let s = 0; s < 16; s += 2) add(s, s % 4 === 2 ? r + 12 : r, 1.6, s % 4 === 0 ? 0.9 : 0.7);
      break;
    case 'baiao':
      [[0, r, 2.8], [3, r + 7, 2.8], [6, r + 12, 1.8], [8, r, 2.8], [11, r + 7, 2.8], [14, r + 12, 1.8]].forEach(([s, m, l]) => add(s, m, l));
      break;
    case 'metal':
      if (role === 'verse' || role === 'intro') {
        parseRhythm('x.xxx.xxx.xxx.xx').forEach((o) => add(o.step, r, 0.9));
        break;
      }
    // fallthrough
    default:
      for (let s = 0; s < 16; s += 2) add(s, s === 14 && style === 'rock' ? r + 7 : r, 1.8);
  }
}

function compBar(style, role, t0, sd, ch, ev) {
  const pow = (step, len, v, mute) => ev.push({ t: t0 + step * sd, i: 'pow', m: ch.pow, d: len * sd, v, mute: !!mute });
  switch (style) {
    case 'rock':
      if (role === 'verse' || role === 'intro') for (let s = 0; s < 16; s += 2) pow(s, 0.9, 0.55, true);
      else [[0, 6], [6, 2], [8, 8]].forEach(([s, l]) => pow(s, l, 0.7));
      break;
    case 'punk':
      for (let s = 0; s < 16; s += 2) pow(s, 1.8, 0.6, role === 'verse');
      break;
    case 'metal':
      if (role === 'verse' || role === 'intro') parseRhythm('x.xxx.xxx.xxx.xx').forEach((o) => pow(o.step, 0.9, 0.55, true));
      else [[0, 8], [8, 8]].forEach(([s, l]) => pow(s, l, 0.7));
      break;
    case 'synthwave': {
      ev.push({ t: t0, i: 'pad', ms: ch.triad, d: 16 * sd, v: 0.5 });
      if (role !== 'intro') {
        const arp = [ch.triad[0], ch.triad[1], ch.triad[2], ch.triad[0] + 12, ch.triad[2], ch.triad[1]];
        const stepSize = role === 'verse' ? 2 : 1;
        for (let s = 0, k = 0; s < 16; s += stepSize, k++) ev.push({ t: t0 + s * sd, i: 'pluck', m: arp[k % arp.length] + 12, d: sd * stepSize * 0.9, v: 0.35 });
      }
      break;
    }
    case 'baiao':
      for (const s of [2, 6, 10, 14]) ev.push({ t: t0 + s * sd, i: 'acc', ms: ch.triad, d: 1.6 * sd, v: 0.45 });
      if (role === 'chorus' || role === 'solo') ev.push({ t: t0, i: 'acc', ms: ch.triad.map((m) => m - 12), d: 15 * sd, v: 0.18 });
      break;
  }
}

function finalBar(style, t0, sd, ch, ev) {
  ev.push({ t: t0, i: 'crash', v: 1 }, { t: t0, i: 'kick', v: 1 }, { t: t0, i: 'bass', m: ch.bass, d: 16 * sd, v: 0.9 });
  if (style === 'synthwave') ev.push({ t: t0, i: 'pad', ms: ch.triad, d: 20 * sd, v: 0.6 });
  else if (style === 'baiao') ev.push({ t: t0, i: 'acc', ms: ch.triad, d: 16 * sd, v: 0.4 });
  else ev.push({ t: t0, i: 'pow', m: ch.pow, d: 16 * sd, v: 0.8, mute: false });
}

// ---------------------------------------------------------------- montagem
export function generateSong(def) {
  const rng = new RNG(def.seed >>> 0);
  const beatDur = 60 / def.bpm;
  const sd = beatDur / 4;
  const barDur = beatDur * 4;
  const leadSc = SCALES[def.leadScale || def.scale];
  const P = [];
  for (let m = def.tonic - 5; m <= def.tonic + 19; m++) if (leadSc.includes((((m - def.tonic) % 12) + 12) % 12)) P.push(m);
  const tonicIdx = P.indexOf(def.tonic);
  const idxBelow = (m) => {
    let k = 0;
    for (let i = 0; i < P.length; i++) if (P[i] <= m) k = i;
    return k;
  };
  const ranges = {
    intro: [0, idxBelow(def.tonic + 7)],
    verse: [0, idxBelow(def.tonic + 12)],
    chorus: [tonicIdx, P.length - 1],
    solo: [0, P.length - 1],
    outro: [0, idxBelow(def.tonic + 12)],
  };
  const form = def.form || FORM_DEFAULT;
  const backing = [];
  const lead = [];
  const sections = [];
  for (let b = 0; b < 4; b++) backing.push({ t: b * beatDur, i: 'click', v: b === 0 ? 1 : 0.7 });

  let bar = 1; // compasso 0 = contagem das baquetas
  let pp = 0;
  const melCache = {};
  const seen = {};
  form.forEach(([role, bars], si) => {
    seen[role] = (seen[role] || 0) + 1;
    const prog = def.prog[role] || def.prog.verse;
    const chords = Array.from({ length: bars }, (_, k) => chordOf(def, prog[k % prog.length]));
    sections.push({ role, bar, bars, t: bar * barDur });

    const key = `${role}:${bars}`;
    let mel;
    if ((role === 'verse' || role === 'chorus') && melCache[key]) mel = melCache[key];
    else {
      mel = makeMelody(rng, def.style, role, bars, chords, P, tonicIdx, ranges[role] || ranges.verse);
      if (role === 'verse' || role === 'chorus') melCache[key] = mel;
    }

    let ppBars = null;
    if (role === 'chorus') ppBars = [0, 1];
    else if (role === 'solo') ppBars = [bars - 2, bars - 1];
    else if (role === 'verse' && seen.verse >= 2) ppBars = [4, 5];
    const phraseId = ppBars ? pp++ : -1;

    for (const n of mel) {
      const gb = bar + n.bar;
      lead.push({
        t: gb * barDur + n.step * sd,
        d: n.dur * sd,
        m: P[n.idx],
        idx: n.idx,
        step: n.step,
        gstep: gb * 16 + n.step,
        ch: n.ch,
        pp: ppBars && n.bar >= ppBars[0] && n.bar <= ppBars[1] ? phraseId : -1,
      });
    }

    const lastSection = si === form.length - 1;
    for (let k = 0; k < bars; k++) {
      const t0 = (bar + k) * barDur;
      if (lastSection && k === bars - 1) {
        finalBar(def.style, t0, sd, chords[k], backing);
        continue;
      }
      drumsBar(def.style, role, t0, sd, backing, k === 0, k === bars - 1 && !lastSection);
      bassBar(def.style, role, t0, sd, chords[k], backing);
      compBar(def.style, role, t0, sd, chords[k], backing);
    }
    bar += bars;
  });

  backing.sort((a, b) => a.t - b.t);
  lead.sort((a, b) => a.t - b.t);
  const chorus = sections.find((s) => s.role === 'chorus') || sections[1];
  return {
    id: def.id,
    seed: def.seed,
    title: def.title,
    artist: def.artist,
    style: def.style,
    stars: def.stars,
    bpm: def.bpm,
    beatDur,
    stepDur: sd,
    barDur,
    duration: bar * barDur + 2.5,
    sections,
    backing,
    lead,
    P,
    tone: LEAD_TONE[def.style],
    previewT: chorus.t,
  };
}

export function formatTime(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
