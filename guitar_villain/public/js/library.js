// Band Hero — músicas enviadas pelo admin: análise no navegador, envio ao servidor e carregamento.
//
// O admin envia um MP3 único (a música inteira) ou as faixas separadas por instrumento (do Moises, por
// exemplo). O navegador dele analisa cada faixa (analyze-core.js, num Web Worker) e manda os áudios junto
// com as notas de cada instrumento. Os outros jogadores só baixam os arquivos, então todo mundo na sala
// joga exatamente as mesmas notas.
import { ANALYSIS_SR, runCommand } from './analyze-core.js';
import { buildChart, DIFF_ORDER, PARTS, PART_LABEL } from './chart.js';

export const isUpload = (id) => typeof id === 'string' && id.startsWith('up-');

const MIN_SECONDS = 10;
const MAX_SECONDS = 15 * 60;
const MAX_BYTES = 30 * 1024 * 1024; // por arquivo
const MAX_TOTAL = 150 * 1024 * 1024;
export const MIN_PART_NOTES = 30; // abaixo disso a faixa está praticamente vazia

// De onde veio cada nota da pista Geral (7º campo da nota salva): a faixa que some quando o jogador erra.
const SRC_CODES = ['guitar', 'bass', 'keys', 'drums', 'mix'];

// Papéis possíveis de cada faixa enviada. Os quatro primeiros viram instrumentos tocáveis.
export const ROLES = ['guitar', 'bass', 'keys', 'drums', 'vocals', 'other'];
export const ROLE_LABEL = { ...PART_LABEL, vocals: 'Voz', other: 'Outros (acompanhamento)' };
const ROLE_WORDS = [
  ['drums', /drum|bateria|batera|percuss/i],
  ['bass', /bass|baixo/i],
  ['guitar', /guitar|guitarra|viol[aã]o/i],
  ['keys', /keys|keyboard|piano|teclado|synth|sintetizador/i],
  ['vocals', /vocal|voice|voz|vozes|cantor/i],
];

/** Adivinha o instrumento pelo nome do arquivo ("Música - Drums.mp3" → bateria); vale a palavra que aparece por último. */
export function guessRole(name) {
  let best = 'other';
  let at = -1;
  for (const [role, re] of ROLE_WORDS) {
    const g = new RegExp(re.source, 'gi');
    for (const m of name.matchAll(g)) if (m.index >= at) [best, at] = [role, m.index];
  }
  return best;
}

/**
 * Instrumento de cada faixa olhando só a parte do nome que muda entre os arquivos:
 * em "Guitar Man - Drums.mp3" e "Guitar Man - Bass.mp3", o "Guitar" do título não conta.
 */
export function guessRoles(names) {
  const bases = names.map((n) => n.replace(/\.[^.]+$/, ''));
  if (bases.length < 2) return bases.map(guessRole);
  let pre = bases[0];
  for (const b of bases) while (!b.startsWith(pre)) pre = pre.slice(0, -1);
  let suf = bases[0];
  for (const b of bases) while (!b.endsWith(suf)) suf = suf.slice(1);
  return bases.map((b) => {
    const mid = b.slice(pre.length, Math.max(pre.length, b.length - suf.length));
    const role = guessRole(mid);
    return role !== 'other' || /other|outros|instrumental/i.test(mid) ? role : guessRole(b);
  });
}

// ---------------------------------------------------------------- admin
const TOKEN_KEY = 'gv-admin-token';
let adminToken = null;
try {
  adminToken = localStorage.getItem(TOKEN_KEY);
} catch {}

export const isAdmin = () => !!adminToken;

function adminHeaders(extra = {}) {
  return adminToken ? { ...extra, 'x-admin-token': adminToken } : extra;
}

function setToken(t) {
  adminToken = t;
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {}
  emit();
}

/** Confere se o token guardado ainda vale (a senha pode ter mudado). */
export async function checkAdmin() {
  if (!adminToken) return false;
  try {
    const r = await fetch('/api/admin/check', { headers: adminHeaders(), cache: 'no-store' });
    const { admin } = await r.json();
    if (!admin) setToken(null);
    return admin;
  } catch {
    return isAdmin();
  }
}

export async function adminLogin(senha) {
  const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ senha }) });
  const reply = await r.json().catch(() => ({}));
  if (!r.ok || !reply.token) throw new Error(reply.error || 'Não consegui entrar.');
  setToken(reply.token);
}

export function adminLogout() {
  setToken(null);
}

/** fetch com o token do admin; se o servidor recusar (a senha mudou), sai do admin. */
export async function adminFetch(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: adminHeaders(opts.headers || {}) });
  if (r.status === 403) setToken(null);
  return r;
}

/** Muda título, artista e (se vier) gênero de uma música. */
export async function renameSong(id, title, artist, genre) {
  const body = genre === undefined ? { title, artist } : { title, artist, genre };
  const r = await fetch(`/api/songs/${id}`, { method: 'PATCH', headers: adminHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(body) });
  const reply = await r.json().catch(() => ({}));
  if (r.status === 403) setToken(null);
  if (!r.ok) throw new Error(reply.error || 'Não consegui renomear.');
  const e = entry(id);
  e.meta = reply.song;
  if (e.song) Object.assign(e.song, { title: reply.song.title, artist: reply.song.artist });
  emit();
}

export async function deleteSong(id) {
  const r = await fetch(`/api/songs/${id}`, { method: 'DELETE', headers: adminHeaders() });
  const reply = await r.json().catch(() => ({}));
  if (r.status === 403) setToken(null);
  if (!r.ok) throw new Error(reply.error || 'Não consegui apagar.');
  entries.delete(id);
  order = order.filter((x) => x !== id);
  emit();
}

// ---------------------------------------------------------------- biblioteca
/** id → { id, meta, song, state: 'idle'|'loading'|'ready'|'error', progress, error, promise } */
const entries = new Map();
let order = [];
let listState = 'idle'; // lista do servidor: 'idle' | 'loading' | 'ready' | 'error'
const listeners = new Set();

export function onLibraryChange(fn) {
  listeners.add(fn);
}

let emitQueued = false;
function emit() {
  if (emitQueued) return;
  emitQueued = true;
  requestAnimationFrame(() => {
    emitQueued = false;
    for (const fn of listeners) fn();
  });
}

function entry(id) {
  if (!entries.has(id)) entries.set(id, { id, meta: null, song: null, state: 'idle', progress: 0, error: null, promise: null });
  return entries.get(id);
}

/** Busca a lista de músicas enviadas no servidor. */
export async function refreshLibrary() {
  // ao atualizar uma lista que já chegou, não volta a mostrar "carregando"
  if (listState !== 'ready') {
    listState = 'loading';
    emit();
  }
  let songs;
  try {
    const r = await fetch('/api/songs', { cache: 'no-store' });
    if (!r.ok) throw new Error(`Servidor respondeu ${r.status}`);
    ({ songs } = await r.json());
  } catch (err) {
    if (listState !== 'ready') listState = 'error';
    emit();
    throw err;
  }
  for (const meta of songs) {
    const e = entry(meta.id);
    e.meta = meta;
    if (e.song) Object.assign(e.song, { title: meta.title, artist: meta.artist });
  }
  order = songs.map((s) => s.id);
  listState = 'ready';
  emit();
}

/** Situação da lista de músicas do servidor: 'idle' | 'loading' | 'ready' | 'error'. */
export function libraryState() {
  return listState;
}

/** Músicas enviadas, da mais nova para a mais velha. */
export function libraryIds() {
  return order.slice();
}

export function libraryMeta(id) {
  return entries.get(id)?.meta || null;
}

export function uploadStatus(id) {
  const e = entries.get(id);
  return e ? { state: e.song ? 'ready' : e.state, progress: e.progress, error: e.error } : { state: 'idle', progress: 0, error: null };
}

/** A música no formato do jogo; enquanto não baixou, uma "casca" com pending: true e sem notas. */
export function uploadedSong(id) {
  const e = entries.get(id);
  if (e?.song) return e.song;
  const meta = e?.meta || {};
  const bpm = meta.bpm || 120;
  const parts = {};
  for (const p of meta.parts || [{ key: 'guitar', stars: meta.stars }]) parts[p.key] = { key: p.key, kind: p.key === 'drums' ? 'drums' : 'melodic', stars: p.stars || 0, lead: [] };
  return {
    id, seed: 0, kind: 'mp3', pending: true,
    title: meta.title || 'Música enviada', artist: meta.artist || '', style: 'mp3', stars: meta.stars || 0,
    bpm: Math.round(bpm), beatDur: 60 / bpm, stepDur: 15 / bpm, barDur: 240 / bpm,
    duration: meta.duration || 0, sections: [], backing: [], lead: [], beats: [], P: [], tone: null, previewT: 0,
    parts, stems: [],
  };
}

/**
 * Monta a música no formato do jogo a partir da análise salva.
 * stems: [{ key, buffer }] com o áudio de cada faixa (vazio enquanto não baixou).
 */
export function songFromData(id, data, stems = []) {
  const bpm = data.bpm;
  const beatDur = 60 / bpm;
  const parts = {};
  for (const key of PARTS) {
    const p = data.parts?.[key];
    if (!p) continue;
    parts[key] = {
      key,
      kind: key === 'drums' ? 'drums' : 'melodic',
      stars: p.stars || 3,
      // nota salva = [tempo, duração, altura MIDI (bateria: peças), semicolcheia, acorde, frase, (origem na Geral)]
      // idx = altura, que o chart.js usa para escolher a cor
      lead: p.notes.map(([t, d, m, gstep, ch, pp, src]) => ({ t, d, m, idx: m, step: gstep % 16, gstep, ch: !!ch, pp, src: SRC_CODES[src] })),
    };
  }
  const first = parts.full || parts.guitar || Object.values(parts)[0];
  return {
    id, seed: 0, kind: 'mp3',
    title: data.title, artist: data.artist || '', style: 'mp3', stars: first?.stars || 3,
    bpm: Math.round(bpm), beatDur, stepDur: beatDur / 4, barDur: beatDur * 4,
    duration: data.duration, sections: [], backing: [], P: [], tone: null,
    previewT: data.previewT || 0,
    beats: data.beats,
    parts,
    lead: first?.lead || [],
    stems,
  };
}

/**
 * Para gastar menos memória: as faixas que ninguém toca (voz, outros…) viram um áudio só ("backing").
 * As dos instrumentos tocáveis ficam separadas, para sumir só a do jogador quando ele erra.
 */
function foldBacking(stems, partKeys) {
  const keep = [];
  let backing = null;
  for (const st of stems) {
    if (st.key === 'mix' || partKeys.includes(st.key)) {
      keep.push({ key: st.key, buffer: st.buffer });
      continue;
    }
    if (!backing) {
      backing = st.buffer;
      continue;
    }
    // soma esta faixa no backing (canal a canal; faixa mono vai para os dois lados)
    const a = backing;
    const b = st.buffer;
    const len = Math.max(a.length, b.length);
    const ch = Math.max(a.numberOfChannels, b.numberOfChannels);
    const out = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: a.sampleRate });
    for (let c = 0; c < ch; c++) {
      const o = out.getChannelData(c);
      o.set(a.getChannelData(Math.min(c, a.numberOfChannels - 1)));
      const x = b.getChannelData(Math.min(c, b.numberOfChannels - 1));
      for (let i = 0; i < x.length; i++) o[i] += x[i];
    }
    backing = out;
  }
  if (backing) keep.push({ key: 'backing', buffer: backing });
  return keep;
}

function decode(ctx, bytes) {
  return new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(bytes, resolve, () => reject(new Error('Não consegui ler esse arquivo de áudio.')));
    if (p && p.catch) p.catch(() => {}); // alguns navegadores também devolvem uma Promise
  });
}

async function download(url, onProgress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Não consegui baixar a música (${r.status}).`);
  const total = Number(r.headers.get('content-length')) || 0;
  if (!r.body || !total) return r.arrayBuffer();
  const reader = r.body.getReader();
  const out = new Uint8Array(total);
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.set(value.subarray(0, Math.max(0, Math.min(value.length, total - got))), got);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  return out.buffer;
}

/** Baixa a análise e as faixas de uma música enviada e decodifica o áudio. Pode ser chamada várias vezes. */
export function ensureLoaded(id, ctx) {
  const e = entry(id);
  if (e.song) return Promise.resolve(e.song);
  if (e.promise) return e.promise;
  e.state = 'loading';
  e.progress = 0;
  e.error = null;
  emit();
  e.promise = (async () => {
    const r = await fetch(`/uploads/${id}.json`, { cache: 'no-store' });
    if (!r.ok) throw new Error('Essa música não está no servidor.');
    const data = await r.json();
    const prog = data.stems.map(() => 0);
    const stems = await Promise.all(
      data.stems.map(async (st, i) => {
        const bytes = await download(`/uploads/${st.file}`, (p) => {
          prog[i] = p;
          e.progress = (0.9 * prog.reduce((a, b) => a + b, 0)) / prog.length;
          emit();
        });
        return { key: st.key, buffer: await decode(ctx, bytes) };
      }),
    );
    e.song = songFromData(id, data, foldBacking(stems, Object.keys(data.parts)));
    if (!e.meta) e.meta = { id, title: data.title, artist: data.artist, bpm: data.bpm, duration: data.duration, parts: Object.keys(data.parts).map((k) => ({ key: k, stars: data.parts[k].stars })) };
    e.state = 'ready';
    e.progress = 1;
    emit();
    return e.song;
  })().catch((err) => {
    e.state = 'error';
    // fetch() falha com TypeError quando a rede cai; a mensagem do navegador vem em inglês
    e.error = err instanceof TypeError ? 'A conexão caiu enquanto a música baixava.' : err.message;
    e.promise = null;
    emit();
    throw err;
  });
  return e.promise;
}

// ---------------------------------------------------------------- análise de arquivos novos
/** Converte para mono em 22 050 Hz (a taxa que o analisador usa), somando os áudios dados. */
async function toAnalysisRate(buffers) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const len = Math.ceil(Math.max(...buffers.map((b) => b.duration)) * ANALYSIS_SR);
  const off = new OAC(1, len, ANALYSIS_SR);
  for (const buffer of buffers) {
    const src = off.createBufferSource();
    src.buffer = buffer;
    src.connect(off.destination);
    src.start(0);
  }
  const rendered = await new Promise((resolve, reject) => {
    off.oncomplete = (ev) => resolve(ev.renderedBuffer);
    const p = off.startRendering();
    if (p && p.then) p.then(resolve, reject);
  });
  return rendered.getChannelData(0).slice();
}

/**
 * Roda os comandos da análise num Web Worker. Se o navegador não suportar worker de módulo,
 * roda aqui mesmo (a tela pode travar uns segundos).
 */
async function makeRunner() {
  let worker = null;
  try {
    worker = new Worker(new URL('./analyze-worker.js', import.meta.url), { type: 'module' });
    const ok = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 8000);
      worker.onerror = (ev) => {
        ev.preventDefault?.();
        clearTimeout(timer);
        resolve(false);
      };
      worker.onmessage = (ev) => {
        clearTimeout(timer);
        resolve(ev.data?.res === 'pong');
      };
      worker.postMessage({ id: 0, cmd: 'ping' });
    });
    if (!ok) {
      worker.terminate();
      worker = null;
    }
  } catch {
    worker = null;
  }
  const local = new Map();
  const pending = new Map();
  let nextId = 1;
  if (worker) {
    worker.onmessage = (ev) => {
      const d = ev.data;
      const p = pending.get(d.id);
      if (!p) return;
      if (d.type === 'progress') p.onProgress(d.p, d.label);
      else {
        pending.delete(d.id);
        if (d.type === 'done') p.resolve(d.res);
        else p.reject(new Error(d.message));
      }
    };
  }
  return {
    call(msg, onProgress = () => {}) {
      if (!worker) {
        return new Promise((resolve, reject) => {
          // dá um respiro para a tela mostrar o progresso antes do trabalho pesado
          setTimeout(() => {
            try {
              resolve(runCommand(local, msg, onProgress));
            } catch (err) {
              reject(err);
            }
          }, 30);
        });
      }
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject, onProgress });
        // as amostras vão "transferidas" (sem cópia); aqui elas não são mais usadas
        worker.postMessage({ id, ...msg }, msg.samples ? [msg.samples.buffer] : []);
      });
    },
    dispose() {
      worker?.terminate();
      worker = null;
      local.clear();
      for (const p of pending.values()) p.reject(new Error('Análise cancelada.'));
      pending.clear();
    },
  };
}

function audioExt(u8) {
  if (u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) return 'mp3';
  if (u8[0] === 0xff && (u8[1] & 0xe0) === 0xe0) return 'mp3';
  if (String.fromCharCode(u8[4], u8[5], u8[6], u8[7]) === 'ftyp') return 'm4a';
  return null;
}

/** Título comum aos nomes das faixas ("Música - Drums.mp3", "Música - Bass.mp3" → "Música"). */
function commonTitle(names) {
  const bases = names.map((n) => n.replace(/\.[^.]+$/, ''));
  let pre = bases[0] || '';
  for (const b of bases) while (!b.startsWith(pre)) pre = pre.slice(0, -1);
  return pre.replace(/[\s_\-–—(]+$/, '').trim();
}

/** Faixas usadas na análise da música inteira (pista Geral): todas menos a voz (se sobrar alguma). */
function refBuffers(stems) {
  const inst = stems.filter((s) => !/^vocals/.test(s.role));
  return (inst.length ? inst : stems).map((s) => s.buffer);
}

/**
 * Analisa os arquivos escolhidos pelo admin.
 * items: [{ file, role }] — um item só = MP3 único (a música inteira); vários = faixas separadas.
 * Devolve { stems, tags, res, single, retempo(mult), dispose() }.
 */
export async function analyzeFiles(items, ctx, onProgress) {
  const single = items.length === 1;
  const total = items.reduce((a, it) => a + it.file.size, 0);
  if (total > MAX_TOTAL) throw new Error('Os arquivos passam de 150 MB no total.');
  const stems = [];
  for (const [i, it] of items.entries()) {
    onProgress(0.01 + (0.1 * i) / items.length, `Lendo ${it.file.name}…`);
    if (it.file.size > MAX_BYTES) throw new Error(`${it.file.name} passa de 30 MB.`);
    const bytes = await it.file.arrayBuffer();
    const ext = audioExt(new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength)));
    if (!ext) throw new Error(`${it.file.name} não parece um MP3.`);
    const buffer = await decode(ctx, bytes.slice(0));
    if (buffer.duration < MIN_SECONDS) throw new Error(`A música precisa ter pelo menos ${MIN_SECONDS} segundos.`);
    if (buffer.duration > MAX_SECONDS) throw new Error('A música pode ter no máximo 15 minutos.');
    stems.push({ role: single ? 'mix' : it.role, bytes, ext, buffer, name: it.file.name });
  }
  if (!single) {
    const lens = stems.map((s) => s.buffer.duration);
    if (Math.max(...lens) - Math.min(...lens) > 2) throw new Error('As faixas têm durações diferentes. Exporte todas da mesma música, inteiras.');
  }
  let tags = {};
  for (const s of stems) {
    const t = readTags(s.bytes);
    if (t.title) {
      tags = t;
      break;
    }
  }
  if (!tags.title && !single) tags = { title: commonTitle(stems.map((s) => s.name)) };

  const parts = single ? [] : PARTS.filter((k) => stems.some((s) => s.role === k));
  if (!single && !parts.length) throw new Error('Marque pelo menos uma faixa como guitarra, baixo, teclado ou bateria.');
  const runner = await makeRunner();
  try {
    const jobs = single
      ? [{ key: 'mix', profile: 'mix', label: '', buffers: [stems[0].buffer] }]
      : [
          // a música inteira (sem a voz) dá as batidas e as notas dos trechos sem nenhum instrumento (pista Geral):
          // a voz fica de fora para a Geral não gerar notas do que o vocal canta
          { key: 'ref', profile: 'mix', label: 'Música inteira', buffers: refBuffers(stems) },
          ...parts.map((k) => ({ key: k, profile: k, label: PART_LABEL[k], buffers: [stems.find((s) => s.role === k).buffer] })),
        ];
    for (const [i, job] of jobs.entries()) {
      const lo = 0.12 + (0.86 * i) / jobs.length;
      const span = 0.86 / jobs.length;
      const prefix = job.label ? `${job.label}: ` : '';
      onProgress(lo, `${prefix}preparando o áudio…`);
      const samples = await toAnalysisRate(job.buffers);
      await runner.call({ cmd: 'prepare', key: job.key, profile: job.profile, samples }, (p, label) =>
        onProgress(lo + span * Math.min(1, p), prefix ? `${prefix}${label.charAt(0).toLowerCase()}${label.slice(1)}` : label),
      );
    }
    onProgress(0.98, 'Marcando as batidas…');
    const finishMsg = single ? { cmd: 'finish', ref: 'mix' } : { cmd: 'finish', ref: 'ref', parts };
    const res = await runner.call(finishMsg);
    return {
      stems, tags, res, single,
      retempo: (tempoMult) => runner.call({ ...finishMsg, tempoMult }),
      dispose: () => runner.dispose(),
    };
  } catch (err) {
    runner.dispose();
    throw err;
  }
}

/** Notas de um instrumento no formato salvo. */
const packNotes = (notes) => notes.map((n) => (n.src ? [n.t, n.d, n.m, n.gstep, n.ch ? 1 : 0, n.pp, SRC_CODES.indexOf(n.src)] : [n.t, n.d, n.m, n.gstep, n.ch ? 1 : 0, n.pp]));

/**
 * Dados para salvar no servidor. enabled: instrumentos que vão ser tocáveis (os outros continuam
 * tocando, só não dá para escolher). Cada faixa ganha um nome único (other, other2…).
 */
export function packSong(session, res, title, artist, enabled = Object.keys(res.parts)) {
  const used = new Set();
  const stems = session.stems.map((st) => {
    let key = st.role;
    if (used.has(key)) {
      let i = 2;
      while (used.has(`${key}${i}`)) i++;
      key = `${key}${i}`;
    }
    used.add(key);
    st.key = key;
    return { key, ext: st.ext, size: st.bytes.byteLength };
  });
  const data = { v: 2, title, artist, bpm: res.bpm, duration: res.duration, previewT: res.previewT, beats: res.beats, stems, parts: {} };
  for (const [k, notes] of Object.entries(res.parts)) if (enabled.includes(k)) data.parts[k] = { stars: 3, notes: packNotes(notes) };
  const song = { ...songFromData('draft', data), draft: true };
  for (const k of Object.keys(data.parts)) data.parts[k].stars = starsFor(song, k);
  return data;
}

/** Quantas notas cada dificuldade teria, por instrumento (para mostrar antes de salvar). */
export function previewCounts(data) {
  const song = { ...songFromData('draft', data), draft: true };
  const out = {};
  for (const k of Object.keys(data.parts)) out[k] = Object.fromEntries(DIFF_ORDER.map((d) => [d, buildChart(song, d, k).total]));
  return out;
}

/** Estrelas de 1 a 5 pela densidade de notas no Expert. */
function starsFor(song, part) {
  const notes = buildChart(song, 'expert', part).notes;
  if (notes.length < 2) return 1;
  const perSec = notes.length / Math.max(1, notes[notes.length - 1].t - notes[0].t);
  return perSec < 2.4 ? 1 : perSec < 3 ? 2 : perSec < 3.8 ? 3 : perSec < 4.6 ? 4 : 5;
}

/** Envia as faixas e a análise numa requisição só. onProgress recebe 0..1 do envio. */
export function uploadSong(session, data, onProgress) {
  const json = new TextEncoder().encode(JSON.stringify(data));
  const head = new Uint8Array(8);
  head.set([0x47, 0x56, 0x53, 0x32]); // "GVS2"
  new DataView(head.buffer).setUint32(4, json.length);
  const body = new Blob([head, json, ...session.stems.map((st) => st.bytes)]);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/songs');
    if (adminToken) xhr.setRequestHeader('x-admin-token', adminToken);
    xhr.upload.onprogress = (ev) => ev.lengthComputable && onProgress(ev.loaded / ev.total);
    xhr.onerror = () => reject(new Error('A conexão com o servidor caiu durante o envio.'));
    xhr.onload = () => {
      let reply = {};
      try {
        reply = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 403) setToken(null);
      if (xhr.status !== 200 || !reply.song) return reject(new Error(reply.error || `O servidor recusou o envio (${xhr.status}).`));
      const meta = reply.song;
      const e = entry(meta.id);
      e.meta = meta;
      // quem enviou já tem o áudio decodificado: não precisa baixar de novo
      const stems = session.stems.map((st) => ({ key: st.key, buffer: st.buffer }));
      e.song = songFromData(meta.id, { ...data, title: meta.title, artist: meta.artist }, foldBacking(stems, Object.keys(data.parts)));
      e.state = 'ready';
      e.progress = 1;
      order = [meta.id, ...order.filter((id) => id !== meta.id)];
      emit();
      resolve({ ...meta, replaced: !!reply.replaced });
    };
    xhr.send(body);
  });
}

// ---------------------------------------------------------------- título e artista
/** Lê título e artista das tags ID3 (v2.2–2.4, ou v1 no fim do arquivo). */
export function readTags(ab) {
  const out = {};
  try {
    const u8 = new Uint8Array(ab);
    const syncsafe = (p) => ((u8[p] & 0x7f) << 21) | ((u8[p + 1] & 0x7f) << 14) | ((u8[p + 2] & 0x7f) << 7) | (u8[p + 3] & 0x7f);
    const u32 = (p) => ((u8[p] << 24) | (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]) >>> 0;
    if (u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) {
      const ver = u8[3];
      const end = Math.min(u8.length, 10 + syncsafe(6));
      let p = 10;
      if (u8[5] & 0x40) p += ver === 4 ? syncsafe(p) : u32(p) + 4; // cabeçalho estendido
      while (p + 10 <= end) {
        let id;
        let size;
        let hdr;
        if (ver === 2) {
          id = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2]);
          size = (u8[p + 3] << 16) | (u8[p + 4] << 8) | u8[p + 5];
          hdr = 6;
        } else {
          id = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]);
          size = ver === 4 ? syncsafe(p + 4) : u32(p + 4);
          hdr = 10;
        }
        if (!/^[A-Z0-9]{3,4}$/.test(id) || size <= 0 || p + hdr + size > end) break;
        const body = u8.subarray(p + hdr, p + hdr + size);
        if (id === 'TIT2' || id === 'TT2') out.title = id3Text(body);
        if (id === 'TPE1' || id === 'TP1') out.artist = id3Text(body);
        p += hdr + size;
      }
    }
    if ((!out.title || !out.artist) && u8.length > 128) {
      const t = u8.length - 128;
      if (u8[t] === 0x54 && u8[t + 1] === 0x41 && u8[t + 2] === 0x47) {
        const field = (a, n) => new TextDecoder('iso-8859-1').decode(u8.subarray(t + a, t + a + n)).replace(/\0.*$/s, '').trim();
        out.title = out.title || field(3, 30);
        out.artist = out.artist || field(33, 30);
      }
    }
  } catch {}
  return out;
}

function id3Text(b) {
  const enc = b[0];
  let data = b.subarray(1);
  let label = 'iso-8859-1';
  if (enc === 1) {
    label = data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-16le';
    if ((data[0] === 0xfe && data[1] === 0xff) || (data[0] === 0xff && data[1] === 0xfe)) data = data.subarray(2);
  } else if (enc === 2) label = 'utf-16be';
  else if (enc === 3) label = 'utf-8';
  return new TextDecoder(label).decode(data).replace(/\0.*$/s, '').trim();
}

/** "Artista - Título.mp3" → { artist, title } */
export function tagsFromFileName(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(base);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { title: base };
}
