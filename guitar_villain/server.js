'use strict';
/**
 * Band Hero — servidor
 * Serve os arquivos do jogo (pasta public/) e cuida do multiplayer via WebSocket (/ws):
 * salas com código (todos contra todos ou banda contra banda), sincronização de relógio,
 * início simultâneo, placar ao vivo, ataques do Modo Batalha e resultado final.
 * Também guarda as músicas enviadas pelo admin e a configuração do Modo Carreira.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const PORT_FIXED = !!process.env.PORT; // sem PORT definida, se a 3000 estiver ocupada tenta 3001, 3002…
let currentPort = PORT;
const HOST = process.env.HOST || '0.0.0.0'; // 0.0.0.0 = aceita conexões de outros aparelhos da rede
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_PLAYERS = 8;
const START_DELAY_MS = 4000; // contagem regressiva antes da música
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'];
const ATTACKS = ['nevoa', 'tremor', 'turbo', 'espelho'];
// Banda contra banda: duas bandas (A e B) de 2, 3 ou 4 pessoas
const TEAMS = ['A', 'B'];
const TEAM_SIZES = [2, 3, 4];
const BAND_NAMES = { A: 'Banda Vermelha', B: 'Banda Azul' };
// instrumento de quem entra numa banda sem ter escolhido: primeiro os instrumentos "de verdade"
const BAND_PART_ORDER = ['guitar', 'bass', 'drums', 'keys', 'full'];
// Músicas enviadas (MP3 + análise feita no navegador de quem enviou)
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
const MAX_MP3_BYTES = 30 * 1024 * 1024; // por faixa
const MAX_TOTAL_BYTES = 150 * 1024 * 1024; // todas as faixas de uma música
const MAX_ANALYSIS_BYTES = 2 * 1024 * 1024;
const UPLOAD_ID = /^up-[0-9a-f]{16}$/;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/** Endereços IPv4 desta máquina na rede local (Wi-Fi/cabo primeiro). */
// Bibliotecas em public/vendor (o Three.js do modo 3D): comprimidas uma vez e guardadas na memória
const gzipCache = new Map();
function gzipped(file, data) {
  let gz = gzipCache.get(file);
  if (!gz) {
    gz = zlib.gzipSync(data, { level: 9 });
    gzipCache.set(file, gz);
  }
  return gz;
}

function lanAddresses() {
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal || a.address.startsWith('169.254.')) continue;
      if (/^(utun|awdl|llw|docker|veth|vmnet|bridge|br-|tun|tap)/.test(name)) continue;
      found.push({ name, address: a.address });
    }
  }
  const rank = (n) => (/^(en|eth|wlan|wl)/.test(n) ? 0 : 1);
  found.sort((x, y) => rank(x.name) - rank(y.name) || x.name.localeCompare(y.name));
  return found.map((f) => f.address);
}

/** @type {Map<string, any>} */
const rooms = new Map();
let nextPlayerId = 1;

// ---------------------------------------------------------------- admin
// Só o admin envia, renomeia e apaga músicas. A senha vem de ADMIN_SENHA, do arquivo senha-admin.txt
// (na pasta do projeto, fora do git) ou, sem nenhum dos dois, é sorteada a cada vez que o servidor liga.
const ADMIN_FILE = path.join(__dirname, 'senha-admin.txt');
const ADMIN = (() => {
  if (process.env.ADMIN_SENHA?.trim()) return { senha: process.env.ADMIN_SENHA.trim(), origem: 'pela variável ADMIN_SENHA' };
  try {
    const s = fs.readFileSync(ADMIN_FILE, 'utf8').trim();
    if (s) return { senha: s, origem: 'pelo arquivo senha-admin.txt' };
  } catch {}
  return { senha: crypto.randomBytes(4).toString('hex'), origem: null };
})();
// o navegador do admin guarda este token (e não a senha); trocar a senha invalida o token
// (o texto 'guitar-villain-admin' vem do nome antigo do jogo; trocar desconectaria quem já está logado)
const ADMIN_TOKEN = crypto.createHmac('sha256', ADMIN.senha).update('guitar-villain-admin').digest('hex');
const loginFails = new Map(); // ip → { n, until }

function sameSecret(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

function isAdmin(req) {
  return sameSecret(req.headers['x-admin-token'] || '', ADMIN_TOKEN);
}

function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}

async function handleLogin(req, res) {
  const ip = clientIp(req);
  const f = loginFails.get(ip);
  if (f && f.n >= 8 && f.until > Date.now()) return sendJson(res, 429, { error: 'Muitas tentativas. Espere 10 minutos e tente de novo.' });
  let senha = '';
  try {
    senha = JSON.parse((await readBody(req, 2048)).toString('utf8')).senha;
  } catch {}
  if (typeof senha === 'string' && sameSecret(senha.trim(), ADMIN.senha)) {
    loginFails.delete(ip);
    return sendJson(res, 200, { token: ADMIN_TOKEN });
  }
  const g = f && f.until > Date.now() ? f : { n: 0 };
  g.n++;
  g.until = Date.now() + 10 * 60 * 1000;
  loginFails.set(ip, g);
  sendJson(res, 403, { error: 'Senha errada.' });
}

// ---------------------------------------------------------------- músicas enviadas
const PARTS = ['full', 'guitar', 'bass', 'keys', 'drums']; // full = Geral (a música inteira, de instrumento em instrumento)
const STEM_KEY = /^(mix|guitar|bass|keys|drums|vocals\d?|other\d?)$/;
/** @type {Map<string, object>} id → resumo da música (o que aparece na lista) */
const library = new Map();

/** Formato 1 (MP3 único, versão anterior) → formato 2 (faixas + uma pista por instrumento). */
function upgrade(id, data) {
  if (data.v === 2) return data;
  return {
    v: 2, title: data.title, artist: data.artist, bpm: data.bpm, duration: data.duration, previewT: data.previewT,
    beats: data.beats, addedAt: data.addedAt,
    stems: [{ key: 'mix', ext: 'mp3', file: `${id}.mp3` }],
    parts: { guitar: { stars: data.stars, notes: data.notes } },
  };
}

function readSong(id) {
  return upgrade(id, JSON.parse(fs.readFileSync(path.join(UPLOAD_DIR, `${id}.json`), 'utf8')));
}

function loadLibrary() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  for (const name of fs.readdirSync(UPLOAD_DIR)) {
    const id = name.replace(/\.json$/, '');
    if (!name.endsWith('.json') || !UPLOAD_ID.test(id)) continue;
    try {
      const data = readSong(id);
      if (!data.stems.every((st) => fs.existsSync(path.join(UPLOAD_DIR, st.file)))) throw new Error('faltam faixas');
      library.set(id, summary(id, data));
    } catch (err) {
      console.warn(`   Ignorando ${name}: ${err.message}.`);
    }
  }
}

function summary(id, data) {
  const parts = PARTS.filter((k) => data.parts[k]).map((k) => ({ key: k, stars: data.parts[k].stars }));
  return {
    id,
    title: data.title,
    artist: data.artist,
    bpm: data.bpm,
    duration: data.duration,
    stars: parts[0].stars,
    parts,
    stems: data.stems.map((st) => st.key),
    files: data.stems.map((st) => st.file),
    addedAt: data.addedAt,
  };
}

/** Resumo sem os nomes dos arquivos (esses só o servidor usa). */
function publicSummary({ files, ...rest }) {
  return rest;
}

/** Instrumentos tocáveis da música escolhida na sala (sem música: só guitarra). */
function songParts(song) {
  return library.get(song?.id)?.parts.map((p) => p.key) || ['guitar'];
}

/** Música de uma sala nova (ou que perdeu a sua): a enviada mais recentemente; null se o servidor não tem nenhuma. */
function defaultSong() {
  let newest = null;
  for (const s of library.values()) if (!newest || (s.addedAt || 0) > (newest.addedAt || 0)) newest = s;
  return newest ? { id: newest.id, seed: 0 } : null;
}

/** Troca a música da sala: quem não é o líder deixa de estar pronto, e quem tocava um instrumento que ela não tem passa para o padrão. */
function setRoomSong(room, song) {
  room.song = song;
  for (const p of room.players.values()) if (p.id !== room.hostId) p.ready = false;
  fixInstruments(room);
  broadcast(room, snapshot(room));
}

/** Instrumento de quem não escolheu (ou escolheu um que a música não tem): Geral, senão guitarra; na banda, guitarra primeiro. */
function defaultPart(parts, bands = false) {
  if (bands) return BAND_PART_ORDER.find((k) => parts.includes(k)) || parts[0];
  return ['full', 'guitar'].find((k) => parts.includes(k)) || parts[0];
}

// ---------------------------------------------------------------- bandas
function bandMembers(room, team) {
  return [...room.players.values()].filter((p) => p.team === team);
}

/** Na banda, cada um toca um instrumento diferente, desde que a música tenha instrumentos para todos. */
function bandUnique(room, team) {
  return room.mode === 'bands' && songParts(room.song).length >= bandMembers(room, team).length;
}

/** Quem da banda já toca esse instrumento (null se ninguém, ou se a música não tem instrumentos para todos). */
function instrumentOwner(room, player, instrument) {
  if (room.mode !== 'bands' || !bandUnique(room, player.team)) return null;
  return bandMembers(room, player.team).find((p) => p !== player && p.instrument === instrument) || null;
}

/**
 * Ajusta o instrumento de todos: o que a música não tem vira o padrão; na banda, quem escolheu
 * o mesmo de um colega que chegou antes passa para um instrumento livre.
 */
function fixInstruments(room) {
  const parts = songParts(room.song);
  const bands = room.mode === 'bands';
  for (const p of room.players.values()) if (!parts.includes(p.instrument)) p.instrument = defaultPart(parts, bands);
  if (!bands) return;
  for (const team of TEAMS) {
    if (!bandUnique(room, team)) continue;
    const used = new Set();
    const clash = [];
    for (const p of bandMembers(room, team)) {
      if (used.has(p.instrument)) clash.push(p);
      else used.add(p.instrument);
    }
    for (const p of clash) {
      const free = BAND_PART_ORDER.find((k) => parts.includes(k) && !used.has(k));
      if (!free) continue;
      p.instrument = free;
      used.add(free);
    }
  }
}

/** Quantas pessoas cabem na sala. */
function capacity(room) {
  return room.mode === 'bands' ? room.teamSize * 2 : MAX_PLAYERS;
}

function cleanText(v, max) {
  return String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);
}

function finite(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error('número fora do intervalo');
  return n;
}

// nota = [tempo, duração, altura MIDI (na bateria: peças), semicolcheia, acorde (0/1), frase de Poder Vilão (-1 = nenhuma),
//         e, só na Geral, de que faixa veio (0 guitarra, 1 baixo, 2 teclado, 3 bateria, 4 música inteira)]
function cleanNotes(list) {
  if (!Array.isArray(list) || list.length > 20000) throw new Error('quantidade de notas inválida');
  return list.map((n) => {
    if (!Array.isArray(n) || (n.length !== 6 && n.length !== 7)) throw new Error('nota inválida');
    const out = [finite(n[0], 0, 960), finite(n[1], 0, 30), Math.round(finite(n[2], 0, 127)), Math.round(finite(n[3], 0, 1e6)), n[4] ? 1 : 0, Math.round(finite(n[5], -1, 1000))];
    if (n.length === 7) out.push(Math.round(finite(n[6], 0, 4)));
    return out;
  });
}

/** Confere a análise enviada pelo navegador do admin e monta uma cópia só com os campos esperados. */
function cleanAnalysis(a) {
  if (!a || (a.v !== 1 && a.v !== 2) || !Array.isArray(a.beats)) throw new Error('formato desconhecido');
  if (a.beats.length < 4 || a.beats.length > 10000) throw new Error('batidas inválidas');
  const duration = finite(a.duration, 5, 900);
  const out = {
    v: 2,
    title: cleanText(a.title, 60) || 'Música sem nome',
    artist: cleanText(a.artist, 60),
    bpm: Math.round(finite(a.bpm, 20, 400) * 100) / 100,
    duration,
    previewT: finite(a.previewT, 0, duration),
    beats: a.beats.map((t) => finite(t, -60, 960)),
    stems: [],
    parts: {},
  };
  if (a.v === 1) {
    out.stems = [{ key: 'mix', ext: 'mp3', size: null }];
    out.parts.guitar = { stars: Math.round(finite(a.stars, 1, 5)), notes: cleanNotes(a.notes) };
  } else {
    if (!Array.isArray(a.stems) || a.stems.length < 1 || a.stems.length > 8) throw new Error('quantidade de faixas inválida');
    const seen = new Set();
    for (const st of a.stems) {
      const key = String(st?.key);
      if (!STEM_KEY.test(key) || seen.has(key)) throw new Error(`faixa "${key}" inválida ou repetida`);
      if (st.ext !== 'mp3' && st.ext !== 'm4a') throw new Error('as faixas precisam ser MP3 ou M4A');
      seen.add(key);
      out.stems.push({ key, ext: st.ext, size: Math.round(finite(st.size, 1, MAX_MP3_BYTES)) });
    }
    if (seen.has('mix') && out.stems.length > 1) throw new Error('"mix" só vale para MP3 único');
    for (const key of PARTS) {
      const pt = a.parts?.[key];
      if (!pt) continue;
      if (key !== 'full' && !seen.has(key) && !(key === 'guitar' && seen.has('mix'))) throw new Error(`a pista de ${key} não tem faixa de áudio`);
      const notes = cleanNotes(pt.notes);
      if (notes.length >= 8) out.parts[key] = { stars: Math.round(finite(pt.stars, 1, 5)), notes };
    }
  }
  if (!Object.keys(out.parts).length) throw new Error('nenhum instrumento com notas suficientes');
  return out;
}

function audioExt(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'mp3'; // "ID3"
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3'; // sincronismo de quadro MPEG
  if (buf.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
  return null;
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > limit) {
      req.resume();
      return reject(Object.assign(new Error('grande demais'), { status: 413 }));
    }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        req.destroy();
        reject(Object.assign(new Error('grande demais'), { status: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * POST /api/songs — só o admin. Corpo binário: "GVS2" + tamanho do JSON (uint32, big-endian) + JSON da análise
 * + os bytes de cada faixa, na ordem de stems (cada uma com o seu size). "GVS1" é o formato antigo (um MP3 só).
 * Tudo numa requisição só, para não sobrar faixa sem análise (ou o contrário) se a conexão cair no meio.
 */
async function handleUpload(req, res) {
  if (!isAdmin(req)) return sendJson(res, 403, { error: 'Só o admin pode enviar músicas. Entre como admin de novo.' });
  let body;
  try {
    body = await readBody(req, 8 + MAX_ANALYSIS_BYTES + MAX_TOTAL_BYTES);
  } catch (err) {
    return sendJson(res, err.status || 400, { error: `Envio grande demais (máximo de ${MAX_TOTAL_BYTES / 1048576} MB no total).` });
  }
  try {
    const magic = body.length >= 8 ? body.toString('latin1', 0, 4) : '';
    if (magic !== 'GVS1' && magic !== 'GVS2') throw new Error('envio em formato desconhecido');
    const jsonLen = body.readUInt32BE(4);
    if (jsonLen > MAX_ANALYSIS_BYTES || 8 + jsonLen >= body.length) throw new Error('análise grande demais');
    const analysis = cleanAnalysis(JSON.parse(body.toString('utf8', 8, 8 + jsonLen)));
    // separa as faixas
    let pos = 8 + jsonLen;
    const audio = [];
    for (const st of analysis.stems) {
      const size = st.size ?? body.length - pos;
      if (size > MAX_MP3_BYTES) throw new Error('uma das faixas passa de 30 MB');
      const bytes = body.subarray(pos, pos + size);
      if (bytes.length !== size) throw new Error('faixa incompleta');
      const ext = audioExt(bytes);
      if (!ext) throw new Error(`a faixa "${st.key}" não parece MP3 nem M4A`);
      st.ext = ext;
      audio.push(bytes);
      pos += size;
    }
    if (pos !== body.length) throw new Error('sobraram bytes no envio');
    const hash = crypto.createHash('sha256');
    for (const bytes of audio) hash.update(bytes);
    const id = 'up-' + hash.digest('hex').slice(0, 16);
    const replaced = library.has(id); // o mesmo áudio de novo: atualiza as notas e o título
    analysis.stems.forEach((st, i) => {
      st.file = st.key === 'mix' ? `${id}.mp3` : `${id}.${st.key}.${st.ext}`;
      delete st.size;
      const file = path.join(UPLOAD_DIR, st.file);
      if (!fs.existsSync(file)) fs.writeFileSync(file, audio[i]);
    });
    analysis.addedAt = Date.now();
    const jsonPath = path.join(UPLOAD_DIR, `${id}.json`);
    fs.writeFileSync(`${jsonPath}.tmp`, JSON.stringify(analysis));
    fs.renameSync(`${jsonPath}.tmp`, jsonPath);
    library.set(id, summary(id, analysis));
    // salas que estavam sem música (o servidor não tinha nenhuma) ficam com esta
    for (const room of rooms.values()) if (!room.song && room.state === 'lobby') setRoomSong(room, { id, seed: 0 });
    const parts = Object.keys(analysis.parts).join(', ');
    console.log(`   🎵 Música nova: ${analysis.title}${analysis.artist ? ` — ${analysis.artist}` : ''} (${id}; ${parts})`);
    sendJson(res, 200, { song: publicSummary(library.get(id)), replaced });
  } catch (err) {
    sendJson(res, 400, { error: `Não consegui salvar a música: ${err.message}.` });
  }
}

/** PATCH /api/songs/:id (título e artista) e DELETE /api/songs/:id — só o admin. */
async function handleSongAdmin(req, res, id) {
  if (!isAdmin(req)) return sendJson(res, 403, { error: 'Só o admin pode mexer nas músicas.' });
  if (!library.has(id)) return sendJson(res, 404, { error: 'Essa música não existe mais.' });
  if (req.method === 'DELETE') {
    const files = [`${id}.json`, ...library.get(id).files];
    library.delete(id);
    removeFromCareer(id);
    for (const f of files) fs.rm(path.join(UPLOAD_DIR, f), { force: true }, () => {});
    // salas que estavam com essa música passam para a mais nova que sobrou (ou ficam sem música)
    for (const room of rooms.values()) {
      if (room.song?.id === id && room.state === 'lobby') setRoomSong(room, defaultSong());
    }
    console.log(`   🗑  Música apagada: ${id}`);
    return sendJson(res, 200, { ok: true });
  }
  try {
    const patch = JSON.parse((await readBody(req, 4096)).toString('utf8'));
    const data = readSong(id);
    if (patch.title !== undefined) data.title = cleanText(patch.title, 60) || data.title;
    if (patch.artist !== undefined) data.artist = cleanText(patch.artist, 60);
    const jsonPath = path.join(UPLOAD_DIR, `${id}.json`);
    fs.writeFileSync(`${jsonPath}.tmp`, JSON.stringify(data));
    fs.renameSync(`${jsonPath}.tmp`, jsonPath);
    library.set(id, summary(id, data));
    sendJson(res, 200, { song: publicSummary(library.get(id)) });
  } catch (err) {
    sendJson(res, 400, { error: `Não consegui salvar: ${err.message}.` });
  }
}

// ---------------------------------------------------------------- Modo Carreira
// O admin monta etapas (como no Guitar Hero 3): cada uma tem um nome, um local, algumas músicas e,
// opcionalmente, um bis. O progresso de cada jogador fica no navegador dele; aqui só fica a configuração.
const CAREER_FILE = path.join(UPLOAD_DIR, 'career.json');
const MAX_TIERS = 30;
const MAX_TIER_SONGS = 12;
let career = { v: 1, name: 'Turnê do Vilão', minStars: 0, tiers: [] };

/** Confere a carreira enviada pelo admin. Músicas que não existem mais são tiradas. */
function cleanCareer(c) {
  if (!c || typeof c !== 'object' || !Array.isArray(c.tiers)) throw new Error('formato inválido');
  if (c.tiers.length > MAX_TIERS) throw new Error(`no máximo ${MAX_TIERS} etapas`);
  const out = { v: 1, name: cleanText(c.name, 40) || 'Modo Carreira', minStars: Math.round(num(c.minStars, 0, 5, 0)), tiers: [] };
  const ids = new Set();
  for (const t of c.tiers) {
    let id = String(t?.id ?? '').replace(/[^a-z0-9-]/gi, '').slice(0, 24);
    if (!id || ids.has(id)) id = 't' + crypto.randomBytes(4).toString('hex');
    ids.add(id);
    const seen = new Set();
    const songs = [];
    for (const v of Array.isArray(t.songs) ? t.songs : []) {
      const sid = String(v);
      if (UPLOAD_ID.test(sid) && library.has(sid) && !seen.has(sid) && songs.length < MAX_TIER_SONGS) {
        seen.add(sid);
        songs.push(sid);
      }
    }
    const enc = String(t.encore ?? '');
    const encore = UPLOAD_ID.test(enc) && library.has(enc) && !seen.has(enc) ? enc : null;
    out.tiers.push({
      id,
      name: cleanText(t.name, 40) || `Etapa ${out.tiers.length + 1}`,
      venue: cleanText(t.venue, 40),
      songs,
      encore,
      // quantas músicas da etapa é preciso passar para liberar o bis (ou a próxima etapa, se não tiver bis)
      required: songs.length ? Math.round(num(t.required ?? songs.length, 1, songs.length, songs.length)) : 0,
    });
  }
  return out;
}

function loadCareer() {
  try {
    career = cleanCareer(JSON.parse(fs.readFileSync(CAREER_FILE, 'utf8')));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`   Ignorando career.json: ${err.message}.`);
  }
}

function saveCareer() {
  fs.writeFileSync(`${CAREER_FILE}.tmp`, JSON.stringify(career, null, 1));
  fs.renameSync(`${CAREER_FILE}.tmp`, CAREER_FILE);
}

/** PUT /api/career — só o admin. */
async function handleCareerSave(req, res) {
  if (!isAdmin(req)) return sendJson(res, 403, { error: 'Só o admin pode mudar a carreira. Entre como admin de novo.' });
  try {
    career = cleanCareer(JSON.parse((await readBody(req, 256 * 1024)).toString('utf8')));
    saveCareer();
    console.log(`   🏆 Carreira salva: ${career.tiers.length} etapa(s)`);
    sendJson(res, 200, { career });
  } catch (err) {
    sendJson(res, 400, { error: `Não consegui salvar a carreira: ${err.message}.` });
  }
}

/** Tira da carreira uma música apagada. */
function removeFromCareer(id) {
  let changed = false;
  for (const t of career.tiers) {
    if (t.songs.includes(id)) {
      t.songs = t.songs.filter((s) => s !== id);
      t.required = Math.min(t.required, t.songs.length);
      if (t.songs.length && !t.required) t.required = 1;
      changed = true;
    }
    if (t.encore === id) {
      t.encore = null;
      changed = true;
    }
  }
  if (changed) {
    try {
      saveCareer();
    } catch {}
  }
}

function serveUpload(pathname, res) {
  const m = /^\/uploads\/((up-[0-9a-f]{16})(?:\.[a-z0-9]+)?\.(mp3|m4a|json))$/.exec(pathname);
  const meta = m && library.get(m[2]);
  if (!meta || (m[3] !== 'json' && !meta.files.includes(m[1])) || (m[3] === 'json' && m[1] !== `${m[2]}.json`)) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Não encontrado');
    return;
  }
  if (m[3] === 'json') {
    try {
      return sendJson(res, 200, readSong(m[2]));
    } catch {
      res.writeHead(500).end();
      return;
    }
  }
  fs.readFile(path.join(UPLOAD_DIR, m[1]), (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Não encontrado');
      return;
    }
    res.writeHead(200, {
      'content-type': m[3] === 'mp3' ? 'audio/mpeg' : 'audio/mp4',
      'content-length': data.length,
      // o nome da faixa tem o hash do conteúdo, então ela nunca muda
      'cache-control': 'public, max-age=31536000, immutable',
    });
    res.end(data);
  });
}

// ---------------------------------------------------------------- HTTP
const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (pathname === '/api/songs') {
    if (req.method === 'POST') return handleUpload(req, res);
    const list = [...library.values()].sort((a, b) => b.addedAt - a.addedAt).map(publicSummary);
    return sendJson(res, 200, { songs: list });
  }
  const songRoute = /^\/api\/songs\/(up-[0-9a-f]{16})$/.exec(pathname);
  if (songRoute && (req.method === 'DELETE' || req.method === 'PATCH')) return handleSongAdmin(req, res, songRoute[1]);
  if (pathname === '/api/career') {
    if (req.method === 'PUT') return handleCareerSave(req, res);
    return sendJson(res, 200, { career });
  }
  if (pathname === '/api/admin/login' && req.method === 'POST') return handleLogin(req, res);
  if (pathname === '/api/admin/check') return sendJson(res, 200, { admin: isAdmin(req) });
  if (pathname.startsWith('/uploads/')) return serveUpload(pathname, res);
  if (pathname === '/api/info') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' });
    res.end(JSON.stringify({ port: currentPort, lan: lanAddresses() }));
    return;
  }
  if (pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, ...onlineCounts() }));
    return;
  }
  if (pathname === '/api/online') return sendJson(res, 200, onlineCounts());
  // painel do admin (com barra no fim, os caminhos relativos da página quebrariam)
  if (pathname === '/admin/') {
    res.writeHead(301, { location: '/admin' }).end();
    return;
  }
  if (pathname === '/admin') pathname = '/admin.html';
  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Não encontrado');
      return;
    }
    // as bibliotecas de public/vendor têm a versão no nome: o navegador pode guardar por um ano
    const vendor = pathname.startsWith('/vendor/');
    const headers = {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': vendor ? 'public, max-age=31536000, immutable' : 'no-cache',
    };
    if (vendor && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      headers['content-encoding'] = 'gzip';
      headers.vary = 'accept-encoding';
      res.writeHead(200, headers);
      res.end(gzipped(file, data));
      return;
    }
    res.writeHead(200, headers);
    res.end(data);
  });
});

// ---------------------------------------------------------------- helpers
function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg) {
  const data = JSON.stringify(msg);
  for (const p of room.players.values()) if (p.ws.readyState === 1) p.ws.send(data);
}

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function cleanName(v) {
  const s = String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
  return s || 'Vilão';
}

function cleanColor(v) {
  return /^#[0-9a-f]{6}$/i.test(String(v)) ? String(v) : '#ff2e88';
}

function num(v, min, max, def = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function intList(v, max = 300) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, max).map((x) => Math.floor(Number(x))).filter((x) => Number.isInteger(x) && x >= 0 && x < 100000);
}

function cleanSong(v) {
  const id = String(v?.id ?? '').slice(0, 40).replace(/[^a-z0-9-]/gi, '');
  const seed = Math.floor(num(v?.seed, 0, 2 ** 31 - 1, 0));
  return id ? { id, seed } : null;
}

function snapshot(room) {
  return {
    type: 'room',
    code: room.code,
    hostId: room.hostId,
    state: room.state,
    song: room.song,
    battle: room.battle,
    mode: room.mode,
    teamSize: room.teamSize,
    capacity: capacity(room),
    bandNames: BAND_NAMES,
    players: [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      difficulty: p.difficulty,
      instrument: p.instrument,
      team: p.team,
      ready: p.ready,
      inGame: room.state === 'playing' && room.roster.includes(p.id),
    })),
  };
}

function freshLive() {
  return { score: 0, combo: 0, mult: 1, rock: 0.5, power: 0, pa: false, el: false, hits: [], misses: [], dirty: true };
}

// ---------------------------------------------------------------- salas
function createRoom(player, opts = {}) {
  const room = {
    code: makeCode(),
    hostId: player.id,
    players: new Map(),
    state: 'lobby',
    song: defaultSong(), // null = o servidor ainda não tem músicas
    mode: opts.mode === 'bands' ? 'bands' : 'ffa', // ffa = todos contra todos
    teamSize: TEAM_SIZES.includes(Number(opts.teamSize)) ? Number(opts.teamSize) : 2,
    battle: false,
    roster: [],
    startAt: 0,
    endTimer: null,
  };
  rooms.set(room.code, room);
  joinRoom(room, player);
  return room;
}

function joinRoom(room, player) {
  player.room = room;
  player.team = null;
  if (room.mode === 'bands') {
    // entra na banda com menos gente (empate: a vermelha)
    const [a, b] = TEAMS.map((t) => bandMembers(room, t).length);
    player.team = b < a ? 'B' : 'A';
  }
  player.ready = false;
  player.live = freshLive();
  player.final = null;
  room.players.set(player.id, player);
  fixInstruments(room);
  broadcast(room, snapshot(room));
}

function leaveRoom(player) {
  const room = player.room;
  if (!room) return;
  room.players.delete(player.id);
  player.room = null;
  room.roster = room.roster.filter((id) => id !== player.id);
  if (room.players.size === 0) {
    clearTimeout(room.endTimer);
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === player.id) room.hostId = room.players.keys().next().value;
  broadcast(room, { type: 'feed', kind: 'left', name: player.name });
  if (room.state === 'playing') maybeFinish(room);
  else fixInstruments(room);
  broadcast(room, snapshot(room));
}

function startGame(room, duration) {
  room.state = 'playing';
  room.roster = [...room.players.keys()];
  room.startAt = Date.now() + START_DELAY_MS;
  for (const p of room.players.values()) {
    p.live = freshLive();
    p.final = null;
    p.lastAttack = 0;
  }
  broadcast(room, {
    type: 'start',
    startAt: room.startAt,
    song: room.song,
    battle: room.battle,
    mode: room.mode,
    bandNames: BAND_NAMES,
    roster: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, difficulty: p.difficulty, instrument: p.instrument, team: p.team })),
  });
  broadcast(room, snapshot(room));
  clearTimeout(room.endTimer);
  room.endTimer = setTimeout(() => finishGame(room), START_DELAY_MS + duration * 1000 + 15000);
  scheduleOnline();
}

function maybeFinish(room) {
  if (room.state !== 'playing') return;
  const active = room.roster.map((id) => room.players.get(id)).filter(Boolean);
  if (active.length === 0 || active.every((p) => p.final)) finishGame(room);
}

function finishGame(room) {
  if (room.state !== 'playing') return;
  clearTimeout(room.endTimer);
  const ranking = room.roster
    .map((id) => room.players.get(id))
    .filter(Boolean)
    .map((p) => {
      const f = p.final || { score: p.live.score, hits: 0, total: 0, accuracy: 0, maxCombo: 0, perfects: 0, eliminated: p.live.el, elimTime: 0, incomplete: true };
      return { id: p.id, name: p.name, color: p.color, difficulty: p.difficulty, instrument: p.instrument, team: p.team, ...f };
    });
  ranking.sort((a, b) => {
    if (room.battle && a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
    if (room.battle && a.eliminated && b.eliminated && a.elimTime !== b.elimTime) return b.elimTime - a.elimTime;
    return b.score - a.score;
  });
  const msg = { type: 'results', ranking, battle: room.battle, song: room.song, mode: room.mode };
  if (room.mode === 'bands') {
    // placar de cada banda = soma dos pontos; no Modo Batalha, a banda que teve todo mundo eliminado perde
    const bands = TEAMS.map((team) => {
      const ms = ranking.filter((r) => r.team === team);
      return { team, name: BAND_NAMES[team], score: ms.reduce((a, r) => a + r.score, 0), size: ms.length, out: room.battle && ms.length > 0 && ms.every((r) => r.eliminated) };
    }).filter((b) => b.size > 0);
    bands.sort((a, b) => (a.out !== b.out ? (a.out ? 1 : -1) : b.score - a.score));
    msg.bands = bands;
    msg.tie = bands.length === 2 && bands[0].out === bands[1].out && bands[0].score === bands[1].score;
    const order = bands.map((b) => b.team);
    ranking.sort((a, b) => order.indexOf(a.team) - order.indexOf(b.team) || b.score - a.score);
  }
  broadcast(room, msg);
  room.state = 'lobby';
  room.roster = [];
  scheduleOnline();
  for (const p of room.players.values()) p.ready = false;
  // a música foi apagada durante a partida: passa para a mais nova que sobrou
  if (room.song && !library.has(room.song.id)) setRoomSong(room, defaultSong());
  else broadcast(room, snapshot(room));
}

// placar ao vivo: 10x por segundo para salas em jogo
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.state !== 'playing') continue;
    const players = [];
    for (const id of room.roster) {
      const p = room.players.get(id);
      if (!p || !p.live.dirty) continue;
      const l = p.live;
      players.push({ id, score: l.score, combo: l.combo, mult: l.mult, rock: l.rock, power: l.power, pa: l.pa, el: l.el, hits: l.hits, misses: l.misses });
      l.hits = [];
      l.misses = [];
      l.dirty = false;
    }
    if (players.length) broadcast(room, { type: 'live', players });
  }
}, 100);

// ---------------------------------------------------------------- WebSocket
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
wss.on('error', () => {}); // erros de porta são tratados no servidor HTTP abaixo

// ---------------------------------------------------------------- quem está online
// Todo navegador com o jogo aberto fica conectado e conta como online. Cada um manda um id de aparelho
// (guardado no navegador), para duas abas do mesmo aparelho contarem como uma pessoa só, e avisa se está
// no meio de uma música (em qualquer modo). Versões antigas do jogo só conectam no multiplayer e não
// mandam isso: contam pela conexão, e "jogando" vem da sala.
const DEVICE_ID = /^[a-z0-9]{8,32}$/i;
let onlineTimer = null;
let lastOnline = '';

function onlineCounts() {
  const people = new Map(); // aparelho → está jogando?
  for (const ws of wss.clients) {
    if (ws.readyState !== 1 || !ws.player) continue;
    const p = ws.player;
    const inMatch = !!p.room && p.room.state === 'playing' && p.room.roster.includes(p.id);
    const key = ws.device || p.id;
    people.set(key, people.get(key) || ws.playing || inMatch);
  }
  let playing = 0;
  for (const v of people.values()) if (v) playing++;
  return { online: people.size, playing };
}

/** Manda a contagem para todo mundo (no máximo uma vez por segundo, e só se mudou). */
function scheduleOnline() {
  if (onlineTimer) return;
  onlineTimer = setTimeout(() => {
    onlineTimer = null;
    const counts = onlineCounts();
    const key = `${counts.online}/${counts.playing}`;
    if (key === lastOnline) return;
    lastOnline = key;
    const data = JSON.stringify({ type: 'online', ...counts });
    for (const ws of wss.clients) if (ws.readyState === 1) ws.send(data);
  }, 1000);
}

wss.on('connection', (ws) => {
  const player = {
    id: 'p' + nextPlayerId++,
    ws,
    name: 'Vilão',
    color: '#ff2e88',
    difficulty: 'medium',
    instrument: 'guitar',
    team: null,
    ready: false,
    room: null,
    live: freshLive(),
    final: null,
    lastAttack: 0,
  };
  ws.isAlive = true;
  ws.player = player;
  ws.device = null;
  ws.playing = false;
  ws.on('pong', () => (ws.isAlive = true));
  send(ws, { type: 'welcome', id: player.id, serverTime: Date.now() });
  send(ws, { type: 'online', ...onlineCounts() });
  scheduleOnline();

  ws.on('message', (raw) => {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m.type !== 'string') return;
    const room = player.room;
    const isHost = room && room.hostId === player.id;

    switch (m.type) {
      case 'ping':
        send(ws, { type: 'pong', t: m.t, s: Date.now() });
        break;

      case 'presence': {
        const device = String(m.device ?? '');
        if (DEVICE_ID.test(device)) ws.device = device;
        ws.playing = !!m.playing;
        send(ws, { type: 'online', ...onlineCounts() });
        scheduleOnline();
        break;
      }

      case 'hello':
        player.name = cleanName(m.name);
        player.color = cleanColor(m.color);
        if (DIFFICULTIES.includes(m.difficulty)) player.difficulty = m.difficulty;
        if (room) broadcast(room, snapshot(room));
        break;

      case 'create':
        if (room) leaveRoom(player);
        createRoom(player, { mode: m.mode, teamSize: m.teamSize });
        break;

      case 'join': {
        const code = String(m.code || '').toUpperCase().trim();
        const target = rooms.get(code);
        if (!target) return send(ws, { type: 'error', code: 'not_found', msg: `Sala ${code || '?'} não encontrada.` });
        if (target === room) return send(ws, snapshot(room));
        if (target.players.size >= capacity(target)) {
          const msg = target.mode === 'bands' ? `Essa sala está cheia (${target.teamSize}x${target.teamSize}).` : 'Essa sala está cheia (máximo de 8 vilões).';
          return send(ws, { type: 'error', code: 'full', msg });
        }
        if (room) leaveRoom(player);
        joinRoom(target, player);
        break;
      }

      case 'leave':
        leaveRoom(player);
        break;

      case 'setSong': {
        if (!isHost || room.state !== 'lobby') return;
        const song = cleanSong(m.song);
        if (!song) return;
        if (!library.has(song.id)) return send(ws, { type: 'error', code: 'no_song', msg: 'Essa música não está mais no servidor.' });
        setRoomSong(room, song);
        break;
      }

      case 'setBattle':
        if (!isHost || room.state !== 'lobby') return;
        room.battle = !!m.on;
        broadcast(room, snapshot(room));
        break;

      case 'setDifficulty':
        if (!room || room.state !== 'lobby' || !DIFFICULTIES.includes(m.difficulty)) return;
        player.difficulty = m.difficulty;
        broadcast(room, snapshot(room));
        break;

      case 'setInstrument': {
        if (!room || room.state !== 'lobby' || !songParts(room.song).includes(m.instrument)) return;
        const owner = instrumentOwner(room, player, m.instrument);
        if (owner) return send(ws, { type: 'error', code: 'taken', msg: `${owner.name} já toca esse instrumento na sua banda.` });
        player.instrument = m.instrument;
        broadcast(room, snapshot(room));
        break;
      }

      case 'setTeam': {
        if (!room || room.state !== 'lobby' || room.mode !== 'bands' || !TEAMS.includes(m.team) || m.team === player.team) return;
        if (bandMembers(room, m.team).length >= room.teamSize) return send(ws, { type: 'error', code: 'band_full', msg: `A ${BAND_NAMES[m.team]} já está completa.` });
        player.team = m.team;
        player.ready = false;
        // vai para o fim da fila da banda nova: quem já estava lá mantém o instrumento
        room.players.delete(player.id);
        room.players.set(player.id, player);
        fixInstruments(room);
        broadcast(room, snapshot(room));
        break;
      }

      case 'setFormat': {
        if (!isHost || room.state !== 'lobby' || room.mode !== 'bands') return;
        const size = Number(m.teamSize);
        if (!TEAM_SIZES.includes(size)) return;
        const big = TEAMS.find((t) => bandMembers(room, t).length > size);
        if (big) return send(ws, { type: 'error', code: 'format', msg: `A ${BAND_NAMES[big]} tem mais de ${size} pessoas. Alguém precisa sair dela antes.` });
        room.teamSize = size;
        broadcast(room, snapshot(room));
        break;
      }

      case 'ready':
        if (!room || room.state !== 'lobby') return;
        player.ready = !!m.ready;
        broadcast(room, snapshot(room));
        break;

      case 'start': {
        if (!isHost || room.state !== 'lobby') return;
        if (!library.has(room.song?.id)) return send(ws, { type: 'error', code: 'no_song', msg: 'Escolha uma música antes de começar.' });
        const notReady = [...room.players.values()].filter((p) => p.id !== room.hostId && !p.ready);
        if (notReady.length) return send(ws, { type: 'error', code: 'not_ready', msg: `Esperando: ${notReady.map((p) => p.name).join(', ')}.` });
        if (room.mode === 'bands') {
          const [a, b] = TEAMS.map((t) => bandMembers(room, t).length);
          if (!a || !b) return send(ws, { type: 'error', code: 'bands', msg: 'Cada banda precisa de pelo menos uma pessoa.' });
          if (a !== b) return send(ws, { type: 'error', code: 'bands', msg: `As bandas estão desiguais (${a} x ${b}). Alguém precisa trocar de banda.` });
        }
        startGame(room, num(m.duration, 10, 900, 240));
        break;
      }

      case 'progress': {
        if (!room || room.state !== 'playing' || !room.roster.includes(player.id)) return;
        const l = player.live;
        l.score = Math.floor(num(m.score, 0, 1e9));
        l.combo = Math.floor(num(m.combo, 0, 1e6));
        l.mult = Math.floor(num(m.mult, 1, 8, 1));
        l.rock = num(m.rock, 0, 1, 0.5);
        l.power = num(m.power, 0, 1);
        l.pa = !!m.pa;
        l.el = l.el || !!m.el;
        l.hits.push(...intList(m.hits));
        l.misses.push(...intList(m.misses));
        if (l.hits.length > 2000) l.hits = l.hits.slice(-2000);
        if (l.misses.length > 2000) l.misses = l.misses.slice(-2000);
        l.dirty = true;
        break;
      }

      case 'attack': {
        if (!room || room.state !== 'playing' || !room.battle || player.live.el) return;
        const now = Date.now();
        if (now - player.lastAttack < 3000) return;
        // na banda contra banda, o ataque vai para quem lidera a banda rival
        const targets = room.roster
          .map((id) => room.players.get(id))
          .filter((p) => p && p.id !== player.id && !p.live.el && (room.mode !== 'bands' || p.team !== player.team));
        if (!targets.length) return;
        player.lastAttack = now;
        targets.sort((a, b) => b.live.score - a.live.score);
        const target = targets[0];
        const kind = ATTACKS[Math.floor(Math.random() * ATTACKS.length)];
        send(target.ws, { type: 'attacked', kind, from: player.id, fromName: player.name, duration: 7 });
        broadcast(room, { type: 'feed', kind: 'attack', attack: kind, from: player.id, to: target.id });
        break;
      }

      case 'eliminated':
        if (!room || room.state !== 'playing') return;
        if (!player.live.el) {
          player.live.el = true;
          player.live.dirty = true;
          broadcast(room, { type: 'feed', kind: 'eliminated', id: player.id });
        }
        break;

      case 'finish': {
        if (!room || room.state !== 'playing' || !room.roster.includes(player.id) || player.final) return;
        const s = m.stats || {};
        player.final = {
          score: Math.floor(num(s.score, 0, 1e9)),
          hits: Math.floor(num(s.hits, 0, 1e5)),
          total: Math.floor(num(s.total, 0, 1e5)),
          accuracy: num(s.accuracy, 0, 100),
          maxCombo: Math.floor(num(s.maxCombo, 0, 1e5)),
          perfects: Math.floor(num(s.perfects, 0, 1e5)),
          stars: Math.floor(num(s.stars, 0, 5)),
          eliminated: !!s.eliminated || player.live.el,
          elimTime: num(s.elimTime, 0, 1e4),
        };
        maybeFinish(room);
        break;
      }
    }
  });

  ws.on('close', () => {
    leaveRoom(player);
    scheduleOnline();
  });
  ws.on('error', () => {});
});

// derruba conexões mortas
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && !PORT_FIXED && currentPort < PORT + 20) {
    console.log(`   Porta ${currentPort} ocupada, tentando ${currentPort + 1}…`);
    currentPort++;
    setTimeout(() => server.listen(currentPort, HOST), 150);
    return;
  }
  if (err.code === 'EADDRINUSE') console.error(`\n❌ A porta ${currentPort} já está em uso. Feche o outro programa ou use outra porta, ex.: PORT=3001 npm start\n`);
  else console.error(err);
  process.exit(1);
});

server.on('listening', () => {
  const lan = lanAddresses();
  console.log('\n🎸 Band Hero no ar!\n');
  console.log(`   Neste computador:  http://localhost:${currentPort}`);
  if (lan.length) {
    lan.forEach((ip, i) => console.log(`   Na rede local:     http://${ip}:${currentPort}${i === 0 ? '   ← mande este para quem está no mesmo Wi-Fi' : ''}`));
  } else {
    console.log('   (não achei um endereço de rede local: o computador está conectado ao Wi-Fi?)');
  }
  if (ADMIN.origem) console.log(`\n   Admin: senha definida ${ADMIN.origem}.`);
  else {
    console.log(`\n   🔑 Senha de admin desta vez: ${ADMIN.senha}`);
    console.log('      (muda sempre que o servidor liga; para fixar, crie senha-admin.txt com a sua senha)');
  }
  console.log(`   Painel do admin:   http://localhost:${currentPort}/admin`);
  console.log(`   Músicas enviadas: ${library.size} (pasta ${path.relative(process.cwd(), UPLOAD_DIR).startsWith('..') ? UPLOAD_DIR : path.relative(process.cwd(), UPLOAD_DIR)})`);
  console.log('\n   Para desligar: feche esta janela ou aperte Ctrl+C\n');
});

loadLibrary();
loadCareer();
server.listen(currentPort, HOST);
