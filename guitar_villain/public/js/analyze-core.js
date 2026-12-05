// Guitar Villain — análise de áudio em JavaScript puro (sem bibliotecas).
//
// Recebe o áudio de um MP3 já decodificado (mono, 22 050 Hz) e devolve batidas, BPM e as notas
// no mesmo formato de song.lead das músicas geradas, para o chart.js montar as dificuldades.
//
// Etapas:
//   1. Fluxo espectral (um SuperFlux simplificado): mede quanto o espectro "acende" de um quadro
//      para o outro. Os picos dessa curva são os ataques (onsets) das notas.
//   2. Autocorrelação da curva de ataques → BPM. Programação dinâmica (Ellis, 2007) → onde cai
//      cada batida, mesmo que o andamento oscile um pouco.
//   3. Cada ataque ganha uma altura (soma de harmônicos sobre um espectro "branqueado") e uma
//      duração (enquanto a mesma altura continua soando).
//   4. Os ataques são encaixados na grade de semicolcheias criada a partir das batidas.
//
// Roda num Web Worker (analyze-worker.js) e também no Node, para testes.

export const ANALYSIS_SR = 22050;
export const ANALYSIS_VERSION = 2;

const HOP = 256; // 11,6 ms por quadro
const FPS = ANALYSIS_SR / HOP;
const WIN = 1024; // janela do fluxo espectral (46 ms)
const LAG = 2; // compara cada quadro com o de 2 quadros atrás
const PITCH_N = 4096; // janela para a altura da nota (186 ms)
const SUS_N = 2048; // janela para acompanhar a sustentação (93 ms)
const SUS_HOP = 1024; // um quadro de sustentação a cada 46 ms
const SUS_CONF = 1.6; // só notas com altura bem definida viram notas longas
const MAX_PER_BAR = 10; // limite de notas por compasso (de 16 semicolcheias)
const ONSET_BIAS = 0.005; // ajuste fino do instante do ataque (s), medido nos testes

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ---------------------------------------------------------------- FFT
/** FFT real de tamanho n (potência de 2) com janela de Hann; devolve o módulo de cada faixa. */
function makeFFT(n) {
  const bits = Math.round(Math.log2(n));
  const half = n >> 1;
  const cs = new Float64Array(half);
  const sn = new Float64Array(half);
  for (let i = 0; i < half; i++) {
    cs[i] = Math.cos((2 * Math.PI * i) / n);
    sn[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r = (r << 1) | ((i >>> b) & 1);
    rev[i] = r;
  }
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const norm = 4 / n; // seno de amplitude A → módulo ≈ A

  /** Módulo do espectro da janela centrada na amostra `center` (fora do sinal conta como silêncio). */
  return function spectrum(signal, center, out) {
    const start = center - half;
    for (let i = 0; i < n; i++) {
      const j = start + i;
      re[rev[i]] = j >= 0 && j < signal.length ? signal[j] * win[i] : 0;
      im[rev[i]] = 0;
    }
    for (let size = 2; size <= n; size <<= 1) {
      const h = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + h; j++, k += step) {
          const xr = re[j + h];
          const xi = im[j + h];
          const tr = xr * cs[k] + xi * sn[k];
          const ti = xi * cs[k] - xr * sn[k];
          re[j + h] = re[j] - tr;
          im[j + h] = im[j] - ti;
          re[j] += tr;
          im[j] += ti;
        }
      }
    }
    for (let k = 0; k <= half; k++) out[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * norm;
    return out;
  };
}

// ---------------------------------------------------------------- utilidades
function percentile(arr, p) {
  const a = Float64Array.from(arr).sort();
  if (!a.length) return 0;
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
}

function median(arr) {
  return percentile(arr, 0.5);
}

/** Média móvel de x em [i-pre, i+post] usando somas acumuladas. */
function movingAverage(x, pre, post) {
  const n = x.length;
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + x[i];
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - pre);
    const b = Math.min(n - 1, i + post);
    out[i] = (cum[b + 1] - cum[a]) / (b - a + 1);
  }
  return out;
}

function upperBound(arr, v) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---------------------------------------------------------------- altura (pitch)
const HARMONICS = 8;
const HARM_DECAY = 0.8;
const HARM_MAX_HZ = 5000;

/** Espectro "branqueado": raiz do módulo menos a média local, para os picos (harmônicos) se destacarem. */
function whiten(mag, binHz, out) {
  const n = mag.length;
  const w = Math.max(2, Math.round(60 / binHz));
  const cum = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) cum[k + 1] = cum[k] + Math.sqrt(mag[k]);
  for (let k = 0; k < n; k++) {
    const a = Math.max(0, k - w);
    const b = Math.min(n - 1, k + w);
    const v = Math.sqrt(mag[k]) - (cum[b + 1] - cum[a]) / (b - a + 1);
    out[k] = v > 0 ? v : 0;
  }
  return out;
}

/**
 * Soma ponderada dos harmônicos de uma nota MIDI (tolerância de ±0,5 semitom).
 * Uma nota de verdade tem harmônicos ímpares (1º, 3º, 5º…). A oitava de baixo só "ganha" com os pares
 * (que são os harmônicos da nota real), então ela é penalizada quando faltam os ímpares.
 */
function harmonicSum(white, binHz, m) {
  const f0 = mtof(m);
  let odd = 0;
  let even = 0;
  let w = 1;
  for (let h = 1; h <= HARMONICS; h++, w *= HARM_DECAY) {
    const f = f0 * h;
    if (f > HARM_MAX_HZ) break;
    const a = Math.max(1, Math.floor((f * 0.9715) / binHz));
    const b = Math.min(white.length - 1, Math.ceil((f * 1.0293) / binHz));
    let best = 0;
    for (let k = a; k <= b; k++) if (white[k] > best) best = white[k];
    if (h % 2) odd += w * best;
    else even += w * best;
  }
  const s = odd + even;
  return s * Math.min(1, (2 * odd) / (s + 1e-12));
}

// ---------------------------------------------------------------- perfis por instrumento
/**
 * Cada faixa é ouvida de um jeito: banda de frequência dos ataques, faixa de alturas possível
 * e se o silêncio entre as notas deve ser ignorado (faixas separadas têm "vazamento" baixinho).
 *   mix   — a música inteira (MP3 único): notas para a guitarra
 *   beats — a música inteira só para achar as batidas (quando há faixas separadas)
 */
export const PROFILES = {
  mix: { fluxLo: 100, fluxHi: 5000, pitchLo: 45, pitchHi: 88, notes: true },
  beats: { fluxLo: 100, fluxHi: 5000, notes: false },
  guitar: { fluxLo: 80, fluxHi: 6000, pitchLo: 40, pitchHi: 88, notes: true, gate: true },
  keys: { fluxLo: 60, fluxHi: 6000, pitchLo: 36, pitchHi: 96, notes: true, gate: true },
  // no baixo, pular uma oitava é comum (e não erro de detecção): só corrige oitava se a outra for quase tão forte
  bass: { fluxLo: 30, fluxHi: 3000, pitchLo: 28, pitchHi: 64, notes: true, gate: true, octaveFold: 0.9 },
  // bateria: cada banda (graves, médios, agudos) acha os próprios ataques, para o chimbal baixinho não sumir
  drums: { fluxLo: 30, fluxHi: 10000, drums: true, gate: true, bands: [[30, 150], [150, 4000], [5000, 10500]] },
};

// peças da bateria (bits do campo m das notas de bateria)
export const DRUM = { kick: 1, snare: 2, hihat: 4, tom: 8, cymbal: 16 };

// ---------------------------------------------------------------- 1) curvas de ataque
/**
 * Primeira parte da análise (a mais pesada): curvas de ataque e, conforme o perfil,
 * os ataques com altura e duração (ou com as peças da bateria).
 * O resultado fica guardado para refazer só a grade de batidas se o jogador pedir ½× ou 2× no BPM.
 */
export function prepare(samples, onProgress = () => {}, profileKey = 'mix') {
  const P = PROFILES[profileKey] || PROFILES.mix;
  const sr = ANALYSIS_SR;
  const n = samples.length;
  const duration = n / sr;
  const frames = Math.floor(n / HOP) + 1;
  const nb = WIN / 2 + 1;
  const binHz = sr / WIN;
  const fft = makeFFT(WIN);
  const mag = new Float64Array(nb);
  const kLo = Math.max(1, Math.round(P.fluxLo / binHz));
  const kHi = Math.min(nb - 2, Math.round(P.fluxHi / binHz));
  const lLo = Math.max(1, Math.round(35 / binHz));
  const lHi = Math.round(150 / binHz);
  const kTop = Math.min(nb - 1, Math.max(kHi, ...(P.bands || []).map(([, hi]) => Math.round(hi / binHz))) + 1);
  const ring = [new Float64Array(nb), new Float64Array(nb), new Float64Array(nb)];
  const flux = new Float32Array(frames);
  // volume percebido: energia entre 250 Hz e 5 kHz (o grave do baixo pesa pouco para o ouvido)
  const loud = new Float32Array(frames);
  const pLo = Math.round(250 / binHz);
  const pHi = Math.round(5000 / binHz);
  const bandBins = (P.bands || []).map(([lo, hi]) => [Math.max(1, Math.round(lo / binHz)), Math.min(nb - 2, Math.round(hi / binHz))]);
  const bandFlux = bandBins.map(() => new Float32Array(frames));
  const low = new Float32Array(frames);
  const rms = new Float32Array(frames);

  for (let i = 0; i < frames; i++) {
    fft(samples, i * HOP, mag);
    let en = 0;
    for (let k = pLo; k <= pHi; k++) en += mag[k] * mag[k];
    loud[i] = en;
    const cur = ring[i % 3];
    for (let k = 0; k <= kTop; k++) cur[k] = Math.log1p(10 * mag[k]);
    if (i >= LAG) {
      const prev = ring[(i - LAG) % 3];
      let f = 0;
      for (let k = kLo; k <= kHi; k++) {
        const p = Math.max(prev[k - 1], prev[k], prev[k + 1]);
        const d = cur[k] - p;
        if (d > 0) f += d;
      }
      flux[i] = f;
      for (let q = 0; q < bandBins.length; q++) {
        let bf = 0;
        for (let k = bandBins[q][0]; k <= bandBins[q][1]; k++) {
          const d = cur[k] - Math.max(prev[k - 1], prev[k], prev[k + 1]);
          if (d > 0) bf += d;
        }
        bandFlux[q][i] = bf;
      }
      let g = 0;
      for (let k = lLo; k <= lHi; k++) {
        const d = cur[k] - prev[k];
        if (d > 0) g += d;
      }
      low[i] = g;
    }
    let e = 0;
    const s0 = i * HOP;
    const s1 = Math.min(n, s0 + HOP);
    for (let j = s0; j < s1; j++) e += samples[j] * samples[j];
    rms[i] = Math.sqrt(e / HOP);
    if (i % 4000 === 0) onProgress((0.4 * i) / frames, 'Ouvindo os ataques…');
  }

  // curva normalizada (0..1) para achar os picos; com bandas, vale a banda que mais subiu
  const env = new Float32Array(frames);
  const curves = bandFlux.length ? bandFlux : [flux];
  for (const c of curves) {
    const scale = percentile(c, 0.995) || 1;
    for (let i = 0; i < frames; i++) env[i] = Math.max(env[i], Math.min(1, c[i] / scale));
  }
  const A = { version: ANALYSIS_VERSION, profile: profileKey, duration, frames, flux, env, low, rms, loud, onsets: [], bpm0: 0 };
  if (!P.notes && !P.drums) {
    A.bpm0 = estimateBpm(env);
    return A;
  }

  onProgress(0.45, 'Encontrando as notas…');
  let onsets;
  if (bandFlux.length) {
    // cada banda acha os próprios ataques (o chimbal não fica escondido atrás do bumbo e da caixa);
    // ataques de bandas diferentes a menos de 35 ms viram um só
    const all = [];
    for (const c of bandFlux) {
      const scale = percentile(c, 0.995) || 1;
      all.push(...pickOnsets(Float32Array.from(c, (v) => Math.min(1, v / scale)), 0.05));
    }
    all.sort((a, b) => a.t - b.t);
    onsets = [];
    for (const o of all) {
      const last = onsets[onsets.length - 1];
      if (last && o.t - last.t < 0.035) last.s = Math.max(last.s, o.s);
      else onsets.push(o);
    }
  } else onsets = pickOnsets(env);

  // faixa separada: ignora ataques no "silêncio" (vazamento de outros instrumentos, ~30 dB abaixo)
  if (P.gate) {
    const floor = 0.03 * percentile(rms, 0.95);
    onsets = onsets.filter((o) => {
      let m = 0;
      for (let f = o.f; f < Math.min(frames, o.f + 8); f++) if (rms[f] > m) m = rms[f];
      return m >= floor;
    });
  }

  if (P.drums) classifyDrums(samples, onsets, fft);
  else pitchAndSustain(samples, onsets, P, duration, onProgress);
  A.onsets = onsets;
  A.bpm0 = estimateBpm(env);
  return A;
}

/** Altura de cada ataque (soma de harmônicos) e duração (enquanto a mesma altura continua soando). */
function pitchAndSustain(samples, onsets, P, duration, onProgress) {
  const sr = ANALYSIS_SR;
  const n = samples.length;
  const lo = P.pitchLo;
  const nCand = P.pitchHi - lo + 1;
  const pfft = makeFFT(PITCH_N);
  const pBinHz = sr / PITCH_N;
  const pMag = new Float64Array(PITCH_N / 2 + 1);
  const pWhite = new Float64Array(PITCH_N / 2 + 1);
  for (let q = 0; q < onsets.length; q++) {
    const o = onsets[q];
    const center = Math.round((o.t + 0.01) * sr) + PITCH_N / 2;
    whiten(pfft(samples, center, pMag), pBinHz, pWhite);
    const sal = new Float32Array(nCand);
    let best = 0;
    let sum = 0;
    for (let c = 0; c < nCand; c++) {
      sal[c] = harmonicSum(pWhite, pBinHz, lo + c);
      sum += sal[c];
      if (sal[c] > sal[best]) best = c;
    }
    o.sal = sal;
    o.m = lo + best;
    o.conf = sal[best] / (sum / nCand + 1e-9);
    if (q % 200 === 0) onProgress(0.5 + (0.25 * q) / onsets.length, 'Descobrindo a altura das notas…');
  }
  foldOctaves(onsets, lo, P.pitchHi, P.octaveFold || 0.55);

  // duração: mapa de "quanto cada nota está soando" a cada 46 ms; a nota dura enquanto a sua altura
  // continua forte. Ataques de bateria no meio não cortam a nota; o chart.js corta na próxima nota
  // que entrar em cada dificuldade.
  const sfft = makeFFT(SUS_N);
  const sBinHz = sr / SUS_N;
  const sMag = new Float64Array(SUS_N / 2 + 1);
  const sWhite = new Float64Array(SUS_N / 2 + 1);
  const sFrames = Math.floor(n / SUS_HOP) + 1;
  const salMap = new Float32Array(sFrames * nCand);
  for (let f = 0; f < sFrames; f++) {
    whiten(sfft(samples, f * SUS_HOP, sMag), sBinHz, sWhite);
    for (let c = 0; c < nCand; c++) salMap[f * nCand + c] = harmonicSum(sWhite, sBinHz, lo + c);
    if (f % 1500 === 0) onProgress(0.75 + (0.12 * f) / sFrames, 'Medindo as notas longas…');
  }
  const salAt = (f, m) => {
    if (f < 0 || f >= sFrames) return 0;
    const c = m - lo;
    let v = salMap[f * nCand + c];
    if (c > 0) v = Math.max(v, salMap[f * nCand + c - 1]);
    if (c < nCand - 1) v = Math.max(v, salMap[f * nCand + c + 1]);
    return v;
  };
  for (const o of onsets) {
    o.d = 0;
    if (o.conf < SUS_CONF) continue;
    const f0 = Math.round(((o.t + 0.05) * sr) / SUS_HOP);
    const s0 = Math.max(salAt(f0, o.m), salAt(f0 + 1, o.m));
    if (s0 <= 0) continue;
    let f = f0 + 2;
    const fMax = Math.min(sFrames - 1, Math.round(((o.t + 4) * sr) / SUS_HOP));
    while (f <= fMax && salAt(f, o.m) >= 0.45 * s0) f++;
    const end = (f * SUS_HOP) / sr;
    o.d = end - o.t >= 0.25 ? Math.min(4, end - o.t, duration - o.t) : 0;
  }
  for (const o of onsets) delete o.sal;

  // vibrato, bend e eco: um ataque fraco no meio de uma nota que continua soando na mesma altura não é nota nova.
  // Só nas faixas separadas: na música inteira, a bateria deixa a força dos ataques sem sentido para isso.
  if (!P.gate) return;
  const kept = [];
  let held = null;
  for (const o of onsets) {
    if (held && o.t < held.t + held.d && Math.abs(o.m - held.m) <= 1 && o.s < 0.4 * held.s) continue;
    kept.push(o);
    if (!held || o.t >= held.t + held.d || o.s >= 0.4 * held.s) held = o;
  }
  onsets.length = 0;
  onsets.push(...kept);
}

/**
 * Bateria: descobre quais peças tocaram em cada ataque pelo "desenho" do som logo depois dele.
 *   bumbo  — subida forte nos graves, centrada abaixo de ~140 Hz      tons — graves centrados acima disso
 *   caixa  — ruído entre 1,5 e 5 kHz                                   chimbal / pratos — agudos acima de 6 kHz
 *            bem mais fortes que esse ruído; o chimbal some rápido e o prato fica soando
 */
const RING_CYMBAL = 0.4; // fração que sobra em 100 ms acima da qual os agudos são prato
const KICK_MAX_HZ = 140; // surdo bem grave pode cair como bumbo; tons médios e agudos ficam acima

function classifyDrums(samples, onsets, fft) {
  const binHz = ANALYSIS_SR / WIN;
  const bin = (hz) => Math.max(1, Math.round(hz / binHz));
  const bands = { low: [bin(30), bin(300)], N: [bin(1500), bin(5000)], H: [bin(6000), bin(10500)] };
  const mag = new Float64Array(WIN / 2 + 1);
  const look = (frame) => {
    fft(samples, frame * HOP, mag);
    const e = { cen: 0 };
    for (const [b, [lo, hi]] of Object.entries(bands)) {
      let s = 0;
      for (let k = lo; k <= hi; k++) s += mag[k] * mag[k];
      e[b] = s;
    }
    let w = 0;
    for (let k = bands.low[0]; k <= bands.low[1]; k++) w += mag[k] * mag[k] * k * binHz;
    e.cen = e.low > 0 ? w / e.low : 0;
    return e;
  };
  for (let q = 0; q < onsets.length; q++) {
    const o = onsets[q];
    const before = look(o.f - 4);
    const at = [look(o.f), look(o.f + 1), look(o.f + 2), look(o.f + 3)];
    // quanto os agudos ainda soam um pouco depois — antes do próximo ataque, senão o chimbal seguinte parece prato
    const nextF = q + 1 < onsets.length ? onsets[q + 1].f : o.f + 100;
    const laterF = Math.min(o.f + 12, nextF - 3);
    const later = laterF - o.f >= 5 ? look(laterF) : null;
    o.rise = {};
    for (const b of Object.keys(bands)) o.rise[b] = Math.max(0, Math.max(...at.map((e) => e[b])) - before[b]);
    // centro dos graves logo depois do ataque (o bumbo cai rápido para ~50 Hz; o tom fica mais agudo)
    let w = 0;
    let tot = 0;
    for (const e of at.slice(1)) {
      w += e.cen * e.low;
      tot += e.low;
    }
    o.cen = tot > 0 ? w / tot : 0;
    const hiAt = Math.max(...at.map((e) => e.H));
    // fração da amplitude que sobra a cada 100 ms (o chimbal some quase tudo; o prato guarda metade)
    const dt = ((laterF - o.f) * HOP) / ANALYSIS_SR;
    o.ring = later && hiAt > 0 ? Math.pow(Math.sqrt(later.H / hiAt), 0.1 / dt) : 0;
  }
  const norm = {};
  for (const b of Object.keys(bands)) norm[b] = percentile(onsets.map((o) => o.rise[b]), 0.9) || 1;
  const hiFloor = 0.03 * (percentile(onsets.map((o) => o.rise.H), 0.99) || 1);
  for (const o of onsets) {
    const low = o.rise.low / norm.low;
    const noise = o.rise.N / norm.N;
    let mask = 0;
    const snare = noise >= 0.3 && o.rise.N >= 0.2 * o.rise.H;
    if (snare) mask |= DRUM.snare;
    if (low >= 0.25 && o.cen < KICK_MAX_HZ) mask |= DRUM.kick;
    else if (low >= 0.3 && !snare) mask |= DRUM.tom;
    // agudos muito mais fortes que o ruído de caixa: chimbal ou prato
    if (o.rise.H >= hiFloor && o.rise.H >= 2.5 * o.rise.N) mask |= o.ring >= RING_CYMBAL ? DRUM.cymbal : DRUM.hihat;
    else if (snare && o.ring >= RING_CYMBAL + 0.1 && o.rise.H / norm.H >= 1.2) mask |= DRUM.cymbal; // prato junto com a caixa
    if (!mask) mask = o.rise.H / norm.H >= Math.max(low, noise) ? (o.ring >= RING_CYMBAL ? DRUM.cymbal : DRUM.hihat) : low >= noise ? (o.cen < KICK_MAX_HZ ? DRUM.kick : DRUM.tom) : DRUM.snare;
    o.m = mask;
    o.conf = 3;
    o.d = 0;
    delete o.rise;
    delete o.cen;
    delete o.ring;
  }
}

/** Picos da curva de ataques com limiar adaptativo (média local + delta), no estilo do librosa. */
function pickOnsets(env, relFloor = 0.12) {
  const n = env.length;
  const PRE_MAX = 3;
  const POST_MAX = 3;
  const DELTA = 0.05;
  const WAIT = 5; // ~58 ms entre ataques
  const avg = movingAverage(env, 9, 6);
  const out = [];
  let last = -Infinity;
  for (let i = 1; i < n - 1; i++) {
    const v = env[i];
    if (v < avg[i] + DELTA || i - last < WAIT) continue;
    let isMax = true;
    for (let j = Math.max(0, i - PRE_MAX); j <= Math.min(n - 1, i + POST_MAX); j++) {
      if (env[j] > v || (env[j] === v && j < i)) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;
    const a = env[i - 1];
    const c = env[i + 1];
    const den = a - 2 * v + c;
    const off = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
    const t = ((i + off - LAG / 2) * HOP) / ANALYSIS_SR + ONSET_BIAS;
    if (t < 0) continue;
    out.push({ t, f: i, s: v - avg[i] });
    last = i;
  }
  // descarta ataques fracos perto de ataques fortes (eco, reverb, chimbal vazando)
  const keep = [];
  let lo = 0;
  let hi = 0;
  const win = 3;
  const deque = [];
  for (let q = 0; q < out.length; q++) {
    while (hi < out.length && out[hi].t <= out[q].t + win) {
      while (deque.length && out[deque[deque.length - 1]].s <= out[hi].s) deque.pop();
      deque.push(hi++);
    }
    while (out[lo].t < out[q].t - win) lo++;
    while (deque[0] < lo) deque.shift();
    if (out[q].s >= relFloor * out[deque[0]].s) keep.push(out[q]);
  }
  return keep;
}

/** Corrige saltos de oitava improváveis (o harmônico errado ganhou) olhando a nota anterior. */
function foldOctaves(onsets, lo, hi, ratio) {
  for (let q = 1; q < onsets.length; q++) {
    const o = onsets[q];
    const prev = onsets[q - 1].m;
    if (Math.abs(o.m - prev) <= 9) continue;
    const best = o.sal[o.m - lo];
    for (const alt of [o.m - 12, o.m + 12]) {
      if (alt < lo || alt > hi) continue;
      if (Math.abs(alt - prev) < Math.abs(o.m - prev) && o.sal[alt - lo] >= ratio * best) {
        o.m = alt;
        break;
      }
    }
  }
}

// ---------------------------------------------------------------- 2) andamento e batidas
const BPM_MIN = 55;
const BPM_MAX = 215;

/** BPM pela autocorrelação da curva de ataques, com preferência suave por andamentos perto de 120. */
export function estimateBpm(env) {
  const n = env.length;
  const trend = movingAverage(env, Math.round(FPS / 2), Math.round(FPS / 2));
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.max(0, env[i] - trend[i]);
  const minLag = Math.floor((60 * FPS) / BPM_MAX);
  const maxLag = Math.ceil((60 * FPS) / BPM_MIN);
  const raw = new Float64Array(maxLag + 2);
  const score = new Float64Array(maxLag + 2);
  for (let L = Math.max(1, Math.floor(minLag / 2) - 1); L <= maxLag + 1; L++) {
    let s = 0;
    for (let i = 0; i + L < n; i++) s += x[i] * x[i + L];
    raw[L] = s / Math.max(1, n - L);
    const bpm = (60 * FPS) / L;
    score[L] = raw[L] * Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120), 2));
  }
  const refine = (arr, L) => {
    const a = arr[L - 1];
    const b = arr[L];
    const c = arr[L + 1];
    const den = a - 2 * b + c;
    return L + (den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0);
  };
  let best = minLag;
  for (let L = minLag; L <= maxLag; L++) if (score[L] > score[best]) best = L;
  let lag = refine(score, best);
  // Andamento ambíguo (bumbo e caixa alternando servem para X e para 2X BPM): na dúvida, o mais rápido,
  // porque uma grade lenta demais junta semicolcheias e perde notas.
  const h = Math.round(lag / 2);
  const hBest = raw[h + 1] > raw[h] ? h + 1 : raw[h - 1] > raw[h] ? h - 1 : h;
  if ((60 * FPS) / (lag / 2) <= 195 && raw[hBest] >= 0.75 * raw[best]) lag = refine(raw, hBest);
  return (60 * FPS) / lag;
}

/** Rastreamento de batidas por programação dinâmica (Ellis 2007, como no librosa). Devolve quadros. */
function trackBeats(env, bpm) {
  const n = env.length;
  const period = (60 * FPS) / bpm;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += env[i];
  mean /= n;
  let sd = 0;
  for (let i = 0; i < n; i++) sd += (env[i] - mean) ** 2;
  sd = Math.sqrt(sd / n) || 1;

  const half = Math.round(period);
  const kernel = [];
  for (let j = -half; j <= half; j++) kernel.push(Math.exp(-0.5 * ((j * 32) / period) ** 2));
  const local = new Float64Array(n);
  let localMax = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = -half; j <= half; j++) {
      const k = i + j;
      if (k >= 0 && k < n) s += (env[k] / sd) * kernel[j + half];
    }
    local[i] = s;
    if (s > localMax) localMax = s;
  }

  const TIGHT = 100;
  const wLo = -Math.round(2 * period);
  const wHi = -Math.round(period / 2);
  const offsets = [];
  const txwt = [];
  for (let o = wLo; o <= wHi; o++) {
    offsets.push(o);
    txwt.push(-TIGHT * Math.log(-o / period) ** 2);
  }
  const cum = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  let first = true;
  for (let i = 0; i < n; i++) {
    let best = -Infinity;
    let arg = -1;
    for (let w = 0; w < offsets.length; w++) {
      const j = i + offsets[w];
      if (j < 0) continue;
      const v = cum[j] + txwt[w];
      if (v > best) {
        best = v;
        arg = j;
      }
    }
    if (arg < 0) best = 0;
    cum[i] = local[i] + best;
    if (first && local[i] < 0.01 * localMax) back[i] = -1;
    else {
      back[i] = arg;
      first = false;
    }
  }

  // última batida: o último máximo local com pontuação acima de metade da mediana
  const peaks = [];
  for (let i = 1; i < n - 1; i++) if (cum[i] > cum[i - 1] && cum[i] >= cum[i + 1]) peaks.push(i);
  if (!peaks.length) return [];
  const thr = 0.5 * median(peaks.map((i) => cum[i]));
  let lastBeat = peaks[peaks.length - 1];
  for (let q = peaks.length - 1; q >= 0; q--) {
    if (cum[peaks[q]] > thr) {
      lastBeat = peaks[q];
      break;
    }
  }
  const beats = [];
  for (let i = lastBeat; i >= 0; i = back[i]) beats.push(i);
  beats.reverse();

  // corta batidas fracas no começo e no fim (silêncio, fade)
  const sm = beats.map((b, q) => {
    let s = 0;
    let w = 0;
    for (let d = -2; d <= 2; d++) {
      const r = q + d;
      if (r < 0 || r >= beats.length) continue;
      const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * (d + 3)) / 6);
      s += local[beats[r]] * h;
      w += h;
    }
    return s / (w || 1);
  });
  const thrTrim = 0.5 * Math.sqrt(sm.reduce((a, v) => a + v * v, 0) / (sm.length || 1));
  let a = 0;
  let b = beats.length - 1;
  while (a < b && sm[a] < thrTrim) a++;
  while (b > a && sm[b] < thrTrim) b--;
  return beats.slice(a, b + 1);
}

/** Tempos das batidas, sem buracos e com o tremido dos quadros suavizado. */
function regularBeats(frames, bpm) {
  if (frames.length < 2) return null;
  const period = 60 / bpm;
  const raw = frames.map((f) => ((f - LAG / 2) * HOP) / ANALYSIS_SR + ONSET_BIAS);
  // índice de cada batida (preenche batidas que o rastreador pulou)
  const idx = [0];
  for (let q = 1; q < raw.length; q++) idx.push(idx[q - 1] + Math.max(1, Math.round((raw[q] - raw[q - 1]) / period)));
  // ajuste linear global; se o andamento for constante (gravação de estúdio), usa ele
  const fit = (lo, hi) => {
    let n = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let q = lo; q <= hi; q++) {
      n++;
      sx += idx[q];
      sy += raw[q];
      sxx += idx[q] * idx[q];
      sxy += idx[q] * raw[q];
    }
    const den = n * sxx - sx * sx;
    const slope = den ? (n * sxy - sx * sy) / den : period;
    return { slope, icpt: (sy - slope * sx) / n };
  };
  const g = fit(0, raw.length - 1);
  let res = 0;
  for (let q = 0; q < raw.length; q++) res += (raw[q] - (g.icpt + g.slope * idx[q])) ** 2;
  res = Math.sqrt(res / raw.length);
  const total = idx[idx.length - 1] + 1;
  const times = new Float64Array(total);
  if (res < 0.02) {
    for (let k = 0; k < total; k++) times[k] = g.icpt + g.slope * k;
  } else {
    // andamento variável: ajuste local (±4 batidas) e interpolação nos buracos
    const smooth = raw.map((_, q) => {
      const f = fit(Math.max(0, q - 4), Math.min(raw.length - 1, q + 4));
      return f.icpt + f.slope * idx[q];
    });
    for (let q = 0; q < raw.length - 1; q++) {
      const k0 = idx[q];
      const k1 = idx[q + 1];
      for (let k = k0; k < k1; k++) times[k] = smooth[q] + ((smooth[q + 1] - smooth[q]) * (k - k0)) / (k1 - k0);
    }
    times[total - 1] = smooth[smooth.length - 1];
  }
  return { times: Array.from(times), slopeStart: times[1] - times[0], slopeEnd: times[total - 1] - times[total - 2] };
}

// ---------------------------------------------------------------- 3) grade e notas
/**
 * Batidas e grade de semicolcheias, tiradas da curva de ataques da música inteira.
 * Quando há faixas separadas, todas usam esta mesma grade. tempoMult multiplica o BPM detectado.
 */
export function buildGrid(A, tempoMult = 1) {
  const bpm = Math.max(30, Math.min(320, A.bpm0 * tempoMult));
  const reg = regularBeats(trackBeats(A.env, bpm), bpm);
  if (!reg) throw new Error('Não encontrei batidas nessa música.');
  let beats = reg.times;

  // estende a grade para cobrir a música inteira
  const pre = [];
  for (let t = beats[0] - reg.slopeStart; t > -8 * reg.slopeStart; t -= reg.slopeStart) pre.unshift(t);
  const post = [];
  for (let t = beats[beats.length - 1] + reg.slopeEnd; t < A.duration + 2 * reg.slopeEnd; t += reg.slopeEnd) post.push(t);
  const firstOrig = pre.length;
  beats = [...pre, ...beats, ...post];

  // tempo forte do compasso: bumbo nos tempos 1 e 3, e o tempo 1 mais acentuado que o 3
  const at = (arr, t) => {
    const f = Math.round(((t - ONSET_BIAS) * ANALYSIS_SR) / HOP + LAG / 2);
    let m = 0;
    for (let d = -2; d <= 2; d++) if (f + d >= 0 && f + d < arr.length && arr[f + d] > m) m = arr[f + d];
    return m;
  };
  const parity = [0, 0];
  const phase = [0, 0, 0, 0];
  for (let k = 0; k < beats.length; k++) {
    if (beats[k] < 0 || beats[k] > A.duration) continue;
    const lo = at(A.low, beats[k]);
    parity[(k - firstOrig + 4000) % 2] += lo;
    phase[(k - firstOrig + 4000) % 4] += lo + at(A.flux, beats[k]);
  }
  const par = parity[1] > parity[0] ? 1 : 0;
  const down = phase[par + 2] > phase[par] ? par + 2 : par;
  let start = 0;
  for (let k = 0; k < beats.length; k++) if ((k - firstOrig - down + 4000) % 4 === 0 && beats[k] <= 0) start = k;
  beats = beats.slice(start);

  // prévia: os 12 s com mais energia, começando num compasso
  let previewT = 0;
  {
    const w = Math.round(12 * FPS);
    let s = 0;
    let best = -1;
    for (let i = 0; i < A.rms.length; i++) {
      s += A.rms[i] * A.rms[i];
      if (i >= w) s -= A.rms[i - w] * A.rms[i - w];
      if (i >= w - 1 && s > best) {
        best = s;
        previewT = ((i - w + 1) * HOP) / ANALYSIS_SR;
      }
    }
    const k = Math.max(0, upperBound(beats, previewT) - 1);
    previewT = Math.max(0, beats[k - (k % 4)] ?? 0);
  }

  const intervals = [];
  for (let k = 1; k < beats.length; k++) intervals.push(beats[k] - beats[k - 1]);
  return { beats, bpm: 60 / median(intervals), bpmDetected: A.bpm0, tempoMult, previewT, audioDuration: A.duration };
}

/**
 * Ataques de uma faixa → notas na grade (mesmo formato de song.lead).
 * Na bateria, peças que caem na mesma semicolcheia viram uma nota só com várias peças (campo m).
 */
export function quantize(A, beats, { drums = false } = {}) {
  const byStep = new Map();
  for (const o of A.onsets) {
    let k = upperBound(beats, o.t) - 1;
    if (k < 0 || k >= beats.length - 1) continue;
    const span = beats[k + 1] - beats[k];
    let j = Math.round(((o.t - beats[k]) / span) * 4);
    if (j === 4) {
      k++;
      j = 0;
    }
    const gstep = k * 4 + j;
    const gridT = k + 1 < beats.length ? beats[k] + (j / 4) * (beats[k + 1] - beats[k]) : beats[k];
    const t = Math.abs(o.t - gridT) <= 0.025 ? gridT : o.t;
    const cur = byStep.get(gstep);
    if (drums && cur) {
      cur.m |= o.m;
      cur.s = Math.max(cur.s, o.s);
    } else if (!cur || o.s > cur.s) byStep.set(gstep, { t, d: o.d, m: o.m, conf: o.conf, s: o.s, gstep });
  }
  // limite por compasso (os mais fortes e afinados), para o Expert continuar tocável
  const cap = drums ? 16 : MAX_PER_BAR;
  const perBar = new Map();
  for (const nt of byStep.values()) {
    const bar = Math.floor(nt.gstep / 16);
    if (!perBar.has(bar)) perBar.set(bar, []);
    perBar.get(bar).push(nt);
  }
  const notes = [];
  for (const list of perBar.values()) {
    const rank = (nt) => nt.s * Math.min(1.5, Math.max(0.4, nt.conf / 3)); // notas com altura definida antes de bateria
    list.sort((a, b) => rank(b) - rank(a));
    notes.push(...list.slice(0, cap));
  }
  notes.sort((a, b) => a.t - b.t);

  // acordes (só aparecem no Difícil e no Expert): ataques fortes em tempo de batida, com altura definida
  const strong = percentile(
    notes.map((n) => n.s),
    0.75,
  );
  for (const n of notes) n.ch = !drums && n.gstep % 4 === 0 && n.s >= strong && n.conf >= 2;

  assignPhrases(notes);
  return notes.map((n) => ({
    t: Math.round(n.t * 1e4) / 1e4,
    d: Math.round(n.d * 1e3) / 1e3,
    m: n.m,
    gstep: n.gstep,
    ch: n.ch,
    pp: n.pp,
  }));
}


/** Frases de Poder Vilão: a cada 16 compassos, os 2 compassos mais cheios de notas. */
function assignPhrases(notes) {
  const bars = new Map();
  for (const n of notes) {
    const bar = Math.floor(n.gstep / 16);
    bars.set(bar, (bars.get(bar) || 0) + 1);
  }
  for (const n of notes) n.pp = -1;
  const lastBar = notes.length ? Math.floor(notes[notes.length - 1].gstep / 16) : 0;
  let pp = 0;
  for (let b0 = 8; b0 <= lastBar; b0 += 16) {
    let best = -1;
    let bestCount = 0;
    for (let b = b0; b < b0 + 8 && b < lastBar; b++) {
      const c = (bars.get(b) || 0) + (bars.get(b + 1) || 0);
      if (c > bestCount) {
        bestCount = c;
        best = b;
      }
    }
    if (best < 0 || bestCount < 4) continue;
    for (const n of notes) if (n.gstep >= best * 16 && n.gstep < (best + 2) * 16) n.pp = pp;
    pp++;
  }
}

// ---------------------------------------------------------------- "Geral"
// Instrumentos que a pista Geral pode seguir. Em cada trecho ela vai no que estiver mais alto
// (volume percebido, 250 Hz–5 kHz); "mix" = a música inteira, para os trechos sem nenhum deles.
// (Contar notas não serve: um arpejo de teclado tem mais notas que a melodia da guitarra.)
export const FULL_SOURCES = ['guitar', 'keys', 'bass'];
const FULL_WIN = 32; // 2 compassos: o mesmo tamanho de janela que o chart.js usa para escolher as cores
const FULL_ACTIVE = 4; // notas em 2 compassos para um instrumento contar como "tocando"
const FULL_SWITCH = 1.5; // só troca se o outro estiver ~2 dB mais alto (evita pular a cada 2 compassos)

/**
 * Pista Geral: a música inteira, seguindo em cada trecho de 2 compassos o instrumento que está mais alto
 * entre os que estão tocando (guitarra, teclado ou baixo): num solo de teclado mais forte que a guitarra
 * de fundo, segue o teclado. Onde nenhum deles toca, usa as notas da música inteira.
 * Cada nota guarda de onde veio (src), para o jogo saber qual faixa some quando o jogador erra.
 */
function mergeFull(parts, mixNotes, partAs, beats) {
  const byWin = (notes) => {
    const m = new Map();
    for (const n of notes || []) {
      const w = Math.floor(n.gstep / FULL_WIN);
      if (!m.has(w)) m.set(w, []);
      m.get(w).push(n);
    }
    return m;
  };
  const wins = {};
  for (const k of FULL_SOURCES) if (parts[k]) wins[k] = byWin(parts[k]);
  const mixWins = byWin(mixNotes);
  let lastW = 0;
  for (const m of [mixWins, ...Object.values(wins)]) for (const w of m.keys()) lastW = Math.max(lastW, w);
  // volume médio de cada faixa num trecho (o trecho w vai da batida 8w até a 8w+8)
  const loudness = (k, w) => {
    const A = partAs[k];
    const t0 = beats[Math.min(beats.length - 1, w * 8)];
    const t1 = beats[Math.min(beats.length - 1, w * 8 + 8)];
    const f0 = Math.max(0, Math.floor(t0 * FPS));
    const f1 = Math.min(A.loud.length, Math.max(f0 + 1, Math.ceil(t1 * FPS)));
    let s = 0;
    for (let f = f0; f < f1; f++) s += A.loud[f];
    return s / Math.max(1, f1 - f0);
  };
  const out = [];
  let cur = null;
  for (let w = 0; w <= lastW; w++) {
    const playing = Object.keys(wins).filter((k) => (wins[k].get(w)?.length || 0) >= FULL_ACTIVE);
    let best = null;
    let bestL = 0;
    for (const k of playing) {
      const l = loudness(k, w);
      if (!best || l > bestL) [best, bestL] = [k, l];
    }
    if (best && cur && best !== cur && playing.includes(cur) && bestL < FULL_SWITCH * loudness(cur, w)) best = cur;
    cur = best;
    const notes = best ? wins[best].get(w) : mixWins.get(w) || [];
    for (const n of notes) out.push({ ...n, src: best || 'mix' });
  }
  out.sort((a, b) => a.t - b.t);
  assignPhrases(out);
  return out;
}

function assemble(grid, parts) {
  let lastEnd = 0;
  for (const notes of Object.values(parts)) for (const n of notes) lastEnd = Math.max(lastEnd, n.t + n.d);
  return {
    version: ANALYSIS_VERSION,
    duration: Math.min(grid.audioDuration, lastEnd + 6) + 0.5,
    audioDuration: grid.audioDuration,
    bpm: grid.bpm,
    bpmDetected: grid.bpmDetected,
    tempoMult: grid.tempoMult,
    previewT: grid.previewT,
    beats: grid.beats.filter((t) => t < grid.audioDuration + 1).map((t) => Math.round(t * 1e4) / 1e4),
    parts,
  };
}

/** MP3 único: a música inteira dá a grade e as notas da guitarra. */
export function finish(A, tempoMult = 1, onProgress = () => {}) {
  onProgress(0.95, 'Marcando as batidas…');
  const grid = buildGrid(A, tempoMult);
  const res = assemble(grid, { guitar: quantize(A, grid.beats) });
  res.notes = res.parts.guitar;
  onProgress(1, 'Pronto!');
  return res;
}

/**
 * Faixas separadas: a música inteira dá a grade; cada instrumento dá as suas notas; e a pista Geral
 * junta os instrumentos ao longo da música (se a música inteira foi analisada com notas, perfil "mix").
 */
export function finishParts(Aref, partAs, tempoMult = 1) {
  const grid = buildGrid(Aref, tempoMult);
  const parts = {};
  for (const [key, A] of Object.entries(partAs)) parts[key] = quantize(A, grid.beats, { drums: A.profile === 'drums' });
  if (Aref.onsets.length) parts.full = mergeFull(parts, quantize(Aref, grid.beats), partAs, grid.beats);
  return assemble(grid, parts);
}

/** Análise completa de uma vez (usada nos testes). */
export function analyzeSignal(samples, opts = {}) {
  const A = prepare(samples, opts.onProgress);
  return finish(A, opts.tempoMult || 1, opts.onProgress);
}

/**
 * Comandos da análise, usados pelo Web Worker (e aqui mesmo, se o navegador não tiver worker de módulo).
 *   { cmd: 'prepare', key, profile, samples } — analisa uma faixa e guarda com esse nome
 *   { cmd: 'finish', ref, parts?, tempoMult }  — grade a partir de ref; notas de ref (MP3 único) ou de cada parte
 */
export function runCommand(store, msg, onProgress = () => {}) {
  switch (msg.cmd) {
    case 'ping':
      return 'pong';
    case 'prepare':
      store.set(msg.key, prepare(msg.samples, onProgress, msg.profile));
      return true;
    case 'finish': {
      const ref = store.get(msg.ref);
      if (!ref) throw new Error('Nenhuma música analisada.');
      if (!msg.parts) return finish(ref, msg.tempoMult || 1, onProgress);
      return finishParts(ref, Object.fromEntries(msg.parts.map((k) => [k, store.get(k)])), msg.tempoMult || 1);
    }
    case 'clear':
      store.clear();
      return true;
  }
  throw new Error(`Comando desconhecido: ${msg.cmd}`);
}
