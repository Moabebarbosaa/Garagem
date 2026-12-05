// Guitar Villain — telas, sala online e fluxo do jogo.
import { AudioEngine } from './audio.js';
import { Net } from './net.js';
import { getSong, formatTime, STYLE_LABEL } from './music.js';
import { buildChart, DIFFS, DIFF_ORDER, PARTS, PART_LABEL, partsOf, pickPart } from './chart.js';
import { Game, ATTACK_INFO } from './game.js';
import { LANE_COLORS } from './highway.js';
import { loadSettings, saveSettings, KEY_PRESETS, DEFAULTS, keyLabel, getBest, setBest } from './settings.js';
import {
  isUpload, refreshLibrary, libraryState, libraryIds, libraryMeta, uploadStatus, ensureLoaded, onLibraryChange,
  analyzeFiles, packSong, previewCounts, uploadSong, songFromData, tagsFromFileName, guessRoles, ROLES, ROLE_LABEL, MIN_PART_NOTES,
  isAdmin, checkAdmin, adminLogin, adminLogout, renameSong, deleteSong,
} from './library.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const songKey = (sel) => sel?.id || '';
// recorde de cada música, por instrumento (guitarra mantém a chave antiga)
const recordKey = (sel, part) => (part && part !== 'guitar' ? `${songKey(sel)}:${part}` : songKey(sel));
const stars = (n) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));
const COLORS = ['#ff2e88', '#ff3348', '#ff8a1c', '#ffd21f', '#22d65e', '#22d3ee', '#2b8cff', '#a855f7'];

const settings = loadSettings();
if (!settings.name) settings.name = `Vilão ${10 + Math.floor(Math.random() * 90)}`;
if (!DIFFS[settings.difficulty]) settings.difficulty = 'medium';

const audio = new AudioEngine();
audio.volume = settings.volume;
const net = new Net();

const app = {
  mode: null, // 'solo' | 'online'
  room: null,
  myId: null,
  sel: null, // música escolhida no modo solo ({ id, seed }); null = nenhuma ainda
  diff: settings.difficulty,
  part: settings.instrument || 'full',
  partReq: null, // último pedido de instrumento mandado ao servidor (evita repetir)
  game: null,
  previewing: null,
  previewTimer: null,
  songItems: [],
};
window.GV = app; // ajuda na depuração pelo console

// O navegador só libera áudio depois de um gesto do usuário.
['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, () => audio.ensure(), { capture: true }));

function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
}
function currentScreen() {
  return document.querySelector('.screen.active')?.id;
}

let toastTimer;
function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// Aberto como localhost? Descobre o endereço da rede local para os convites.
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];
app.lanUrl = null;
if (LOCAL_HOSTS.includes(location.hostname)) {
  fetch('/api/info')
    .then((r) => r.json())
    .then((info) => {
      if (!info.lan?.length) return;
      app.lanUrl = `http://${info.lan[0]}:${location.port || info.port}`;
      $('#lan-hint').innerHTML = `Quem está na mesma rede entra por <b>${esc(app.lanUrl)}</b>`;
      if (app.room) renderRoom();
    })
    .catch(() => {});
}
function inviteBase() {
  return app.lanUrl || location.origin;
}

function setUrlRoom(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('sala', code);
  else url.searchParams.delete('sala');
  history.replaceState(null, '', url);
}

// ================================================================ início
const nameInput = $('#name');
nameInput.value = settings.name;
nameInput.addEventListener('input', () => {
  settings.name = nameInput.value.trim();
  saveSettings(settings);
});

function renderColors() {
  $('#colors').innerHTML = COLORS.map((c) => `<button data-color="${c}" class="${c === settings.color ? 'sel' : ''}" style="background:${c}" aria-label="Cor ${c}"></button>`).join('');
}
$('#colors').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-color]');
  if (!b) return;
  settings.color = b.dataset.color;
  saveSettings(settings);
  renderColors();
});
renderColors();

function ensureName() {
  if (!settings.name) {
    settings.name = `Vilão ${10 + Math.floor(Math.random() * 90)}`;
    nameInput.value = settings.name;
  }
  saveSettings(settings);
}

async function goOnline() {
  ensureName();
  if (!net.connected) await net.connect();
  app.myId = net.id;
  net.send('hello', { name: settings.name, color: settings.color, difficulty: app.diff });
}

$('#btn-create').onclick = async () => {
  try {
    await goOnline();
    net.send('create');
  } catch {
    toast('Não consegui conectar ao servidor. Ele está rodando? (npm start)');
  }
};

async function joinCode() {
  const code = $('#join-code').value.trim().toUpperCase();
  if (code.length !== 4) return toast('Digite o código de 4 letras da sala.');
  try {
    await goOnline();
    net.send('join', { code });
  } catch {
    toast('Não consegui conectar ao servidor.');
  }
}
$('#btn-join').onclick = joinCode;
$('#join-code').addEventListener('keydown', (e) => e.key === 'Enter' && joinCode());
$('#join-code').addEventListener('input', (e) => (e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '')));

$('#btn-solo').onclick = () => {
  ensureName();
  app.mode = 'solo';
  app.room = null;
  document.body.classList.add('solo');
  show('screen-room');
  renderRoom();
  loadLibrary();
};

// ================================================================ músicas enviadas (MP3)
function loadLibrary() {
  refreshLibrary().catch(() => {});
}
onLibraryChange(() => {
  document.body.classList.toggle('is-admin', isAdmin());
  if (currentScreen() === 'screen-room' && (app.mode === 'solo' || app.room)) renderRoom();
  if (!$('#modal-admin').classList.contains('hidden')) renderAdmin();
});
document.body.classList.toggle('is-admin', isAdmin());
checkAdmin();

/** Começa a baixar uma música enviada (se ainda não baixou). Erros aparecem no painel da música. */
function prefetch(sel) {
  if (!isUpload(sel?.id)) return;
  const st = uploadStatus(sel.id);
  if (st.state === 'idle') ensureLoaded(sel.id, audio.ensure()).catch(() => {});
}

const invited = new URLSearchParams(location.search).get('sala');
if (invited) {
  $('#join-code').value = invited.toUpperCase().slice(0, 4);
  setTimeout(() => toast(`Convite para a sala ${invited.toUpperCase()}: escolha seu nome e clique em “Entrar na sala”.`, 5000), 300);
}

// ================================================================ rede
net.on('room', (m) => {
  app.room = m;
  app.mode = 'online';
  document.body.classList.remove('solo');
  setUrlRoom(m.code);
  const me = m.players.find((p) => p.id === app.myId);
  if (me && DIFFS[me.difficulty]) app.diff = me.difficulty;
  if (currentScreen() === 'screen-home') {
    show('screen-room');
    loadLibrary();
  }
  renderRoom();
});
net.on('error', (m) => toast(m.msg));
net.on('start', (m) => startOnline(m));
net.on('live', (m) => app.game?.applyLive(m.players));
net.on('attacked', (m) => app.game?.receiveAttack(m.kind, m.fromName));
net.on('feed', (m) => handleFeed(m));
net.on('results', (m) => showOnlineResults(m));
net.on('close', () => {
  if (app.mode !== 'online') return;
  app.game?.destroy();
  app.game = null;
  app.mode = null;
  app.room = null;
  setUrlRoom(null);
  show('screen-home');
  toast('A conexão com o servidor caiu.');
});

function playerName(id) {
  if (id === app.myId) return 'você';
  return app.room?.players.find((p) => p.id === id)?.name || 'alguém';
}

function handleFeed(m) {
  if (m.kind === 'attack') {
    const info = ATTACK_INFO[m.attack];
    if (!info) return;
    app.game?.addFeed(`${cap(playerName(m.from))} lançou ${info.icon} ${info.label} em ${playerName(m.to)}`, m.to === app.myId ? '#fca5a5' : '#e9d5ff');
  } else if (m.kind === 'eliminated') {
    app.game?.addFeed(`☠ ${cap(playerName(m.id))} foi eliminado!`, '#fca5a5');
  } else if (m.kind === 'left') {
    if (app.game) app.game.addFeed(`${m.name} saiu da sala`, '#a596b8');
    else toast(`${m.name} saiu da sala.`);
  }
}

// ================================================================ sala
function isHost() {
  return app.mode !== 'online' || app.room?.hostId === app.myId;
}
function currentSel() {
  return app.mode === 'online' ? app.room.song : app.sel;
}

function renderRoom() {
  const online = app.mode === 'online';
  const r = app.room;
  const host = isHost();
  // solo sem música escolhida (ou a escolhida foi apagada): fica com a enviada mais recentemente
  if (!online && libraryIds().length && !libraryIds().includes(app.sel?.id)) app.sel = { id: libraryIds()[0], seed: 0 };
  const sel = currentSel();
  const me = online ? r.players.find((p) => p.id === app.myId) : null;

  // jogadores
  const selSong = getSong(sel); // null = nenhuma música escolhida
  const multi = !!selSong && partsOf(selSong).length > 1;
  const list = online ? r.players : [{ id: 'me', name: settings.name, color: settings.color, difficulty: app.diff, instrument: selSong ? pickPart(selSong, settings.instrument || app.part) : app.part }];
  $('#players').innerHTML = list
    .map((p) => {
      const tags = [];
      if (online && p.id === r.hostId) tags.push('<span class="badge host">👑 líder</span>');
      if (multi && PART_LABEL[p.instrument]) tags.push(`<span class="badge">${PART_LABEL[p.instrument]}</span>`);
      tags.push(`<span class="badge diff-${p.difficulty}">${DIFFS[p.difficulty]?.label || ''}</span>`);
      if (online && p.id !== r.hostId) tags.push(`<span class="badge ${p.ready ? 'ready' : ''}">${p.ready ? 'pronto' : 'esperando'}</span>`);
      if (online && p.inGame) tags.push('<span class="badge">tocando</span>');
      const you = p.id === app.myId || p.id === 'me' ? ' <span class="me">(você)</span>' : '';
      return `<li><span class="dot" style="color:${p.color};background:${p.color}"></span><span class="pname">${esc(p.name)}${you}</span>${tags.join('')}</li>`;
    })
    .join('');
  $('#player-count').textContent = online ? `${r.players.length}/8` : '';
  if (online) {
    $('#share-hint').innerHTML = app.lanUrl
      ? `Mande o convite para os amigos. Na mesma rede eles também podem abrir <b>${esc(app.lanUrl)}</b> e digitar o código <b>${r.code}</b>.`
      : 'Mande o código ou o convite para seus amigos. Cabem até 8 vilões por sala.';
  }
  if (online) $('#room-code').textContent = r.code;
  $('#battle-toggle').checked = !!r?.battle;
  $('#battle-toggle').disabled = !host;
  $('#song-host-hint').textContent = online ? (host ? '(você escolhe)' : '(o líder escolhe)') : '';

  renderSongs(sel, host);
  renderDiffs();

  prefetch(sel);
  const song = getSong(sel);
  const noSong = !song;
  const pending = !!song?.pending;
  renderParts(song, me);
  if (noSong) {
    const hint = !libraryIds().length ? '' : host ? 'Escolha uma na lista.' : 'Esperando o líder escolher.';
    $('#song-info').innerHTML = `<b>Nenhuma música escolhida</b>${hint ? `<br><span class="muted">${hint}</span>` : ''}`;
  } else if (pending) {
    const st = uploadStatus(sel.id);
    const status =
      st.state === 'error'
        ? `⚠️ ${esc(st.error || 'Não consegui baixar a música.')} <button class="link" id="btn-retry-song">tentar de novo</button>`
        : `Baixando a música… ${Math.round(st.progress * 100)}%`;
    $('#song-info').innerHTML = `<b>${esc(song.title)}</b>${artistLine(song)}MP3 · ${song.bpm} BPM · ${formatTime(song.duration)}<br>${status}`;
  } else {
    const chart = buildChart(song, app.diff, app.part);
    const best = getBest(recordKey(sel, app.part), app.diff);
    const of = partsOf(song).length > 1 ? ` de ${PART_LABEL[app.part]}` : '';
    const legend = chart.part === 'drums' ? `<br><span class="muted drum-legend">${drumLegend(DIFFS[app.diff].lanes)}</span>` : '';
    $('#song-info').innerHTML = `<b>${esc(song.title)}</b>${artistLine(song)}${STYLE_LABEL[song.style]} · ${song.bpm} BPM · ${formatTime(song.duration)}<br>${chart.total} notas${of} no ${DIFFS[app.diff].label}${best ? ` · seu recorde: ${best.toLocaleString('pt-BR')}` : ''}${legend}`;
  }

  const startBtn = $('#btn-start');
  const readyBtn = $('#btn-ready');
  if (online) {
    readyBtn.classList.toggle('hidden', host);
    readyBtn.classList.toggle('ready-on', !!me?.ready);
    readyBtn.textContent = me?.ready ? '✓ Pronto! (clique para cancelar)' : 'Estou pronto!';
    readyBtn.disabled = r.state !== 'lobby' || ((pending || noSong) && !me?.ready);
    startBtn.classList.toggle('hidden', !host);
    startBtn.textContent = 'Começar!';
    const waiting = r.players.filter((p) => p.id !== r.hostId && !p.ready);
    startBtn.disabled = r.state !== 'lobby' || waiting.length > 0 || pending || noSong;
    let hint;
    if (r.state !== 'lobby') hint = 'Tem uma partida rolando. Você entra na próxima.';
    else if (noSong) hint = !libraryIds().length ? 'Sem música no servidor ainda.' : host ? 'Escolha uma música para começar.' : 'Esperando o líder escolher a música…';
    else if (pending) hint = 'Esperando a música terminar de baixar…';
    else if (host) hint = r.players.length === 1 ? 'Você está sozinho na sala. Mande o código pros amigos ou comece assim mesmo.' : waiting.length ? `Esperando: ${waiting.map((p) => p.name).join(', ')}.` : 'Todo mundo pronto. Solta o som!';
    else hint = me?.ready ? 'Esperando o líder começar…' : 'Escolha a dificuldade e clique em “Estou pronto!”.';
    $('#start-hint').textContent = hint;
  } else {
    startBtn.classList.remove('hidden');
    startBtn.disabled = pending || noSong;
    startBtn.textContent = 'Tocar!';
    $('#start-hint').textContent = `Teclas: ${settings.keys.slice(0, DIFFS[app.diff].lanes).map(keyLabel).join(' ')} · Poder Vilão: ${keyLabel(settings.powerKey)}`;
  }
}

const artistLine = (song) => (song.artist ? `<span class="muted">${esc(song.artist)}</span><br>` : '');

/** Que peça da bateria é cada cor (com menos cores, as peças parecidas dividem a mesma; ver chart.js). */
function drumLegend(lanes) {
  const names = { 5: ['bumbo', 'caixa', 'chimbal', 'tons', 'pratos'], 4: ['bumbo', 'caixa', 'chimbal e pratos', 'tons'], 3: ['bumbo', 'caixa e tons', 'chimbal e pratos'] }[lanes];
  const colors = ['verde', 'vermelho', 'amarelo', 'azul', 'laranja'];
  return names.map((n, i) => `${colors[i]} ${n}`).join(' · ');
}

/** "Seu instrumento": só aparece quando a música tem mais de um instrumento tocável. */
function renderParts(song, me) {
  if (!song) {
    if (app.mode === 'online') app.part = me?.instrument || 'guitar';
    $('#parts-box').classList.add('hidden');
    return;
  }
  const parts = partsOf(song);
  const want = settings.instrument || 'full';
  if (app.mode === 'online') {
    app.part = me?.instrument || 'guitar';
    // a música nova tem o instrumento que o jogador prefere? pede para o servidor trocar (uma vez só)
    const req = `${songKey(app.room.song)}:${want}`;
    if (app.room.state === 'lobby' && !song.pending && app.part !== want && parts.includes(want) && app.partReq !== req) {
      app.partReq = req;
      net.send('setInstrument', { instrument: want });
    }
  } else app.part = pickPart(song, want);
  $('#parts-box').classList.toggle('hidden', parts.length < 2);
  if (parts.length < 2) return;
  const locked = app.mode === 'online' && app.room?.state !== 'lobby';
  $('#parts').style.gridTemplateColumns = `repeat(${parts.length}, 1fr)`;
  $('#parts').innerHTML = parts
    .map((k) => `<button data-part="${k}" class="${k === app.part ? 'sel' : ''}" ${locked ? 'disabled' : ''}>${PART_LABEL[k]}<span class="stars">${stars(song.parts[k].stars || 0)}</span></button>`)
    .join('');
}

$('#parts').addEventListener('click', (e) => {
  const b = e.target.closest('[data-part]');
  if (!b || b.disabled) return;
  app.part = b.dataset.part;
  settings.instrument = app.part;
  saveSettings(settings);
  if (app.mode === 'online') {
    app.partReq = `${songKey(app.room.song)}:${app.part}`;
    net.send('setInstrument', { instrument: app.part });
  }
  renderRoom();
});

/** Por que a lista de músicas está vazia. */
function emptyLibraryMsg() {
  const st = libraryState();
  if (st === 'error') return 'Não consegui buscar as músicas no servidor. <button class="link" data-retry-list>tentar de novo</button>';
  if (st !== 'ready') return 'Carregando as músicas…';
  return isAdmin() ? 'Nenhuma música enviada ainda. Envie a primeira com o botão abaixo.' : 'Nenhuma música enviada ainda. Peça para o admin enviar uma.';
}

/** Lista de músicas: só as enviadas pelo admin, da mais nova para a mais velha. */
function renderSongs(sel, canPick) {
  const ids = libraryIds();
  // a música da sala pode chegar antes da lista
  if (isUpload(sel?.id) && !ids.includes(sel.id)) ids.unshift(sel.id);
  const items = ids.map((id) => ({ id, seed: 0 }));
  app.songItems = items;
  const list = $('#songs');
  if (!items.length) {
    list.innerHTML = `<li class="empty">${emptyLibraryMsg()}</li>`;
    return;
  }
  const scroll = list.scrollTop;
  list.innerHTML = items
    .map((it, k) => {
      const s = getSong(it);
      const key = songKey(it);
      const on = app.previewing === key;
      const st = uploadStatus(it.id);
      const loading = st.state === 'loading' ? ` · <span class="loading">${Math.round(st.progress * 100)}%</span>` : '';
      const kind = partsOf(s).length > 1 ? partsOf(s).map((k) => PART_LABEL[k]).join(', ') : STYLE_LABEL[s.style];
      return `<li data-k="${k}" class="${key === songKey(sel) ? 'sel' : ''} ${canPick ? '' : 'locked'}">
        <span class="st">${esc(s.title)}</span>
        <span class="sa">${esc(s.artist || 'Artista desconhecido')} · ${kind}${loading}</span>
        <span class="meta"><span class="stars">${stars(s.stars)}</span><br>${s.bpm} BPM · ${formatTime(s.duration)}</span>
        <button class="play ${on ? 'on' : ''}" data-play="${k}" title="Ouvir prévia">${on ? '■' : '▶'}</button>
      </li>`;
    })
    .join('');
  list.scrollTop = scroll;
}

$('#song-info').addEventListener('click', (e) => {
  if (!e.target.closest('#btn-retry-song')) return;
  const sel = currentSel();
  if (isUpload(sel?.id)) ensureLoaded(sel.id, audio.ensure()).catch(() => {});
});

$('#songs').addEventListener('click', (e) => {
  if (e.target.closest('[data-retry-list]')) return loadLibrary();
  const play = e.target.closest('[data-play]');
  if (play) {
    togglePreview(app.songItems[+play.dataset.play]);
    return;
  }
  const li = e.target.closest('li[data-k]');
  if (!li) return;
  if (!isHost()) return toast('Só o líder da sala escolhe a música.');
  pickSong(app.songItems[+li.dataset.k]);
});

function pickSong(sel) {
  if (app.mode === 'online') net.send('setSong', { song: sel });
  else {
    app.sel = sel;
    renderRoom();
  }
}

function togglePreview(sel) {
  const key = songKey(sel);
  clearTimeout(app.previewTimer);
  if (app.previewing === key) {
    stopPreview();
  } else if (getSong(sel).pending) {
    // música enviada que ainda não baixou: baixa e toca a prévia em seguida
    app.previewing = key;
    ensureLoaded(sel.id, audio.ensure())
      .then(() => {
        if (app.previewing !== key) return;
        audio.preview(getSong(sel), 12);
        app.previewTimer = setTimeout(stopPreview, 12500);
      })
      .catch((err) => {
        if (app.previewing === key) stopPreview();
        toast(err.message);
      });
  } else {
    audio.preview(getSong(sel), 12);
    app.previewing = key;
    app.previewTimer = setTimeout(stopPreview, 12500);
  }
  if (currentScreen() === 'screen-room') renderSongs(currentSel(), isHost());
}

function stopPreview() {
  clearTimeout(app.previewTimer);
  if (app.previewing) audio.stopSong(0.2);
  app.previewing = null;
  if (currentScreen() === 'screen-room' && (app.mode === 'solo' || app.room)) renderSongs(currentSel(), isHost());
}

function renderDiffs() {
  const sub = { easy: '3 cores', medium: '4 cores', hard: '5 cores', expert: '5 + acordes' };
  $('#diffs').innerHTML = DIFF_ORDER.map((d) => `<button data-diff="${d}" class="${d === app.diff ? 'sel' : ''}">${DIFFS[d].label}<small>${sub[d]}</small></button>`).join('');
}
$('#diffs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-diff]');
  if (!b) return;
  if (app.mode === 'online' && app.room?.state !== 'lobby') return;
  app.diff = b.dataset.diff;
  settings.difficulty = app.diff;
  saveSettings(settings);
  if (app.mode === 'online') net.send('setDifficulty', { difficulty: app.diff });
  renderRoom();
});

$('#battle-toggle').onchange = (e) => net.send('setBattle', { on: e.target.checked });

$('#btn-ready').onclick = () => {
  const me = app.room?.players.find((p) => p.id === app.myId);
  net.send('ready', { ready: !me?.ready });
};

$('#btn-start').onclick = () => {
  const song = getSong(currentSel());
  if (!song || song.pending) return;
  if (app.mode === 'online') net.send('start', { duration: song.duration });
  else startSolo();
};

$('#btn-leave').onclick = () => {
  stopPreview();
  if (app.mode === 'online') {
    net.send('leave');
    net.close();
    setUrlRoom(null);
  }
  app.mode = null;
  app.room = null;
  show('screen-home');
};

$('#btn-copy').onclick = async () => {
  const link = `${inviteBase()}${location.pathname}?sala=${app.room.code}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('Convite copiado! Mande para os amigos.');
  } catch {
    toast(link, 6000);
  }
};

// ================================================================ partida
function launchGame({ song, chart, part, mode, opponents, battle, startCtx }) {
  stopPreview();
  app.game?.destroy();
  show('screen-game');
  $('#pause').classList.add('hidden');
  const g = new Game({
    canvas: $('#game'),
    audio,
    song,
    chart,
    part,
    settings,
    mode,
    me: { id: app.myId, name: settings.name, color: settings.color },
    opponents,
    battle,
    net,
    onFinish: (stats) => onGameFinish(stats, song),
    onEscape: () => togglePause(),
  });
  const ap = new URLSearchParams(location.search).get('autoplay');
  if (ap) g.autoplay = Math.min(1, parseFloat(ap) || 1);
  app.game = g;
  g.start(startCtx);
}

function startSolo() {
  const song = getSong(app.sel);
  if (!song || song.pending) return;
  const part = pickPart(song, app.part);
  const chart = buildChart(song, app.diff, part);
  const ctx = audio.ensure();
  launchGame({ song, chart, part, mode: 'solo', opponents: [], battle: false, startCtx: ctx.currentTime + 3.2 });
}

async function startOnline(m) {
  const me = m.roster.find((p) => p.id === app.myId);
  if (!me || !getSong(m.song)) return;
  if (getSong(m.song).pending) {
    toast('Terminando de baixar a música…');
    try {
      await ensureLoaded(m.song.id, audio.ensure());
    } catch (err) {
      toast(`Não deu para baixar a música: ${err.message}`);
      return;
    }
  }
  const song = getSong(m.song);
  const part = pickPart(song, me.instrument);
  const chart = buildChart(song, me.difficulty, part);
  const opponents = m.roster.filter((p) => p.id !== app.myId).map((p) => ({ ...p, chart: buildChart(song, p.difficulty, p.instrument) }));
  const ctx = audio.ensure();
  const delay = (m.startAt - net.offset - Date.now()) / 1000;
  launchGame({ song, chart, part, mode: 'online', opponents, battle: m.battle, startCtx: ctx.currentTime + delay });
}

function onGameFinish(stats, song) {
  if (app.mode !== 'solo') return; // online: espera o resultado de todos
  setTimeout(() => {
    if (!app.game || app.mode !== 'solo') return;
    const part = app.game.part;
    app.game.destroy();
    app.game = null;
    showSoloResults(stats, song, part);
  }, stats.failed ? 400 : 1600);
}

function togglePause() {
  const g = app.game;
  if (!g || g.finished) return;
  const ov = $('#pause');
  if (!ov.classList.contains('hidden')) return resumeGame();
  if (app.mode === 'solo') g.pause();
  $('#pause-title').textContent = app.mode === 'solo' ? 'Pausado' : 'Sair da partida?';
  $('#btn-resume').textContent = app.mode === 'solo' ? 'Continuar' : 'Voltar ao jogo';
  ov.classList.remove('hidden');
}

function resumeGame() {
  $('#pause').classList.add('hidden');
  if (app.game?.paused) app.game.resume();
}

$('#btn-resume').onclick = resumeGame;
$('#btn-restart').onclick = () => startSolo();
$('#btn-quit').onclick = () => {
  $('#pause').classList.add('hidden');
  app.game?.destroy();
  app.game = null;
  audio.resume();
  if (app.mode === 'online') {
    net.send('leave');
    net.close();
    app.mode = null;
    app.room = null;
    setUrlRoom(null);
    show('screen-home');
  } else {
    show('screen-room');
    renderRoom();
  }
};
$('#touch-power').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  app.game?.activatePower();
});
$('#game').addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  const g = app.game;
  if (document.hidden && g && app.mode === 'solo' && !g.paused && !g.finished) togglePause();
});

// ================================================================ resultados
function renderRanking(rows) {
  $('#ranking').innerHTML = rows
    .map((r, k) => {
      const tags = [];
      if (r.me) tags.push('<span class="tag">você</span>');
      if (r.eliminated) tags.push('<span class="tag red">☠ eliminado</span>');
      if (r.failed) tags.push('<span class="tag red">vaiado</span>');
      if (r.incomplete) tags.push('<span class="tag">não terminou</span>');
      if (r.record) tags.push('<span class="tag gold">novo recorde</span>');
      return `<li style="animation-delay:${k * 0.08}s">
        <span class="pos">${k + 1}º</span>
        <span class="rname"><span class="dot" style="background:${esc(r.color)}"></span>${esc(r.name)} ${tags.join(' ')}</span>
        <span class="rstats">${r.instrument && r.instrument !== 'guitar' ? `${PART_LABEL[r.instrument]} · ` : ''}${DIFFS[r.difficulty]?.label || ''} · ${r.accuracy}% de acerto · combo máx. ${r.maxCombo} · ${r.hits}/${r.total} notas</span>
        <span class="rscore">${Number(r.score).toLocaleString('pt-BR')}<span class="stars">${stars(r.stars || 0)}</span></span>
      </li>`;
    })
    .join('');
}

function showSoloResults(stats, song, part = app.part) {
  const key = recordKey(app.sel, part);
  const best = getBest(key, app.diff);
  const record = !stats.failed && stats.score > best;
  if (record) setBest(key, app.diff, stats.score);
  $('#results-title').textContent = stats.failed ? 'Vaiado!' : record ? 'Novo recorde!' : stats.stars >= 4 ? 'Mandou bem!' : 'Fim de show';
  $('#results-song').textContent = `${song.title} — ${song.artist}`;
  renderRanking([{ name: settings.name, color: settings.color, ...stats, instrument: part, record }]);
  $('#btn-again').classList.remove('hidden');
  $('#btn-back-room').textContent = 'Escolher outra música';
  show('screen-results');
}

function showOnlineResults(m) {
  const song = getSong(m.song);
  const finish = () => {
    app.game?.destroy();
    app.game = null;
    $('#pause').classList.add('hidden');
    const rows = m.ranking.map((r) => ({ ...r, me: r.id === app.myId }));
    const winner = rows[0];
    $('#results-title').textContent = rows.length < 2 ? 'Resultado' : winner.id === app.myId ? 'Você venceu!' : `${winner.name} venceu!`;
    $('#results-song').textContent = `${song.title} — ${song.artist}${m.battle ? ' · Modo Batalha' : ''}`;
    renderRanking(rows);
    $('#btn-again').classList.add('hidden');
    $('#btn-back-room').textContent = 'Voltar à sala';
    show('screen-results');
  };
  if (app.game) setTimeout(finish, 800);
  else finish();
}

$('#btn-again').onclick = () => startSolo();
$('#btn-back-room').onclick = () => {
  if (!app.mode) return show('screen-home');
  show('screen-room');
  renderRoom();
};

// ================================================================ configurações
let listening = null; // { kind: 'lane', i } | { kind: 'power' }

function renderSettings() {
  $('#key-binds').innerHTML = settings.keys
    .map((k, i) => `<button class="keycap ${listening?.kind === 'lane' && listening.i === i ? 'listening' : ''}" data-lane="${i}" style="border-bottom-color:${LANE_COLORS[i]};color:${LANE_COLORS[i]}">${listening?.kind === 'lane' && listening.i === i ? '…' : esc(keyLabel(k))}</button>`)
    .join('');
  const pk = $('#power-key');
  pk.textContent = listening?.kind === 'power' ? 'aperte uma tecla…' : keyLabel(settings.powerKey);
  pk.classList.toggle('listening', listening?.kind === 'power');
  $('#speed').value = settings.speed;
  $('#speed-val').textContent = `${Number(settings.speed).toFixed(1)}x`;
  $('#volume').value = settings.volume;
  $('#vol-val').textContent = `${Math.round(settings.volume * 100)}%`;
  $('#offset').value = settings.offset;
  $('#offset-val').textContent = `${settings.offset > 0 ? '+' : ''}${settings.offset} ms`;
  $('#nofail').checked = !!settings.noFail;
}

function openModal(id) {
  if (id === '#modal-settings') renderSettings();
  $(id).classList.remove('hidden');
}
function closeModals() {
  listening = null;
  cancelUpload();
  document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
  if (currentScreen() === 'screen-room') renderRoom();
}
$('#btn-settings').onclick = () => openModal('#modal-settings');
$('#btn-settings-2').onclick = () => openModal('#modal-settings');
$('#btn-help').onclick = () => openModal('#modal-help');
document.querySelectorAll('.modal').forEach((m) =>
  m.addEventListener('click', (e) => {
    if (e.target === m || e.target.closest('[data-close]')) closeModals();
  }),
);

$('#key-binds').addEventListener('click', (e) => {
  const b = e.target.closest('[data-lane]');
  if (!b) return;
  listening = { kind: 'lane', i: +b.dataset.lane };
  renderSettings();
});
$('#power-key').onclick = () => {
  listening = { kind: 'power' };
  renderSettings();
};
window.addEventListener(
  'keydown',
  (e) => {
    if (!listening) {
      if (e.code === 'Escape' && document.querySelector('.modal:not(.hidden)')) closeModals();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.code !== 'Escape') {
      if (listening.kind === 'lane') {
        const other = settings.keys.indexOf(e.code);
        if (other >= 0) settings.keys[other] = settings.keys[listening.i];
        settings.keys[listening.i] = e.code;
        if (settings.powerKey === e.code) settings.powerKey = DEFAULTS.powerKey === e.code ? 'Enter' : DEFAULTS.powerKey;
      } else if (!settings.keys.includes(e.code)) settings.powerKey = e.code;
      saveSettings(settings);
    }
    listening = null;
    renderSettings();
  },
  { capture: true },
);
document.querySelectorAll('[data-preset]').forEach((b) =>
  b.addEventListener('click', () => {
    settings.keys = [...KEY_PRESETS[b.dataset.preset]];
    saveSettings(settings);
    renderSettings();
  }),
);
$('#speed').oninput = (e) => {
  settings.speed = +e.target.value;
  saveSettings(settings);
  renderSettings();
};
$('#volume').oninput = (e) => {
  settings.volume = +e.target.value;
  audio.setVolume(settings.volume);
  saveSettings(settings);
  renderSettings();
};
$('#offset').oninput = (e) => {
  settings.offset = +e.target.value;
  saveSettings(settings);
  renderSettings();
};
$('#nofail').onchange = (e) => {
  settings.noFail = e.target.checked;
  saveSettings(settings);
};
$('#btn-reset-settings').onclick = () => {
  Object.assign(settings, { keys: [...DEFAULTS.keys], powerKey: DEFAULTS.powerKey, offset: 0, speed: 1, volume: 0.8, noFail: false });
  audio.setVolume(settings.volume);
  saveSettings(settings);
  renderSettings();
};

// Calibração: o jogador toca junto com cliques e medimos a diferença média.
let calibrating = false;
$('#btn-calib').onclick = () => {
  if (calibrating) return;
  calibrating = true;
  document.activeElement?.blur();
  stopPreview();
  const ctx = audio.ensure();
  const beat = 0.6;
  const n = 14;
  const t0 = ctx.currentTime + 0.8;
  for (let k = 0; k < n; k++) audio.click(t0 + k * beat, k % 4 === 0 ? 1 : 0.7);
  const taps = [];
  const status = $('#calib-status');
  status.textContent = 'Aperte ESPAÇO junto com cada clique…';
  const onKey = (e) => {
    if (e.code !== 'Space') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    taps.push(ctx.currentTime - audio.latency());
    status.textContent = `Aperte ESPAÇO junto com cada clique… ${taps.length}/${n}`;
  };
  window.addEventListener('keydown', onKey, true);
  setTimeout(() => {
    window.removeEventListener('keydown', onKey, true);
    calibrating = false;
    const offs = [];
    for (const tap of taps) {
      let best = Infinity;
      for (let k = 3; k < n; k++) {
        const d = tap - (t0 + k * beat);
        if (Math.abs(d) < Math.abs(best)) best = d;
      }
      if (Math.abs(best) < 0.3) offs.push(best);
    }
    if (offs.length < 5) {
      status.textContent = 'Poucos toques válidos. Tente de novo.';
      return;
    }
    offs.sort((a, b) => a - b);
    const med = offs[Math.floor(offs.length / 2)] * 1000;
    settings.offset = Math.max(-200, Math.min(200, Math.round(med / 5) * 5));
    saveSettings(settings);
    renderSettings();
    status.textContent = `Pronto! Atraso ajustado para ${settings.offset} ms.`;
  }, (0.8 + n * beat + 0.6) * 1000);
};

// ================================================================ enviar música (admin)
const up = {
  items: null, // [{ file, role }] escolhidos
  session: null, // resultado de analyzeFiles (áudios decodificados + análise)
  res: null, // análise atual (muda com metade/dobro do BPM)
  data: null, // análise no formato salvo no servidor, com todos os instrumentos
  enabled: null, // instrumentos marcados como tocáveis
  busy: false,
  token: 0, // invalida uma análise em andamento quando o admin cancela
  metro: null, // metrônomo tocando: { gain, timer }
};

$('#btn-upload').onclick = () => {
  if (!isAdmin()) return toast('Só o admin envia músicas.');
  audio.ensure(); // libera o áudio enquanto ainda estamos dentro do clique
  $('#file-upload').value = '';
  $('#file-upload').click();
};

$('#file-upload').onchange = (e) => {
  const files = [...(e.target.files || [])];
  if (!files.length) return;
  if (files.length > 8) return toast('No máximo 8 faixas por música.');
  openUpload(files);
};

function upProgress(p, label) {
  $('#up-bar').style.width = `${Math.round(Math.max(0, Math.min(1, p)) * 100)}%`;
  if (label) $('#up-label').textContent = label;
}

function upError(msg) {
  $('#up-error').textContent = msg;
  $('#up-error').classList.remove('hidden');
  $('#up-progress').classList.add('hidden');
}

/** Abre a janela de envio: um arquivo já começa a análise; vários mostram a lista para conferir os instrumentos. */
function openUpload(files) {
  cancelUpload();
  stopPreview();
  const single = files.length === 1;
  const roles = single ? ['mix'] : guessRoles(files.map((f) => f.name));
  up.items = files.map((file, i) => ({ file, role: roles[i] }));
  const mb = files.reduce((a, f) => a + f.size, 0) / 1048576;
  $('#up-file').textContent = single ? `${files[0].name} · ${mb.toFixed(1)} MB` : `${files.length} faixas · ${mb.toFixed(1)} MB`;
  const guess = single ? tagsFromFileName(files[0].name) : {};
  $('#up-title-in').value = guess.title || '';
  $('#up-artist-in').value = guess.artist || '';
  $('#up-error').classList.add('hidden');
  $('#up-result').classList.add('hidden');
  $('#btn-up-save').disabled = true;
  $('#up-stems').classList.toggle('hidden', single);
  $('#up-progress').classList.toggle('hidden', !single);
  if (!single) renderStemList();
  openModal('#modal-upload');
  if (single) startAnalysis();
}

function renderStemList() {
  $('#up-stem-list').innerHTML = up.items
    .map(
      (it, i) => `<li><span class="fname" title="${esc(it.file.name)}">${esc(it.file.name)}</span>
        <select data-stem="${i}">${ROLES.map((r) => `<option value="${r}" ${r === it.role ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select></li>`,
    )
    .join('');
}

$('#up-stem-list').addEventListener('change', (e) => {
  const sel = e.target.closest('[data-stem]');
  if (sel) up.items[+sel.dataset.stem].role = sel.value;
});

$('#btn-up-analyze').onclick = () => {
  const playable = up.items.filter((it) => ['guitar', 'bass', 'keys', 'drums'].includes(it.role));
  const dup = playable.find((it, i) => playable.findIndex((o) => o.role === it.role) !== i);
  if (dup) return upError(`Só pode ter uma faixa de ${ROLE_LABEL[dup.role]}. Marque as outras como “Outros”.`);
  if (!playable.length) return upError('Marque pelo menos uma faixa como guitarra, baixo, teclado ou bateria.');
  startAnalysis();
};

async function startAnalysis() {
  const token = ++up.token;
  $('#up-stems').classList.add('hidden');
  $('#up-error').classList.add('hidden');
  $('#up-progress').classList.remove('hidden');
  upProgress(0, 'Lendo os arquivos…');
  try {
    const session = await analyzeFiles(up.items, audio.ensure(), (p, label) => token === up.token && upProgress(p, label));
    if (token !== up.token) return session.dispose();
    up.session = session;
    if (session.tags.title && !$('#up-title-in').value.trim()) $('#up-title-in').value = session.tags.title;
    else if (session.tags.title && session.single) $('#up-title-in').value = session.tags.title;
    if (session.tags.artist) $('#up-artist-in').value = session.tags.artist;
    up.enabled = null;
    showAnalysis(session.res);
  } catch (err) {
    if (token !== up.token) return;
    upError(err.message || 'Não consegui analisar essa música.');
    if (up.items.length > 1) $('#up-stems').classList.remove('hidden'); // dá para corrigir os instrumentos e tentar de novo
  }
}

function showAnalysis(res) {
  up.res = res;
  const all = PARTS.filter((k) => res.parts[k]); // Geral primeiro, como na sala
  up.data = packSong(up.session, res, '', '', all);
  // na primeira vez, faixas quase vazias (o Moises às vezes devolve teclado "fantasma") vêm desmarcadas
  if (!up.enabled) up.enabled = all.filter((k) => res.parts[k].length >= MIN_PART_NOTES);
  const counts = previewCounts(up.data);
  $('#up-progress').classList.add('hidden');
  $('#up-error').classList.add('hidden');
  $('#up-result').classList.remove('hidden');
  $('#up-summary').innerHTML = `<b>${Math.round(res.bpm)} BPM · ${formatTime(res.duration)}</b>`;
  $('#up-parts').innerHTML = all
    .map((k) => {
      const c = counts[k];
      const few = res.parts[k].length < MIN_PART_NOTES ? ' (quase vazia)' : '';
      const label = up.session.single ? `${PART_LABEL[k]} (da música inteira)` : k === 'full' ? 'Geral <small class="muted">(a música toda)</small>' : PART_LABEL[k];
      return `<li><label><input type="checkbox" data-part-on="${k}" ${up.enabled.includes(k) ? 'checked' : ''}>
        <span class="pname">${label}${few}</span><span class="stars">${stars(up.data.parts[k].stars)}</span></label>
        <span class="counts">Fácil ${c.easy} · Médio ${c.medium}<br>Difícil ${c.hard} · Expert ${c.expert}</span></li>`;
    })
    .join('');
  const base = res.bpmDetected;
  $('#up-tempo').innerHTML = [
    [0.5, 'metade'],
    [1, 'detectado'],
    [2, 'dobro'],
  ]
    .map(([m, label]) => `<button data-mult="${m}" class="${m === res.tempoMult ? 'sel' : ''}">${Math.round(base * m)} BPM<small>${label}</small></button>`)
    .join('');
  $('#btn-up-save').disabled = !up.enabled.length;
}

$('#up-parts').addEventListener('change', (e) => {
  const box = e.target.closest('[data-part-on]');
  if (!box || !up.enabled) return;
  const k = box.dataset.partOn;
  up.enabled = box.checked ? [...new Set([...up.enabled, k])] : up.enabled.filter((x) => x !== k);
  $('#btn-up-save').disabled = !up.enabled.length;
});

$('#up-tempo').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-mult]');
  if (!b || !up.session || up.busy) return;
  const mult = +b.dataset.mult;
  if (mult === up.res.tempoMult) return;
  const wasPlaying = !!up.metro;
  stopMetronome();
  up.busy = true;
  try {
    showAnalysis(await up.session.retempo(mult));
    if (wasPlaying) playMetronome();
  } catch (err) {
    toast(err.message);
  }
  up.busy = false;
});

$('#btn-up-listen').onclick = () => (up.metro ? stopMetronome() : playMetronome());

/** Toca 10 s do trecho mais forte da música com um clique em cada batida detectada. */
function playMetronome() {
  if (!up.session || !up.data) return;
  stopPreview();
  stopMetronome();
  const ctx = audio.ensure();
  const song = songFromData('metronomo', up.data, up.session.stems.map((st) => ({ key: st.key, buffer: st.buffer })));
  const from = song.previewT;
  const seconds = 10;
  const start = ctx.currentTime + 0.1;
  audio.playSong(song, start - from, { from, until: from + seconds });
  const gain = ctx.createGain();
  gain.gain.value = 0.9;
  gain.connect(audio.master);
  song.beats.forEach((b, k) => {
    if (b >= from && b < from + seconds) audio.click(start + (b - from), k % 4 === 0 ? 1 : 0.55, gain);
  });
  up.metro = { gain, timer: setTimeout(stopMetronome, (seconds + 0.3) * 1000) };
  $('#btn-up-listen').textContent = '■ Parar';
}

function stopMetronome() {
  if (!up.metro) return;
  clearTimeout(up.metro.timer);
  up.metro.gain.disconnect();
  up.metro = null;
  audio.stopSong(0.1);
  $('#btn-up-listen').textContent = '▶ Ouvir com o metrônomo';
}

function cancelUpload() {
  up.token++;
  stopMetronome();
  up.session?.dispose();
  up.session = null;
  up.res = null;
  up.data = null;
  up.enabled = null;
  up.busy = false;
}

$('#btn-up-save').onclick = async () => {
  if (!up.session || !up.res || up.busy || !up.enabled?.length) return;
  const title = $('#up-title-in').value.trim() || 'Música sem nome';
  const artist = $('#up-artist-in').value.trim();
  stopMetronome();
  up.busy = true;
  const btn = $('#btn-up-save');
  btn.disabled = true;
  $('#up-error').classList.add('hidden');
  $('#up-progress').classList.remove('hidden');
  upProgress(0, 'Enviando para o servidor…');
  const token = up.token;
  try {
    const data = packSong(up.session, up.res, title, artist, up.enabled);
    const meta = await uploadSong(up.session, data, (p) => upProgress(p, `Enviando para o servidor… ${Math.round(p * 100)}%`));
    if (token !== up.token) return; // fechou a janela durante o envio: a música fica na lista, mas não é escolhida
    up.busy = false;
    closeModals();
    if (isHost()) pickSong({ id: meta.id, seed: 0 });
    toast(meta.replaced ? `“${meta.title}” já estava no servidor: atualizei as notas e o nome.` : `“${meta.title}” entrou na lista de músicas!`);
  } catch (err) {
    up.busy = false;
    btn.disabled = false;
    upError(err.message);
  }
};

// ================================================================ admin
$('#btn-admin').onclick = () => {
  $('#admin-error').classList.add('hidden');
  $('#admin-pass').value = '';
  adminSig = '';
  renderAdmin();
  openModal('#modal-admin');
  if (isAdmin()) loadLibrary();
  else setTimeout(() => $('#admin-pass').focus(), 50);
};

let adminSig = '';
function renderAdmin() {
  const admin = isAdmin();
  $('#admin-login').classList.toggle('hidden', admin);
  $('#admin-panel').classList.toggle('hidden', !admin);
  if (!admin) return;
  const ids = libraryIds();
  // só redesenha se a lista mudou e ninguém está digitando (senão apaga o que o admin escreveu)
  const sig = ids.map((id) => `${id}:${libraryMeta(id)?.title}:${libraryMeta(id)?.artist}`).join('|');
  if (sig === adminSig && $('#admin-songs').children.length) return;
  if ($('#admin-songs').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  adminSig = sig;
  $('#admin-songs').innerHTML = ids.length
    ? ids
        .map((id) => {
          const m = libraryMeta(id) || {};
          const parts = (m.parts || []).map((p) => PART_LABEL[p.key]).join(', ');
          return `<li data-song="${id}">
            <input data-f="title" value="${esc(m.title || '')}" maxlength="60" aria-label="Título">
            <input data-f="artist" value="${esc(m.artist || '')}" maxlength="60" placeholder="Artista" aria-label="Artista">
            <button class="btn small" data-act="save">Salvar</button>
            <button class="btn small danger" data-act="del">Apagar</button>
            <span class="meta">${parts} · ${Math.round(m.bpm || 0)} BPM · ${formatTime(m.duration || 0)}</span>
          </li>`;
        })
        .join('')
    : '<li class="hint">Nenhuma música enviada ainda.</li>';
}

async function doAdminLogin() {
  const btn = $('#btn-admin-login');
  btn.disabled = true;
  try {
    await adminLogin($('#admin-pass').value);
    document.body.classList.add('is-admin');
    toast('Pronto: você é o admin neste navegador.');
    loadLibrary();
    renderAdmin();
    if (currentScreen() === 'screen-room') renderRoom();
  } catch (err) {
    $('#admin-error').textContent = err.message;
    $('#admin-error').classList.remove('hidden');
  }
  btn.disabled = false;
}
$('#btn-admin-login').onclick = doAdminLogin;
$('#admin-pass').addEventListener('keydown', (e) => e.key === 'Enter' && doAdminLogin());

$('#btn-admin-logout').onclick = () => {
  adminLogout();
  document.body.classList.remove('is-admin');
  closeModals();
  toast('Você saiu do admin.');
};

$('#admin-songs').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  const li = e.target.closest('[data-song]');
  if (!b || !li) return;
  const id = li.dataset.song;
  try {
    if (b.dataset.act === 'save') {
      await renameSong(id, li.querySelector('[data-f="title"]').value, li.querySelector('[data-f="artist"]').value);
      toast('Salvo.');
    } else if (!b.dataset.confirm) {
      // apagar pede um segundo clique
      b.dataset.confirm = '1';
      b.textContent = 'Apagar mesmo?';
      setTimeout(() => {
        if (!b.isConnected) return;
        delete b.dataset.confirm;
        b.textContent = 'Apagar';
      }, 3000);
    } else {
      await deleteSong(id);
      if (app.sel?.id === id) app.sel = null; // o solo passa para a mais nova que sobrou
      toast('Música apagada.');
    }
  } catch (err) {
    toast(err.message);
    if (!isAdmin()) renderAdmin();
  }
});
