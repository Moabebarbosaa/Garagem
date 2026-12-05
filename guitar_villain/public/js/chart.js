// Guitar Villain — transforma a melodia da guitarra em notas jogáveis para cada dificuldade.
export const DIFFS = {
  easy: { label: 'Fácil', lanes: 3, gap: 4, gapS: 0.34, chords: false },
  medium: { label: 'Médio', lanes: 4, gap: 3, gapS: 0.2, chords: false },
  hard: { label: 'Difícil', lanes: 5, gap: 2, gapS: 0.12, chords: 'strong' },
  expert: { label: 'Expert', lanes: 5, gap: 1, gapS: 0.06, chords: true },
};
export const DIFF_ORDER = ['easy', 'medium', 'hard', 'expert'];

// Instrumentos tocáveis. As músicas da casa só têm guitarra; as enviadas com faixas separadas podem ter todos,
// mais a pista Geral, que segue a música inteira passando pelo instrumento que estiver tocando em cada trecho.
export const PARTS = ['full', 'guitar', 'bass', 'keys', 'drums'];
export const PART_LABEL = { full: 'Geral', guitar: 'Guitarra', bass: 'Baixo', keys: 'Teclado', drums: 'Bateria' };

/** Instrumentos que dá para tocar nesta música. */
export function partsOf(song) {
  if (!song.parts) return ['guitar'];
  return PARTS.filter((k) => song.parts[k]);
}

/** O instrumento pedido, se a música tiver; senão a Geral; senão guitarra; senão o primeiro que houver. */
export function pickPart(song, want) {
  const list = partsOf(song);
  if (list.includes(want)) return want;
  return ['full', 'guitar'].find((k) => list.includes(k)) || list[0] || 'guitar';
}

const priority = (s) => (s % 16 === 0 ? 4 : s % 8 === 0 ? 3 : s % 4 === 0 ? 2 : s % 2 === 0 ? 1 : 0);

const cache = new Map();

export function buildChart(song, diffKey, partKey = 'guitar') {
  const pk = pickPart(song, partKey);
  const key = `${song.id}:${song.seed}:${pk}:${diffKey}`;
  if (cache.has(key)) return cache.get(key);
  const D = DIFFS[diffKey] || DIFFS.medium;
  const part = song.parts?.[pk];
  const lead = part ? part.lead : song.lead;
  const chart = part?.kind === 'drums' ? drumChart(lead, D, diffKey) : leadChart(lead, song.stepDur, D, diffKey);
  chart.part = pk;
  if (!song.pending && !song.draft) cache.set(key, chart); // MP3 ainda baixando ou em análise: não guarda
  return chart;
}

/** Guitarra, baixo e teclado: a altura das notas decide a cor. */
function leadChart(lead, stepDur, D, diffKey) {
  const L = D.lanes;

  // 1) escolhe quais notas entram: tempos fortes primeiro, respeitando o espaçamento mínimo
  const order = lead.map((_, i) => i).sort((a, b) => priority(lead[b].step) - priority(lead[a].step) || lead[a].t - lead[b].t);
  const keep = new Uint8Array(lead.length);
  for (const i of order) {
    let ok = true;
    for (let j = Math.max(0, i - 16); j <= Math.min(lead.length - 1, i + 16); j++) {
      if (j === i || !keep[j]) continue;
      if (Math.abs(lead[j].gstep - lead[i].gstep) < D.gap || Math.abs(lead[j].t - lead[i].t) < D.gapS) {
        ok = false;
        break;
      }
    }
    if (ok) keep[i] = 1;
  }
  const sel = lead.filter((_, i) => keep[i]);

  // 2) pista de cada nota: altura relativa dentro de janelas de 2 compassos (subiu o tom, anda para a direita)
  const lanes = new Array(sel.length);
  const windows = new Map();
  sel.forEach((n, k) => {
    const w = Math.floor(n.gstep / 32);
    if (!windows.has(w)) windows.set(w, []);
    windows.get(w).push(k);
  });
  for (const ks of windows.values()) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const k of ks) {
      lo = Math.min(lo, sel[k].idx);
      hi = Math.max(hi, sel[k].idx);
    }
    const span = hi - lo;
    for (const k of ks) {
      const idx = sel[k].idx;
      lanes[k] = span <= L - 1 ? idx - lo + Math.floor((L - 1 - span) / 2) : Math.round(((idx - lo) / span) * (L - 1));
    }
  }
  for (let k = 1; k < sel.length; k++) {
    const diff = sel[k].idx - sel[k - 1].idx;
    if (diff === 0) lanes[k] = lanes[k - 1];
    else if (lanes[k] === lanes[k - 1]) lanes[k] = Math.max(0, Math.min(L - 1, lanes[k] + Math.sign(diff)));
  }

  // 3) notas, acordes e sustentações
  const notes = [];
  const minSus = Math.max(stepDur * 4 - 1e-6, 0.28);
  sel.forEach((n, k) => {
    let dur = n.d >= minSus ? n.d : 0;
    if (dur > 0 && k + 1 < sel.length) dur = Math.min(dur, sel[k + 1].t - n.t - stepDur);
    if (dur < 0.2) dur = 0;
    const lane = lanes[k];
    notes.push({ t: n.t, lane, dur, pp: n.pp, src: n.src });
    const chord = n.ch && (D.chords === true || (D.chords === 'strong' && n.step % 8 === 0));
    if (chord && L >= 5) notes.push({ t: n.t, lane: lane + 2 <= L - 1 ? lane + 2 : lane - 2, dur, pp: n.pp, src: n.src });
  });
  notes.sort((a, b) => a.t - b.t || a.lane - b.lane);

  return finishChart(notes, L, diffKey);
}

/** Frases de Poder Vilão (precisam de pelo menos 3 notas) e o objeto final do gráfico. */
function finishChart(notes, L, diffKey) {
  const count = new Map();
  for (const n of notes) if (n.pp >= 0) count.set(n.pp, (count.get(n.pp) || 0) + 1);
  for (const n of notes) if (n.pp >= 0 && count.get(n.pp) < 3) n.pp = -1;
  const phrases = new Map();
  for (const n of notes) if (n.pp >= 0) phrases.set(n.pp, (phrases.get(n.pp) || 0) + 1);
  return { diff: diffKey, lanes: L, notes, phrases, total: notes.length };
}

// ---------------------------------------------------------------- bateria
// Peças (bits do campo m): 1 bumbo, 2 caixa, 4 chimbal, 8 tons, 16 pratos.
// Cada cor é uma peça, do grave para o agudo. Com menos cores, as peças parecidas dividem a mesma.
const DRUM_LANES = {
  5: { 1: 0, 2: 1, 4: 2, 8: 3, 16: 4 }, // bumbo, caixa, chimbal, tons, pratos
  4: { 1: 0, 2: 1, 4: 2, 8: 3, 16: 2 }, // pratos junto com o chimbal
  3: { 1: 0, 2: 1, 4: 2, 8: 1, 16: 2 }, // tons junto com a caixa
};
const DRUM_ORDER = [2, 1, 16, 8, 4]; // se não cabe tudo: caixa, bumbo, pratos, tons, chimbal
// grid: só semicolcheias múltiplas disso (4 = semínimas); hatGrid: o mesmo para o chimbal, que é o mais corrido;
// max: peças ao mesmo tempo; laneGap: tempo mínimo na mesma cor; gapS: tempo mínimo entre notas
const DRUM_RULES = {
  easy: { grid: 4, hatGrid: 4, max: 1, laneGap: 0.3, gapS: 0.34 },
  medium: { grid: 2, hatGrid: 4, max: 2, laneGap: 0.18, gapS: 0.16 },
  hard: { grid: 1, hatGrid: 2, max: 2, laneGap: 0.11, gapS: 0.09 },
  expert: { grid: 1, hatGrid: 1, max: 3, laneGap: 0.07, gapS: 0 },
};

function drumChart(lead, D, diffKey) {
  const map = DRUM_LANES[D.lanes] || DRUM_LANES[5];
  const R = DRUM_RULES[diffKey] || DRUM_RULES.medium;
  const lastLane = new Array(5).fill(-Infinity);
  let lastT = -Infinity;
  const notes = [];
  for (const n of lead) {
    if (n.t - lastT < R.gapS) continue;
    const lanes = [];
    for (const piece of DRUM_ORDER) {
      if (!(n.m & piece) || n.gstep % (piece === 4 ? R.hatGrid : R.grid) !== 0) continue;
      const lane = map[piece];
      if (lanes.includes(lane) || n.t - lastLane[lane] < R.laneGap) continue;
      lanes.push(lane);
      if (lanes.length >= R.max) break;
    }
    if (!lanes.length) continue;
    for (const lane of lanes.sort((a, b) => a - b)) {
      notes.push({ t: n.t, lane, dur: 0, pp: n.pp });
      lastLane[lane] = n.t;
    }
    lastT = n.t;
  }
  return finishChart(notes, D.lanes, diffKey);
}
