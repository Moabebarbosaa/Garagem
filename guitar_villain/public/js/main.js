// Band Hero — menu principal, carreira, treino, salas online (todos contra todos e banda contra banda) e fluxo do jogo.
import { AudioEngine } from './audio.js';
import { Net } from './net.js';
import { getSong, formatTime, STYLE_LABEL } from './music.js';
import { buildChart, DIFFS, DIFF_ORDER, PARTS, PART_LABEL, partsOf, pickPart } from './chart.js';
import { Game, ATTACK_INFO, BAND_COLORS } from './game.js';
import { LANE_COLORS } from './highway.js';
import { loadSettings, saveSettings, KEY_PRESETS, DEFAULTS, keyLabel, getBest, setBest } from './settings.js';
import { isUpload, refreshLibrary, libraryState, libraryIds, libraryMeta, uploadStatus, ensureLoaded, onLibraryChange, isAdmin, checkAdmin } from './library.js';
import { fetchCareer, careerConfig, careerState, careerView, findSong, recordResult, nextUp, minStarsOf, genreLabel, genreGroup, migrateOldProgress } from './career.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const songKey = (sel) => sel?.id || '';
// recorde de cada música, por instrumento (guitarra mantém a chave antiga)
const recordKey = (sel, part) => (part && part !== 'guitar' ? `${songKey(sel)}:${part}` : songKey(sel));
const stars = (n) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));
const COLORS = ['#ff2e88', '#ff3348', '#ff8a1c', '#ffd21f', '#22d65e', '#22d3ee', '#2b8cff', '#a855f7'];
const TEAMS = ['A', 'B'];

const settings = loadSettings();
if (!settings.name) settings.name = `Vilão ${10 + Math.floor(Math.random() * 90)}`;
if (!DIFFS[settings.difficulty]) settings.difficulty = 'medium';
if (!DIFFS[settings.careerDiff]) settings.careerDiff = settings.difficulty;
migrateOldProgress(PARTS.includes(settings.instrument) ? settings.instrument : 'full');
if (![2, 3, 4].includes(settings.bandSize)) settings.bandSize = 2;
if (!['public', 'private'].includes(settings.roomVis)) settings.roomVis = 'public';
if (typeof settings.roomName !== 'string') settings.roomName = '';

const audio = new AudioEngine();
audio.volume = settings.volume;
const net = new Net();
const presence = { playing: false, tries: 0, retry: null, hidden: null, last: null }; // quem está online (veja mais abaixo)
// id deste aparelho, para duas abas abertas contarem como uma pessoa só
const DEVICE = (() => {
  try {
    let id = localStorage.getItem('gv-device');
    if (!/^[a-z0-9]{8,32}$/i.test(id || '')) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
      localStorage.setItem('gv-device', id);
    }
    return id;
  } catch {
    return null;
  }
})();

const app = {
  mode: null, // 'solo' (treino) | 'career' | 'online'
  room: null,
  myId: null,
  sel: null, // música escolhida no treino ({ id, seed }); null = nenhuma ainda
  diff: settings.difficulty,
  part: settings.instrument || 'full',
  partReq: null, // último pedido de instrumento mandado ao servidor (evita repetir)
  game: null,
  previewing: null,
  previewTimer: null,
  songItems: [],
  careerDiff: settings.careerDiff,
  careerGenre: typeof settings.careerGenre === 'string' ? settings.careerGenre : null, // gênero escolhido ('' = sem gênero)
  careerPart: PARTS.includes(settings.careerPart) ? settings.careerPart : null, // instrumento da carreira
  careerStep: 'genre', // 'genre' → 'part' → 'tiers'
  careerSel: null, // { tierId, songId } escolhida na tela da carreira
  careerPlay: null, // { tierId, songId, at: { genre, part, diff } } que está tocando
  encoreNext: null, // bis que acabou de ser liberado
  starting: false,
  roomList: null, // salas abertas (tela do multiplayer); null = ainda não chegou
  prepLoad: null, // música da preparação que já mandei baixar
  rouletteKey: null, // roleta que está girando na tela (para não recomeçar a animação)
};
window.GV = app; // ajuda na depuração pelo console

// O navegador só libera áudio depois de um gesto do usuário. No iPhone o toque só conta no fim
// (touchend/pointerup/click), não no pointerdown.
['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'].forEach((ev) => window.addEventListener(ev, () => audio.ensure(), { capture: true }));

function show(id) {
  const prev = currentScreen();
  $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  // a lista de salas abertas só chega enquanto a tela do multiplayer está aberta
  if (id === 'screen-multi' && prev !== id) watchRooms(true);
  else if (prev === 'screen-multi' && id !== prev) watchRooms(false);
  // na partida: nada de selecionar texto nem abrir menu ao segurar o dedo na tela (celular)
  document.body.classList.toggle('in-game', id === 'screen-game');
  if (id === 'screen-game') getSelection()?.removeAllRanges();
  setPlaying(id === 'screen-game');
  if (id === 'screen-home' && !matchMedia('(pointer: coarse)').matches) setTimeout(() => ($('.menu-item.focus') || $('.menu-item'))?.focus(), 30);
}
function currentScreen() {
  return $('.screen.active')?.id;
}

/** Classes do body que escondem/mostram partes da sala: treino/carreira (solo) e banda contra banda (bands). */
function setBodyMode() {
  document.body.classList.toggle('solo', app.mode === 'solo' || app.mode === 'career');
  document.body.classList.toggle('bands', app.mode === 'online' && app.room?.mode === 'bands');
}

let toastTimer;
function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ================================================================ tela cheia
// Fullscreen API (no Safari antigo e no iPad, com prefixo webkit). No iPhone o navegador não deixa uma página
// ocupar a tela toda: lá o jeito é adicionar o jogo à Tela de Início (o manifest faz ele abrir em tela cheia).
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const fsSupported = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const fsInstalled = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone === true;
const FS_HINT_IOS = 'No iPhone, toque em Compartilhar e depois em “Adicionar à Tela de Início”. Aberto por lá, o jogo ocupa a tela toda.';
let fsPausedAt = -1e9;

function enterFullscreen() {
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req || fsElement()) return Promise.resolve(!!fsElement());
  try {
    return Promise.resolve(req.call(el, { navigationUI: 'hide' })).then(() => true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}
function exitFullscreen() {
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  try {
    Promise.resolve(exit?.call(document)).catch(() => {});
  } catch {
    /* já tinha saído */
  }
}
function toggleFullscreen() {
  if (fsElement()) return exitFullscreen();
  if (!fsSupported) return toast(FS_HINT_IOS, 7000);
  enterFullscreen().then((ok) => ok || toast('O navegador não deixou abrir a tela cheia. Tente a tecla F11.'));
}
/** Opção "entrar em tela cheia ao começar uma partida". O navegador só deixa logo depois de um clique ou toque. */
function autoFullscreen() {
  if (settings.fullscreenAuto && fsSupported && !fsInstalled) enterFullscreen();
}
function renderFs() {
  const on = !!fsElement();
  document.body.classList.toggle('is-fullscreen', on);
  const label = on ? 'Sair da tela cheia' : 'Tela cheia';
  $$('[data-fs]').forEach((b) => {
    // aberto pela tela de início, o jogo já ocupa tudo; no iPhone só o botão do menu fica (ele explica o caminho)
    b.classList.toggle('hidden', fsInstalled || (!fsSupported && b.dataset.fs !== 'icon'));
    if (b.dataset.fs === 'icon') {
      b.setAttribute('aria-label', label);
      b.title = label;
    } else b.textContent = label;
  });
}
$$('[data-fs]').forEach((b) => b.addEventListener('click', toggleFullscreen));
for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) {
  document.addEventListener(ev, () => {
    renderFs();
    // O Esc tira da tela cheia e o navegador nem sempre repassa a tecla para a página. No Treino e na
    // Carreira, sair da tela cheia no meio da música pausa, como o Esc faria.
    const g = app.game;
    const solo = app.mode === 'solo' || app.mode === 'career';
    if (!fsElement() && solo && g && !g.paused && !g.finished && currentScreen() === 'screen-game' && $('#pause').classList.contains('hidden')) {
      togglePause();
      fsPausedAt = performance.now();
    }
  });
}
renderFs();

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

// ================================================================ menu principal
$('#main-menu').addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (b) go(b.dataset.go);
});
$('#main-menu').addEventListener('focusin', (e) => {
  $$('.menu-item').forEach((b) => b.classList.toggle('focus', b === e.target.closest('.menu-item')));
});

function go(where) {
  if (where === 'career') openCareer();
  else if (where === 'practice') openPractice();
  else if (where === 'multi') openMulti();
  else if (where === 'settings') openModal('#modal-settings');
}

function goHome() {
  stopPreview();
  app.mode = null;
  setBodyMode();
  show('screen-home');
}

$$('[data-back]').forEach((b) => (b.onclick = goHome));

// setas e Esc nos menus (Enter "clica" no botão em foco)
window.addEventListener('keydown', (e) => {
  if (listening || $('.modal:not(.hidden)')) return;
  const scr = currentScreen();
  if (e.target.matches?.('input, select, textarea')) return;
  if (scr === 'screen-home' && (e.code === 'ArrowDown' || e.code === 'ArrowUp')) {
    e.preventDefault();
    const items = [...$$('.menu-item')];
    const k = items.indexOf(document.activeElement);
    const next = k < 0 ? 0 : (k + (e.code === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
    items[next].focus();
  } else if (e.code === 'Escape' && scr === 'screen-career' && app.careerStep !== 'genre' && careerConfig()) {
    e.preventDefault();
    careerBack();
  } else if (e.code === 'Escape' && (scr === 'screen-career' || scr === 'screen-multi')) {
    e.preventDefault();
    goHome();
  }
});

// ================================================================ perfil (nome e cor)
const nameInput = $('#name');
nameInput.value = settings.name;
nameInput.addEventListener('input', () => {
  settings.name = nameInput.value.trim();
  saveSettings(settings);
  renderNames();
});

function renderNames() {
  const n = settings.name || 'Vilão';
  $$('#home-name, [data-name]').forEach((el) => {
    el.textContent = n;
    el.style.setProperty('--c', settings.color);
  });
}

function renderColors() {
  $('#colors').innerHTML = COLORS.map((c) => `<button data-color="${c}" class="${c === settings.color ? 'sel' : ''}" style="background:${c}" aria-label="Cor ${c}"></button>`).join('');
}
$('#colors').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-color]');
  if (!b) return;
  settings.color = b.dataset.color;
  saveSettings(settings);
  renderColors();
  renderNames();
});
renderColors();
renderNames();

$$('[data-profile]').forEach(
  (b) =>
    (b.onclick = () => {
      openModal('#modal-settings');
      setTimeout(() => nameInput.focus(), 50);
    }),
);

function ensureName() {
  if (!settings.name) {
    settings.name = `Vilão ${10 + Math.floor(Math.random() * 90)}`;
    nameInput.value = settings.name;
    renderNames();
  }
  saveSettings(settings);
}

// ================================================================ músicas enviadas
function loadLibrary() {
  refreshLibrary().catch(() => {});
}
onLibraryChange(() => {
  document.body.classList.toggle('is-admin', isAdmin());
  const scr = currentScreen();
  if (scr === 'screen-room' && (app.mode === 'solo' || app.room)) renderRoom();
  if (scr === 'screen-prep') renderPrep();
  if (scr === 'screen-career') renderCareer();
});
document.body.classList.toggle('is-admin', isAdmin());
checkAdmin();

/** Começa a baixar uma música enviada (se ainda não baixou). Erros aparecem no painel da música. */
function prefetch(sel) {
  if (!isUpload(sel?.id)) return;
  const st = uploadStatus(sel.id);
  if (st.state === 'idle') ensureLoaded(sel.id, audio.ensure()).catch(() => {});
}

// ================================================================ treino
function openPractice() {
  ensureName();
  app.mode = 'solo';
  app.room = null;
  setBodyMode();
  show('screen-room');
  renderRoom();
  loadLibrary();
}

// ================================================================ multiplayer
// A tela mostra a lista de todas as salas (abertas e fechadas); criar sala é um passo a passo num modal.
function openMulti() {
  ensureName();
  renderMulti();
  show('screen-multi');
}

function renderMulti() {
  renderRoomList();
}

function watchRooms(on) {
  if (on) app.roomList = null;
  if (net.connected) net.send('watchRooms', { on });
  if (on) renderRoomList();
}

const ROOM_STATE = { lobby: 'na sala', prep: 'preparando', playing: 'jogando' };
const modeLabel = (mode, teamSize) => (mode === 'bands' ? `Bandas ${teamSize}x${teamSize}` : 'Battle Royale');

/** Todas as salas: na aberta qualquer um entra; na fechada só com o código. */
function renderRoomList() {
  const list = $('#room-list');
  const rooms = app.roomList;
  $('#rooms-count').textContent = rooms?.length ? `(${rooms.length})` : '';
  if (!rooms) {
    list.innerHTML = `<li class="empty">${net.connected ? 'Buscando salas…' : 'Conectando ao servidor…'}</li>`;
    return;
  }
  if (!rooms.length) {
    list.innerHTML = '<li class="empty">Nenhuma sala agora. Clique em <b>+ Criar sala</b> e chame os amigos!</li>';
    return;
  }
  list.innerHTML = rooms
    .map((r) => {
      const full = r.players >= r.capacity;
      const sub = [modeLabel(r.mode, r.teamSize), r.host && `líder ${esc(r.host)}`, ROOM_STATE[r.state]].filter(Boolean).join(' · ');
      return `<li class="${full ? 'full' : ''} ${r.locked ? 'locked' : ''}">
        <span class="rl-lock" title="${r.locked ? 'Sala fechada: precisa do código' : 'Sala aberta'}">${r.locked ? '🔒' : '🔓'}</span>
        <span class="rl-name">${esc(r.name)}</span>
        <span class="rl-sub">${sub}</span>
        <span class="rl-count"><b>${r.players}</b>/${r.capacity}</span>
        <button class="btn small ${r.locked ? '' : 'primary'}" data-join="${esc(r.id)}" ${full ? 'disabled' : ''}>${full ? 'Cheia' : r.locked ? 'Entrar com código' : 'Entrar'}</button>
      </li>`;
    })
    .join('');
}
$('#room-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-join]');
  if (!b || b.disabled) return;
  const r = app.roomList?.find((x) => x.id === b.dataset.join);
  if (!r) return;
  if (!r.locked) return joinRoom({ id: r.id });
  // sala fechada: pede o código
  app.codeRoom = r;
  $('#code-room-name').innerHTML = `<b>${esc(r.name)}</b> · ${modeLabel(r.mode, r.teamSize)}`;
  $('#code-input').value = '';
  openModal('#modal-code');
  setTimeout(() => $('#code-input').focus(), 30);
});
function joinWithModalCode() {
  const code = $('#code-input').value.trim().toUpperCase();
  if (code.length !== 4) return toast('Digite o código de 4 letras da sala.');
  joinRoom({ code, expect: app.codeRoom?.id });
}
$('#btn-code-join').onclick = joinWithModalCode;
$('#code-input').addEventListener('keydown', (e) => e.key === 'Enter' && joinWithModalCode());
$('#code-input').addEventListener('input', (e) => (e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '')));

net.on('rooms', (m) => {
  app.roomList = m.rooms || [];
  if (currentScreen() === 'screen-multi') renderRoomList();
});

// ---------------------------------------------------------------- criar sala: passo a passo
const create = { step: 0, mode: 'ffa' };
const CREATE_STEPS = [
  { key: 'mode', title: 'Qual o modo?' },
  { key: 'format', title: 'Qual o formato?', only: () => create.mode === 'bands' },
  { key: 'vis', title: 'Aberta ou fechada?' },
  { key: 'name', title: 'Dê um nome para a sala' },
];
const createSteps = () => CREATE_STEPS.filter((s) => !s.only || s.only());

function openCreate() {
  ensureName();
  create.step = 0;
  create.mode = settings.roomMode === 'bands' ? 'bands' : 'ffa';
  renderCreate();
  openModal('#modal-create');
}
$('#btn-open-create').onclick = openCreate;

const choice = (attr, val, sel, icon, title, desc) =>
  `<button class="choice-card ${sel ? 'sel' : ''}" data-${attr}="${val}"><span class="choice-icon">${icon}</span><b>${title}</b><small>${desc}</small></button>`;

function renderCreate() {
  const steps = createSteps();
  const st = steps[create.step];
  $('#create-step').textContent = `Passo ${create.step + 1} de ${steps.length}`;
  $('#create-title').textContent = st.title;
  $('#create-dots').innerHTML = steps.map((s, i) => `<li class="${i === create.step ? 'on' : i < create.step ? 'done' : ''}"></li>`).join('');
  const body = $('#create-body');
  if (st.key === 'mode') {
    body.innerHTML = `<div class="choice-grid">
      ${choice('mode', 'ffa', create.mode === 'ffa', '⚔️', 'Battle Royale', 'Todo mundo contra todo mundo, de 2 a 8 vilões. O líder escolhe a música, o instrumento e a dificuldade de todos. Quem fizer mais pontos vence.')}
      ${choice('mode', 'bands', create.mode === 'bands', '🥁', 'Banda contra banda', 'Duas bandas na mesma música. Vocês votam na música (empate vai para a roleta), vocês escolhem os instrumentos (os mesmos para as duas bandas) e cada um pega o seu.')}
    </div>`;
  } else if (st.key === 'format') {
    const n = settings.bandSize;
    body.innerHTML = `<div class="choice-grid three">
      ${choice('size', 2, n === 2, '👥', '2x2', '4 pessoas')}
      ${choice('size', 3, n === 3, '👥', '3x3', '6 pessoas')}
      ${choice('size', 4, n === 4, '👥', '4x4', '8 pessoas, a banda toca todos os instrumentos')}
    </div>`;
  } else if (st.key === 'vis') {
    body.innerHTML = `<div class="choice-grid">
      ${choice('vis', 'public', settings.roomVis === 'public', '🔓', 'Aberta', 'Aparece na lista e qualquer um pode entrar.')}
      ${choice('vis', 'private', settings.roomVis === 'private', '🔒', 'Fechada', 'Também aparece na lista, mas só entra quem tiver o código.')}
    </div>`;
  } else {
    const summary = [modeLabel(create.mode, settings.bandSize), settings.roomVis === 'private' ? '🔒 Fechada' : '🔓 Aberta'].join(' · ');
    body.innerHTML = `<label class="field"><span>Nome da sala</span>
      <input id="room-name" maxlength="28" placeholder="Ex.: Sala de ${esc(settings.name)}" autocomplete="off" spellcheck="false" value="${esc(settings.roomName)}"></label>
      <p class="hint">${summary}. Sem nome, ela fica como “Sala de ${esc(settings.name)}”.</p>`;
    setTimeout(() => $('#room-name')?.focus(), 30);
  }
  $('#btn-create-back').classList.toggle('invisible', create.step === 0);
  $('#btn-create-next').textContent = create.step === steps.length - 1 ? 'Criar sala' : 'Próximo →';
}

$('#create-body').addEventListener('click', (e) => {
  const b = e.target.closest('.choice-card');
  if (!b) return;
  if (b.dataset.mode) {
    create.mode = b.dataset.mode;
    settings.roomMode = create.mode;
  } else if (b.dataset.size) settings.bandSize = +b.dataset.size;
  else if (b.dataset.vis) settings.roomVis = b.dataset.vis;
  saveSettings(settings);
  // escolher já avança para o próximo passo
  create.step++;
  renderCreate();
});
$('#create-body').addEventListener('input', (e) => {
  if (e.target.id !== 'room-name') return;
  settings.roomName = e.target.value.slice(0, 28);
  saveSettings(settings);
});
$('#create-body').addEventListener('keydown', (e) => e.key === 'Enter' && e.target.id === 'room-name' && $('#btn-create-next').click());
$('#btn-create-back').onclick = () => {
  create.step = Math.max(0, create.step - 1);
  renderCreate();
};
$('#btn-create-next').onclick = () => {
  if (create.step < createSteps().length - 1) {
    create.step++;
    return renderCreate();
  }
  closeModals();
  createRoom({
    mode: create.mode,
    teamSize: settings.bandSize,
    visibility: settings.roomVis,
    name: settings.roomName.trim(),
  });
};

async function goOnline() {
  ensureName();
  if (!net.connected) await net.connect();
  app.myId = net.id;
  net.send('hello', { name: settings.name, color: settings.color, difficulty: app.diff });
}

async function createRoom(opts) {
  try {
    await goOnline();
    net.send('create', opts);
  } catch {
    toast('Não consegui conectar ao servidor. Ele está rodando? (npm start)');
  }
}

/** Entra numa sala: { id } pela lista (sala aberta) ou { code } com o código (qualquer sala). */
async function joinRoom(target) {
  try {
    await goOnline();
    net.send('join', target);
  } catch {
    toast('Não consegui conectar ao servidor.');
  }
}

function joinCode() {
  const code = $('#join-code').value.trim().toUpperCase();
  if (code.length !== 4) return toast('Digite o código de 4 letras da sala.');
  joinRoom({ code });
}
$('#btn-join').onclick = joinCode;
$('#join-code').addEventListener('keydown', (e) => e.key === 'Enter' && joinCode());
$('#join-code').addEventListener('input', (e) => (e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '')));

const invited = new URLSearchParams(location.search).get('sala');
if (invited) {
  $('#join-code').value = invited.toUpperCase().slice(0, 4);
  renderMulti();
  show('screen-multi');
  setTimeout(() => toast(`Convite para a sala ${invited.toUpperCase()}: confira seu nome e clique em “Entrar”.`, 5000), 300);
} else show('screen-home');

// ================================================================ rede
net.on('room', (m) => {
  if (!$('#modal-code').classList.contains('hidden')) closeModals();
  app.room = m;
  app.mode = 'online';
  setBodyMode();
  setUrlRoom(m.code);
  const me = m.players.find((p) => p.id === app.myId);
  if (me && DIFFS[me.difficulty]) app.diff = me.difficulty;
  if (['screen-home', 'screen-multi', 'screen-career'].includes(currentScreen())) {
    show('screen-room');
    loadLibrary();
  }
  // banda contra banda: a preparação (votação da música e instrumentos) tem a sua própria tela
  const inPrep = m.state === 'prep' && !!m.prep?.roster.includes(app.myId);
  if (!inPrep) {
    app.prepLoad = null;
    app.rouletteKey = null;
  }
  if (inPrep && currentScreen() !== 'screen-game') {
    if (currentScreen() !== 'screen-prep') {
      stopPreview();
      show('screen-prep');
    }
    renderPrep();
    return;
  }
  if (currentScreen() === 'screen-prep') show('screen-room');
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
  setBodyMode();
  setUrlRoom(null);
  $('#pause').classList.add('hidden');
  renderMulti();
  show('screen-multi');
  toast('A conexão com o servidor caiu.');
});

// ================================================================ quem está online
// O jogo fica conectado ao servidor desde que abre (não só no multiplayer), para contar quem está online.
// Com a aba escondida por mais de 1 minuto (fora de uma sala), desconecta e deixa de contar.

function sendPresence() {
  net.send('presence', { device: DEVICE, playing: presence.playing });
}

function setPlaying(on) {
  if (presence.playing === on) return;
  presence.playing = on;
  sendPresence();
}

async function presenceConnect() {
  clearTimeout(presence.retry);
  presence.retry = null;
  if (document.hidden && app.mode !== 'online') return; // conecta quando a aba voltar
  try {
    await net.connect();
    presence.tries = 0;
    sendPresence();
    if (currentScreen() === 'screen-multi') watchRooms(true);
  } catch {
    presenceRetry();
  }
}

function presenceRetry(ms) {
  clearTimeout(presence.retry);
  presence.retry = setTimeout(presenceConnect, ms ?? Math.min(30000, 2000 * 2 ** presence.tries++));
}

function renderOnline(m = presence.last) {
  presence.last = m;
  const on = !!m && net.connected;
  $$('[data-online]').forEach((el) => {
    el.classList.toggle('hidden', !on);
    if (!on) return;
    el.innerHTML = `<i class="live-dot"></i><span>${m.online <= 1 ? 'Só você online agora' : `<b>${m.online}</b> online`}</span>`;
    el.title = 'Pessoas com o Band Hero aberto agora.';
  });
}

net.on('online', (m) => renderOnline(m));
net.on('close', () => {
  renderOnline(null);
  app.roomList = null;
  if (currentScreen() === 'screen-multi') renderRoomList();
  if (!presence.retry) presenceRetry(); // (ao sair de uma sala já tem uma reconexão marcada)
});
document.addEventListener('visibilitychange', () => {
  clearTimeout(presence.hidden);
  if (document.hidden) {
    presence.hidden = setTimeout(() => {
      if (document.hidden && app.mode !== 'online' && net.connected) net.close();
    }, 60000);
  } else if (!net.connected) {
    presence.tries = 0;
    presenceConnect();
  }
});
presenceConnect();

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
  } else if (m.kind === 'prepCancel') {
    toast(m.msg, 5000);
  } else if (m.kind === 'left') {
    if (app.game) app.game.addFeed(`${m.name} saiu da sala`, '#a596b8');
    else toast(`${m.name} saiu da sala.`);
  }
}

// ================================================================ sala (treino e online)
function isHost() {
  return app.mode !== 'online' || app.room?.hostId === app.myId;
}
function currentSel() {
  return app.mode === 'online' ? app.room.song : app.sel;
}
function myPlayer() {
  return app.mode === 'online' ? app.room?.players.find((p) => p.id === app.myId) : null;
}
const bandCount = (r, team) => r.players.filter((p) => p.team === team).length;

function playerItem(p, r, multi) {
  const online = app.mode === 'online';
  const bands = online && r.mode === 'bands';
  const tags = [];
  if (online && p.id === r.hostId) tags.push('<span class="badge host">👑 líder</span>');
  // Battle Royale: todo mundo toca o mesmo instrumento (aparece no quadro do instrumento); banda: só depois da preparação
  const showInst = online ? bands && p.inGame : multi;
  if (showInst && PART_LABEL[p.instrument]) tags.push(`<span class="badge inst">${PART_LABEL[p.instrument]}</span>`);
  tags.push(`<span class="badge diff-${p.difficulty}">${DIFFS[p.difficulty]?.label || ''}</span>`);
  // na banda contra banda o líder também dá pronto (a partida começa sozinha quando todos estão prontos)
  if (online && (bands || p.id !== r.hostId)) tags.push(`<span class="badge ${p.ready ? 'ready' : ''}">${p.ready ? 'pronto' : 'esperando'}</span>`);
  if (online && p.inGame) tags.push('<span class="badge">tocando</span>');
  const you = p.id === app.myId || p.id === 'me' ? ' <span class="me">(você)</span>' : '';
  return `<li><span class="dot" style="color:${p.color};background:${p.color}"></span><span class="pname">${esc(p.name)}${you}</span>${tags.join('')}</li>`;
}

function renderRoom() {
  const online = app.mode === 'online';
  const r = app.room;
  const bands = online && r.mode === 'bands';
  const host = isHost();
  setBodyMode();
  // treino sem música escolhida (ou a escolhida foi apagada): fica com a enviada mais recentemente
  if (!online && libraryIds().length && !libraryIds().includes(app.sel?.id)) app.sel = { id: libraryIds()[0], seed: 0 };
  const sel = currentSel();
  const me = myPlayer();

  // jogadores
  const selSong = getSong(sel); // null = nenhuma música escolhida
  const multi = !!selSong && partsOf(selSong).length > 1;
  if (bands) renderBands(r, me, multi);
  else {
    const list = online ? r.players : [{ id: 'me', name: settings.name, color: settings.color, difficulty: app.diff, instrument: selSong ? pickPart(selSong, settings.instrument || app.part) : app.part }];
    $('#players').innerHTML = list.map((p) => playerItem(p, r, multi)).join('');
  }
  $('#player-count').textContent = online ? `${r.players.length}/${r.capacity || 8}` : '';
  if (online) {
    const kind = modeLabel(r.mode, r.teamSize);
    $('#room-kind').textContent = r.visibility === 'private' ? `🔒 Sala fechada · ${kind}` : `${r.name || 'Sala aberta'} · ${kind}`;
    const room = bands ? `Cabem ${r.capacity} pessoas (${r.teamSize} por banda).` : 'Cabem até 8 vilões por sala.';
    const vis =
      r.visibility === 'private'
        ? 'Sala fechada: aparece na lista do multiplayer, mas só entra quem tiver o código.'
        : 'Sala aberta: aparece na lista do multiplayer e qualquer um pode entrar.';
    $('#share-hint').innerHTML = app.lanUrl
      ? `${vis} Mande o convite para os amigos. Na mesma rede eles também podem abrir <b>${esc(app.lanUrl)}</b> e digitar o código <b>${r.code}</b>. ${room}`
      : `${vis} Mande o código ou o convite para seus amigos. ${room}`;
    $('#room-code').textContent = r.code;
  }
  $('#song-host-hint').textContent = online ? (host ? '(você escolhe)' : '(o líder escolhe)') : '';

  renderSongs(sel, host);
  renderDiffs();

  prefetch(sel);
  const song = getSong(sel);
  const noSong = !song;
  const pending = !!song?.pending;
  renderParts(song, me);
  if (bands && (noSong || r.state === 'lobby')) {
    $('#song-info').innerHTML = '<b>Música por votação</b><br><span class="muted">Quando todo mundo der pronto, vocês votam na música e escolhem os instrumentos.</span>';
  } else if (noSong) {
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
  if (bands) {
    renderBandsLobby(r, me, readyBtn, startBtn);
  } else if (online) {
    readyBtn.classList.toggle('hidden', host);
    readyBtn.classList.toggle('ready-on', !!me?.ready);
    readyBtn.textContent = me?.ready ? '✓ Pronto! (clique para cancelar)' : 'Estou pronto!';
    readyBtn.disabled = r.state !== 'lobby' || ((pending || noSong) && !me?.ready);
    startBtn.classList.toggle('hidden', !host);
    startBtn.textContent = 'Começar!';
    const waiting = r.players.filter((p) => p.id !== r.hostId && !p.ready);
    const [a, b] = TEAMS.map((t) => bandCount(r, t));
    const bandsBad = bands && (!a || !b || a !== b);
    startBtn.disabled = r.state !== 'lobby' || waiting.length > 0 || pending || noSong || bandsBad;
    let hint;
    if (r.state !== 'lobby') hint = 'Tem uma partida rolando. Você entra na próxima.';
    else if (noSong) hint = !libraryIds().length ? 'Sem música no servidor ainda.' : host ? 'Escolha uma música para começar.' : 'Esperando o líder escolher a música…';
    else if (pending) hint = 'Esperando a música terminar de baixar…';
    else if (host && bands && (!a || !b)) hint = 'Cada banda precisa de pelo menos uma pessoa. Mande o código para os amigos.';
    else if (host && bands && a !== b) hint = `As bandas estão desiguais (${a} x ${b}). Alguém precisa trocar de banda.`;
    else if (host)
      hint =
        r.players.length === 1
          ? 'Você está sozinho na sala. Mande o código pros amigos ou comece assim mesmo.'
          : waiting.length
            ? `Esperando: ${waiting.map((p) => p.name).join(', ')}.`
            : bands
              ? `${a} x ${b}: as duas bandas estão prontas. Solta o som!`
              : 'Todo mundo pronto. Solta o som!';
    else if (me?.ready) hint = 'Esperando o líder começar…';
    else hint = bands ? 'Escolha um instrumento que ninguém da sua banda está tocando e clique em “Estou pronto!”.' : 'Confira a música, o instrumento e a dificuldade que o líder escolheu e clique em “Estou pronto!”.';
    $('#start-hint').textContent = hint;
  } else {
    startBtn.classList.remove('hidden');
    startBtn.disabled = pending || noSong;
    startBtn.textContent = 'Tocar!';
    $('#start-hint').textContent = `Teclas: ${settings.keys.slice(0, DIFFS[app.diff].lanes).map(keyLabel).join(' ')} · Poder Vilão: ${keyLabel(settings.powerKey)}`;
  }
}

/** Botões e dica da sala de banda contra banda: todo mundo (o líder também) dá pronto, e a preparação começa sozinha. */
function renderBandsLobby(r, me, readyBtn, startBtn) {
  startBtn.classList.add('hidden');
  readyBtn.classList.remove('hidden');
  readyBtn.classList.toggle('ready-on', !!me?.ready);
  readyBtn.textContent = me?.ready ? '✓ Pronto! (clique para cancelar)' : 'Estou pronto!';
  readyBtn.disabled = r.state !== 'lobby';
  const [a, b] = TEAMS.map((t) => bandCount(r, t));
  const waiting = r.players.filter((p) => !p.ready);
  let hint;
  if (r.state === 'prep') hint = 'A preparação da partida está rolando. Você entra na próxima.';
  else if (r.state !== 'lobby') hint = 'Tem uma partida rolando. Você entra na próxima.';
  else if (!libraryIds().length && libraryState() === 'ready') hint = 'Sem música no servidor ainda.';
  else if (!a || !b) hint = 'Cada banda precisa de pelo menos uma pessoa. Mande o código para os amigos.';
  else if (a !== b) hint = `As bandas estão desiguais (${a} x ${b}). Alguém precisa trocar de banda.`;
  else if (me?.ready) hint = waiting.length ? `Esperando: ${waiting.map((p) => p.name).join(', ')}.` : 'Todo mundo pronto! Indo para a votação…';
  else hint = 'Escolha sua banda e clique em “Estou pronto!”. Quando todos estiverem prontos, começa a votação da música.';
  $('#start-hint').textContent = hint;
}

/** As duas bandas da sala, com as vagas livres e o botão para trocar de banda. */
function renderBands(r, me, multi) {
  const lobby = r.state === 'lobby';
  $('#bands').innerHTML = TEAMS.map((team) => {
    const members = r.players.filter((p) => p.team === team);
    const mine = me?.team === team;
    const slots = Math.max(0, r.teamSize - members.length);
    const join = !mine && lobby && slots > 0 ? `<button class="btn small" data-team="${team}">Entrar nesta banda</button>` : '';
    return `<div class="band band-${team} ${mine ? 'mine' : ''}" style="--band:${BAND_COLORS[team]}">
      <div class="band-head"><span class="band-dot"></span><b>${esc(r.bandNames?.[team] || `Banda ${team}`)}</b>${mine ? '<span class="badge">sua banda</span>' : ''}<small>${members.length}/${r.teamSize}</small></div>
      <ul class="players">${members.map((p) => playerItem(p, r, multi)).join('')}${'<li class="slot">vaga livre</li>'.repeat(slots)}</ul>
      ${join}
    </div>`;
  }).join('');
  const host = isHost();
  $('#room-format').innerHTML = [2, 3, 4]
    .map((n) => `<button data-size="${n}" class="${n === r.teamSize ? 'sel' : ''}" ${host && lobby ? '' : 'disabled'}>${n}x${n}</button>`)
    .join('');
}

$('#bands').addEventListener('click', (e) => {
  const b = e.target.closest('[data-team]');
  if (b) net.send('setTeam', { team: b.dataset.team });
});
$('#room-format').addEventListener('click', (e) => {
  const b = e.target.closest('[data-size]');
  if (b && !b.disabled && isHost()) net.send('setFormat', { teamSize: +b.dataset.size });
});

const artistLine = (song) => (song.artist ? `<span class="muted">${esc(song.artist)}</span><br>` : '');

/** Que peça da bateria é cada cor (com menos cores, as peças parecidas dividem a mesma; ver chart.js). */
function drumLegend(lanes) {
  const names = { 5: ['bumbo', 'caixa', 'chimbal', 'tons', 'pratos'], 4: ['bumbo', 'caixa', 'chimbal e pratos', 'tons'], 3: ['bumbo', 'caixa e tons', 'chimbal e pratos'] }[lanes];
  const colors = ['verde', 'vermelho', 'amarelo', 'azul', 'laranja'];
  return names.map((n, i) => `${colors[i]} ${n}`).join(' · ');
}

/** Botões dos instrumentos de uma música. */
function partButtons(song, current, { locked = false } = {}) {
  const parts = partsOf(song);
  return parts
    .map((k) => `<button data-part="${k}" class="${k === current ? 'sel' : ''}" ${locked ? 'disabled' : ''}>${PART_LABEL[k]}<span class="stars">${stars(song.parts[k].stars || 0)}</span></button>`)
    .join('');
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
  const r = app.room;
  const online = app.mode === 'online';
  // banda contra banda: o instrumento é escolhido na preparação da partida
  if (online && r.mode === 'bands') {
    app.part = me?.instrument || 'guitar';
    $('#parts-box').classList.add('hidden');
    return;
  }
  const host = isHost();
  if (online) {
    // Battle Royale: o líder escolhe um instrumento para todo mundo
    app.part = r.instrument || pickPart(song, 'full');
    // o líder trocou de música: se ela tem o instrumento que ele prefere, já pede para usar esse (uma vez só)
    const req = `${songKey(r.song)}:${want}`;
    if (host && r.state === 'lobby' && app.part !== want && parts.includes(want) && app.partReq !== req) {
      app.partReq = req;
      net.send('setInstrument', { instrument: want });
    }
  } else app.part = pickPart(song, want);
  $('#parts-box').classList.toggle('hidden', parts.length < 2);
  if (parts.length < 2) return;
  $('#parts-title').innerHTML = online ? `Instrumento de todos <small>${host ? '(você escolhe)' : '(o líder escolhe)'}</small>` : 'Seu instrumento';
  const locked = online && (r.state !== 'lobby' || !host);
  $('#parts').style.gridTemplateColumns = `repeat(${parts.length}, 1fr)`;
  $('#parts').innerHTML = partButtons(song, app.part, { locked });
}

$('#parts').addEventListener('click', (e) => {
  const b = e.target.closest('[data-part]');
  if (!b) return;
  if (app.mode === 'online' && !isHost()) return toast('Só o líder da sala escolhe o instrumento.');
  if (b.disabled) return;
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
  return isAdmin() ? 'Nenhuma música enviada ainda. Envie a primeira no <a class="link" href="admin" target="_blank">painel do admin</a>.' : 'Nenhuma música enviada ainda. Peça para o admin enviar uma.';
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
  if (e.target.closest('a')) return;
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

function rerenderLists() {
  const scr = currentScreen();
  if (scr === 'screen-room' && (app.mode === 'solo' || app.room)) renderSongs(currentSel(), isHost());
  if (scr === 'screen-prep') renderPrep();
  if (scr === 'screen-career') renderCareer();
}

function togglePreview(sel) {
  const key = songKey(sel);
  clearTimeout(app.previewTimer);
  if (app.previewing === key) {
    stopPreview();
  } else if (getSong(sel).pending) {
    // música que ainda não baixou: baixa e toca a prévia em seguida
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
  rerenderLists();
}

function stopPreview() {
  clearTimeout(app.previewTimer);
  if (app.previewing) audio.stopSong(0.2);
  app.previewing = null;
  rerenderLists();
}

function renderDiffs() {
  const sub = { easy: '3 cores', medium: '4 cores', hard: '5 cores', expert: '5 + acordes' };
  // online: só o líder escolhe, e a dificuldade vale para todo mundo
  const online = app.mode === 'online';
  const host = isHost();
  if (online && DIFFS[app.room?.difficulty]) app.diff = app.room.difficulty;
  $('#diffs-title').innerHTML = online ? `Dificuldade de todos <small>${host ? '(você escolhe)' : '(o líder escolhe)'}</small>` : 'Sua dificuldade';
  const locked = online && (!host || app.room?.state !== 'lobby');
  $('#diffs').innerHTML = DIFF_ORDER.map((d) => `<button data-diff="${d}" class="${d === app.diff ? 'sel' : ''}" ${locked ? 'disabled' : ''}>${DIFFS[d].label}<small>${sub[d]}</small></button>`).join('');
}
$('#diffs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-diff]');
  if (!b) return;
  if (app.mode === 'online' && !isHost()) return toast('Só o líder da sala escolhe a dificuldade.');
  if (app.mode === 'online' && app.room?.state !== 'lobby') return;
  app.diff = b.dataset.diff;
  settings.difficulty = app.diff;
  saveSettings(settings);
  if (app.mode === 'online') net.send('setDifficulty', { difficulty: app.diff });
  renderRoom();
});


$('#btn-ready').onclick = () => {
  const me = myPlayer();
  if (!me?.ready) autoFullscreen();
  net.send('ready', { ready: !me?.ready });
};

$('#btn-start').onclick = () => {
  const song = getSong(currentSel());
  if (!song || song.pending) return;
  autoFullscreen();
  if (app.mode === 'online') net.send('start', { duration: song.duration });
  else startSolo();
};

function leaveOnline() {
  net.send('leave');
  net.close(); // descarta mensagens da sala que ainda estejam a caminho
  setUrlRoom(null);
  app.mode = null;
  app.room = null;
  setBodyMode();
  presence.tries = 0;
  presenceRetry(300); // volta a conectar só para contar quem está online
}

$('#btn-leave').onclick = () => {
  stopPreview();
  if (app.mode === 'online') {
    leaveOnline();
    renderMulti();
    show('screen-multi');
  } else goHome();
};
$('#btn-prep-leave').onclick = () => $('#btn-leave').onclick();

$('#btn-copy').onclick = async () => {
  const link = `${inviteBase()}${location.pathname}?sala=${app.room.code}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('Convite copiado! Mande para os amigos.');
  } catch {
    toast(link, 6000);
  }
};

// ================================================================ preparação da banda contra banda
// O servidor conduz as fases (vote → roulette → teamParts → claim → loading); aqui é só a tela de cada uma.
const PREP_TITLES = {
  vote: ['Passo 1', 'Vote na música'],
  roulette: ['Passo 1', 'Música escolhida'],
  teamParts: ['Passo 2', 'Instrumentos das bandas'],
  claim: ['Passo 3', 'Escolha seu instrumento'],
  loading: ['Quase lá', 'Preparando o palco'],
};

function prepPeople(r, team = null) {
  return r.prep.roster.map((id) => r.players.find((p) => p.id === id)).filter((p) => p && (!team || p.team === team));
}
const bandName = (r, team) => esc(r.bandNames?.[team] || `Banda ${team}`);
const dotOf = (p) => `<i class="vdot" style="color:${p.color};background:${p.color}" title="${esc(p.name)}"></i>`;
const songTitle = (id) => {
  const s = getSong({ id, seed: 0 });
  return s ? esc(s.title) : 'Música';
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function prepTimerTick() {
  const el = $('#prep-timer');
  const pr = app.room?.prep;
  if (currentScreen() !== 'screen-prep' || !pr) return;
  const left = Math.max(0, Math.ceil((pr.endsAt - net.serverNow()) / 1000));
  // na roleta o tempo não importa (ela para sozinha)
  el.textContent = pr.phase === 'roulette' ? '' : `${left}s`;
  el.classList.toggle('low', left <= 5);
}
setInterval(prepTimerTick, 250);

function renderPrep() {
  const r = app.room;
  const pr = r?.prep;
  if (!pr) return;
  const me = myPlayer();
  const [kicker, title] = PREP_TITLES[pr.phase] || ['', ''];
  $('#prep-kicker').textContent = `${kicker} · ${r.mode === 'bands' ? `Bandas ${r.teamSize}x${r.teamSize}` : ''}`;
  $('#prep-title').textContent = pr.phase === 'roulette' && pr.candidates.length > 1 ? 'Sorteio da música' : title;
  const needParts = TEAMS.some((t) => pr.teams[t].needVote);
  const steps = [['vote', 'Música'], ...(needParts || pr.phase === 'vote' || pr.phase === 'roulette' ? [['teamParts', 'Instrumentos das bandas']] : []), ['claim', 'Seu instrumento'], ['loading', 'Começar']];
  const order = ['vote', 'roulette', 'teamParts', 'claim', 'loading'];
  const at = order.indexOf(pr.phase);
  $('#prep-steps').innerHTML = steps
    .map(([k, label]) => {
      const i = order.indexOf(k);
      const on = k === pr.phase || (k === 'vote' && pr.phase === 'roulette');
      return `<li class="${on ? 'on' : i < at ? 'done' : ''}">${i < at && !on ? '✓ ' : ''}${label}</li>`;
    })
    .join('');
  prepTimerTick();

  // a música já foi escolhida: começa a baixar e avisa o servidor quando terminar
  if (pr.winner && app.prepLoad !== pr.winner) {
    const id = pr.winner;
    app.prepLoad = id;
    const done = () => app.prepLoad === id && net.send('prepLoaded');
    if (!getSong({ id, seed: 0 })?.pending) done();
    else ensureLoaded(id, audio.ensure()).then(done, (err) => toast(`Não deu para baixar a música: ${err.message}`));
  }

  const body = $('#prep-body');
  if (pr.phase === 'roulette') return renderRoulette(r, pr, body);
  app.rouletteKey = null;
  if (pr.phase === 'vote') body.innerHTML = prepVoteHtml(r, pr, me);
  else if (pr.phase === 'teamParts') body.innerHTML = prepTeamPartsHtml(r, pr, me);
  else if (pr.phase === 'claim') body.innerHTML = prepClaimHtml(r, pr, me);
  else if (pr.phase === 'loading') body.innerHTML = prepLoadingHtml(r, pr);
}

function prepVoteHtml(r, pr, me) {
  const people = prepPeople(r);
  const ids = (pr.songs || []).filter((id) => getSong({ id, seed: 0 }));
  const voted = people.filter((p) => pr.votes[p.id]).length;
  const items = ids
    .map((id) => {
      const s = getSong({ id, seed: 0 });
      const voters = people.filter((p) => pr.votes[p.id] === id);
      const parts = partsOf(s).filter((k) => k !== 'full').map((k) => PART_LABEL[k]).join(', ');
      const on = app.previewing === id;
      return `<li data-vote="${esc(id)}" class="${pr.votes[app.myId] === id ? 'sel' : ''}">
        <span class="st">${esc(s.title)}</span>
        <span class="vc">${voters.length}<small>${voters.length === 1 ? 'voto' : 'votos'}</small></span>
        <span class="sa">${esc(s.artist || 'Artista desconhecido')}${parts ? ` · ${parts}` : ''} · ${formatTime(s.duration)}</span>
        <span class="voters"><button class="btn small play ${on ? 'on' : ''}" data-preview="${esc(id)}" title="Ouvir prévia">${on ? '■ parar' : '▶ ouvir'}</button>${voters.map(dotOf).join('')}</span>
      </li>`;
    })
    .join('');
  return `<div class="panel">
    <p class="prep-lead">Clique na música que você quer tocar (dá para trocar o voto até o tempo acabar). <b>A mais votada vence. Se der empate, a roleta sorteia entre as empatadas.</b></p>
    <ul class="vote-list">${items || '<li class="empty">Carregando as músicas…</li>'}</ul>
    <p class="prep-note">${voted} de ${people.length} já votaram${me && !pr.votes[me.id] ? ' · falta o seu voto' : ''}.</p>
  </div>`;
}

$('#prep-body').addEventListener('click', (e) => {
  const pv = e.target.closest('[data-preview]');
  if (pv) return togglePreview({ id: pv.dataset.preview, seed: 0 });
  const v = e.target.closest('[data-vote]');
  if (v) return net.send('prepVote', { song: v.dataset.vote });
  const pick = e.target.closest('[data-pick]');
  if (pick && !pick.disabled) {
    const pr = app.room?.prep;
    const mine = [...(pr?.teams[myPlayer()?.team]?.picks[app.myId] || [])];
    const k = pick.dataset.pick;
    const next = mine.includes(k) ? mine.filter((x) => x !== k) : [...mine, k];
    return net.send('prepPick', { parts: next });
  }
  const done = e.target.closest('[data-done]');
  if (done && !done.disabled) return net.send('prepDone', { done: done.dataset.done === '1' });
  const claim = e.target.closest('[data-claim]');
  if (claim && !claim.disabled) net.send('prepClaim', { part: claim.dataset.claim });
});

/** Roleta: as músicas empatadas passam por baixo do ponteiro e param na sorteada pelo servidor. */
function renderRoulette(r, pr, body) {
  const key = `${r.code}:${pr.endsAt}:${pr.winner}`;
  if (app.rouletteKey === key) return;
  app.rouletteKey = key;
  const winner = getSong({ id: pr.winner, seed: 0 });
  const wTitle = winner ? esc(winner.title) : 'Música';
  const wArtist = winner?.artist ? esc(winner.artist) : '';
  const votes = plural(pr.maxVotes, 'voto', 'votos');
  if (pr.candidates.length < 2) {
    body.innerHTML = `<div class="panel"><div class="winner-card"><small>A mais votada, com ${votes}</small><b>${wTitle}</b><small>${wArtist}</small></div>
      <p class="prep-note" style="text-align:center">Agora, os instrumentos…</p></div>`;
    return;
  }
  const why =
    pr.maxVotes > 0
      ? `${pr.candidates.length} músicas empataram com ${votes} cada: ${pr.candidates.map(songTitle).join(', ')}.`
      : 'Ninguém votou, então todas as músicas entraram na roleta.';
  body.innerHTML = `<div class="panel">
    <p class="tie-banner">Empate! A roleta decide</p>
    <p class="prep-lead" style="text-align:center">${why} O sorteio é aleatório.</p>
    <div class="roulette"><div class="roulette-pointer"></div><div class="roulette-strip" id="roulette-strip"></div></div>
    <p class="roulette-result" id="roulette-result">Girando…</p>
  </div>`;
  // fita com as candidatas repetidas; para na última vez que a sorteada aparece antes do fim
  const colors = ['#ff2e88', '#22d3ee', '#a855f7', '#ffd21f', '#22d65e', '#ff8a1c', '#2b8cff', '#ff3348'];
  const cands = pr.candidates;
  const reps = Math.max(3, Math.ceil(44 / cands.length));
  const items = [];
  for (let k = 0; k < reps; k++) cands.forEach((id, i) => items.push({ id, c: colors[i % colors.length] }));
  let target = items.length - 1 - Math.min(4, cands.length);
  while (target > 0 && items[target].id !== pr.winner) target--;
  const strip = $('#roulette-strip');
  strip.innerHTML = items
    .map((it, i) => {
      const s = getSong({ id: it.id, seed: 0 });
      return `<div class="roulette-item" data-i="${i}" style="--c:${it.c}"><b>${s ? esc(s.title) : '?'}</b><small>${s?.artist ? esc(s.artist) : ''}</small></div>`;
    })
    .join('');
  const STEP = 190; // largura do item (180) + espaço (10)
  const box = strip.parentElement.clientWidth;
  const jitter = (Math.random() - 0.5) * 120; // não para sempre no meio exato do cartão
  const end = box / 2 - (target * STEP + 90 + jitter);
  const spin = Math.max(0, pr.endsAt - net.serverNow() - 2200); // sobra um tempinho para ver o resultado
  const reveal = () => {
    if (app.rouletteKey !== key) return;
    strip.querySelector(`[data-i="${target}"]`)?.classList.add('won');
    const res = $('#roulette-result');
    res.innerHTML = `🎉 Sorteada: <b>${wTitle}</b>${wArtist ? ` <span class="muted">— ${wArtist}</span>` : ''}`;
    res.classList.add('show');
  };
  if (spin < 400) {
    strip.style.transform = `translateX(${end}px)`;
    reveal();
    return;
  }
  strip.style.transform = `translateX(${box / 2 - 90}px)`;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      strip.style.transition = `transform ${spin}ms cubic-bezier(0.1, 0.7, 0.1, 1)`;
      strip.style.transform = `translateX(${end}px)`;
    }),
  );
  setTimeout(reveal, spin + 50);
}

function prepTeamPartsHtml(r, pr, me) {
  const t = pr.teams[me?.team];
  const rival = TEAMS.find((x) => x !== me?.team);
  if (!t?.needVote) return `<div class="panel"><p class="prep-lead">A sua banda já tem os instrumentos. Esperando a ${bandName(r, rival)} escolher os dela…</p></div>`;
  // os votos das duas bandas contam juntos: as duas tocam os mesmos instrumentos
  const everyone = prepPeople(r);
  const picksOf = (p) => pr.teams[p.team]?.picks[p.id] || [];
  const mine = t.picks[app.myId] || [];
  const full = mine.length >= t.slots;
  const cards = pr.parts
    .map((k) => {
      const who = everyone.filter((p) => picksOf(p).includes(k));
      const sel = mine.includes(k);
      return `<button class="part-card ${sel ? 'sel' : ''}" data-pick="${k}" ${!sel && full ? 'disabled' : ''}>${PART_LABEL[k]}
        <small>${plural(who.length, 'voto', 'votos')}</small><span class="who">${who.map(dotOf).join('')}</span></button>`;
    })
    .join('');
  const doneMe = !!pr.done[app.myId];
  const status = everyone.map((p) => `${dotOf(p)} ${esc(p.name)}${p.id === app.myId ? ' (você)' : ''}: ${pr.done[p.id] ? '✓ confirmou' : `${picksOf(p).length}/${t.slots}`}`).join(' · ');
  const song = getSong(r.song);
  return `<div class="panel" style="--band:${BAND_COLORS[me.team]}">
    <p class="prep-lead">${song ? `<b>${esc(song.title)}</b> tem ${pr.parts.length} instrumentos` : 'A música tem mais instrumentos'} e cada banda tem ${plural(t.slots, 'pessoa', 'pessoas')}.
      Marque os <b>${t.slots}</b> que você quer tocar. <b>As duas bandas tocam os mesmos instrumentos</b>: os mais marcados, somando os votos de todo mundo, ficam (empate: sorteio).</p>
    <div class="part-grid">${cards}</div>
    <div class="prep-actions">
      <button class="btn ${doneMe ? 'ready-on' : 'primary'}" data-done="${doneMe ? '0' : '1'}" ${!doneMe && mine.length !== t.slots ? 'disabled' : ''}>${doneMe ? '✓ Confirmado (clique para mudar)' : `Confirmar (${mine.length}/${t.slots})`}</button>
    </div>
    <p class="prep-note">${status}</p>
  </div>`;
}

function prepClaimHtml(r, pr, me) {
  const t = pr.teams[me?.team];
  if (!t) return '';
  const mates = prepPeople(r, me.team);
  const mineK = pr.claims[app.myId];
  const cards = t.set
    .map((k) => {
      const who = mates.filter((p) => pr.claims[p.id] === k);
      const other = who.find((p) => p.id !== app.myId);
      const sel = mineK === k;
      const off = !sel && t.exclusive && !!other;
      return `<button class="part-card ${sel ? 'sel' : ''}" data-claim="${k}" ${off ? 'disabled' : ''}>${PART_LABEL[k]}
        <small>${sel ? 'é seu!' : other ? `${esc(other.name)} pegou` : 'livre'}</small><span class="who">${who.map(dotOf).join('')}</span></button>`;
    })
    .join('');
  const setText = t.set.map((k) => PART_LABEL[k]).join(', ');
  const why = t.needVote ? `As duas bandas vão tocar: <b>${setText}</b>${t.tieBroken ? ' (com desempate por sorteio)' : ''}.` : `A banda toca <b>${setText}</b>.`;
  const rule = t.exclusive
    ? 'Pegue o seu: <b>quem clicar primeiro fica com ele</b> (dá para trocar por um que estiver livre).'
    : 'A música tem menos instrumentos do que gente na banda, então dá para repetir.';
  return `<div class="panel">
    <p class="prep-lead">${why} ${rule} Quem não escolher até o fim do tempo recebe um dos que sobraram.</p>
    <div class="part-grid">${cards}</div>
  </div>
  ${prepLineupHtml(r, pr, false)}`;
}

/** As duas bandas com o instrumento de cada um (e, na espera final, quem já baixou a música). */
function prepLineupHtml(r, pr, loading) {
  const me = myPlayer();
  return `<div class="prep-bands">${TEAMS.map((team) => {
    const people = prepPeople(r, team);
    const t = pr.teams[team];
    const head = `<div class="band-head"><span class="band-dot"></span><b>${bandName(r, team)}</b>${me?.team === team ? '<span class="badge">sua banda</span>' : ''}</div>`;
    const rows = people
      .map((p) => {
        const inst = pr.claims[p.id] ? `<span class="badge inst">${PART_LABEL[pr.claims[p.id]]}</span>` : '<span class="badge">escolhendo…</span>';
        const dl = loading ? `<span class="badge ${pr.loaded[p.id] ? 'ready' : ''}">${pr.loaded[p.id] ? '✓ pronto' : 'baixando…'}</span>` : '';
        return `<li>${dotOf(p)}<span class="pname">${esc(p.name)}${p.id === app.myId ? ' <span class="muted">(você)</span>' : ''}</span>${inst}${dl}</li>`;
      })
      .join('');
    const set = !loading && t.set.length ? `<p class="prep-note">Instrumentos: ${t.set.map((k) => PART_LABEL[k]).join(', ')}</p>` : '';
    return `<div class="band ${me?.team === team ? 'mine' : ''}" style="--band:${BAND_COLORS[team]}">${head}<ul>${rows}</ul>${set}</div>`;
  }).join('')}</div>`;
}

function prepLoadingHtml(r, pr) {
  const song = getSong(r.song);
  return `<div class="panel"><div class="winner-card"><small>Vai tocar</small><b>${song ? esc(song.title) : ''}</b><small>${song?.artist ? esc(song.artist) : ''}</small></div>
    <p class="prep-note" style="text-align:center">Esperando todo mundo terminar de baixar a música. A partida começa sozinha.</p></div>
    ${prepLineupHtml(r, pr, true)}`;
}

// ================================================================ modo carreira
// O jogador escolhe o gênero, depois o instrumento (ou a Geral) e só então vê as etapas daquela carreira.
const hasPart = (id, part) => !!libraryMeta(id)?.parts?.some((p) => p.key === part);
/** Música que conta na carreira com esse instrumento: ainda existe no servidor e tem a pista dele. */
const availableFor = (part) => (id) => hasPart(id, part);
const careerAt = () => ({ genre: app.careerGenre, part: app.careerPart, diff: app.careerDiff });
const PART_ICON = { full: '🎼', guitar: '🎸', bass: '🎸', keys: '🎹', drums: '🥁' };
const PART_DESC = {
  full: 'A banda toda: a pista passa de instrumento em instrumento ao longo da música.',
  guitar: 'Só as notas da guitarra.',
  bass: 'Só as notas do baixo.',
  keys: 'Só as notas do teclado.',
  drums: 'Só a bateria (cada cor é uma peça).',
};

/** Músicas de uma carreira de gênero (etapas e bis), sem repetir e só as que ainda existem. */
function groupSongs(group) {
  const ids = new Set();
  for (const t of group?.tiers || []) for (const id of [...t.songs, ...(t.encore ? [t.encore] : [])]) if (libraryMeta(id)) ids.add(id);
  return [...ids];
}

/** Gêneros que têm alguma música na carreira. */
function careerGenres(cfg) {
  // na ordem do admin, com as "Variadas" (músicas sem gênero) por último
  return (cfg?.genres || []).filter((g) => groupSongs(g).length).sort((a, b) => !a.genre - !b.genre);
}

/** Instrumentos que dá para escolher num gênero: os que têm pista em pelo menos uma música dele. */
function genreParts(group) {
  const ids = groupSongs(group);
  return PARTS.map((k) => ({ key: k, count: ids.filter((id) => hasPart(id, k)).length }));
}

function openCareer({ resume = false } = {}) {
  ensureName();
  stopPreview();
  app.mode = 'career';
  app.room = null;
  // vindo do menu, começa pela escolha do gênero; vindo de uma música, volta para as etapas
  if (!resume) app.careerStep = 'genre';
  careerFocus = true;
  setBodyMode();
  show('screen-career');
  renderCareer();
  fetchCareer()
    .catch(() => {})
    .finally(() => renderCareer());
  loadLibrary();
}

/** Esc / "Trocar": volta um passo (etapas → instrumento → gênero). */
function careerBack() {
  app.careerStep = app.careerStep === 'tiers' ? 'part' : 'genre';
  app.careerSel = null;
  careerFocus = true;
  stopPreview();
  renderCareer();
}

function careerViewNow() {
  return careerView(careerConfig(), careerAt(), availableFor(app.careerPart));
}

let careerFocus = false; // põe o foco no cartão escolhido depois do próximo desenho (teclado)

function renderCareer() {
  const cfg = careerConfig();
  const cst = careerState();
  const lst = libraryState();
  const tiersEl = $('#career-tiers');
  const detail = $('#career-detail');
  const pick = $('#career-pick');
  const layout = (step) => {
    pick.classList.toggle('hidden', step !== 'pick');
    $('#career-path').classList.toggle('hidden', step !== 'tiers');
    $('.career-diff-box').classList.toggle('hidden', step !== 'tiers');
    $('.career-side').classList.toggle('hidden', step !== 'tiers');
    $('.career-grid').classList.toggle('hidden', step === 'pick');
    $('.career-grid').classList.toggle('single', step !== 'tiers');
  };
  $('#career-name').textContent = cfg?.name || 'Carreira';
  if (!cfg || lst !== 'ready') {
    const err = cst === 'error' || lst === 'error';
    layout('msg');
    $('#career-total').innerHTML = '';
    tiersEl.innerHTML = `<div class="panel career-empty">${err ? 'Não consegui buscar a carreira no servidor. <button class="link" data-retry-career>tentar de novo</button>' : 'Carregando a carreira…'}</div>`;
    detail.innerHTML = '';
    $('#career-diffs').innerHTML = '';
    return;
  }
  const genres = careerGenres(cfg);
  if (!genres.length) {
    layout('msg');
    $('#career-total').innerHTML = '';
    tiersEl.innerHTML = `<div class="panel career-empty"><b>A carreira ainda não foi montada.</b><br>${
      isAdmin()
        ? 'Monte as etapas de cada gênero no <a class="link" href="admin#carreira" target="_blank">painel do admin</a>.'
        : 'Peça para o admin montar as etapas no painel do admin. Enquanto isso, dá para jogar no Treino.'
    }</div>`;
    detail.innerHTML = '';
    return;
  }

  // gênero e instrumento ainda valem? (o admin pode ter mudado a carreira)
  const group = genres.find((g) => g.genre === app.careerGenre) || null;
  const parts = group ? genreParts(group) : [];
  const partOk = !!parts.find((p) => p.key === app.careerPart && p.count);
  if (!group && app.careerStep !== 'genre') app.careerStep = 'genre';
  else if (!partOk && app.careerStep === 'tiers') app.careerStep = 'part';

  if (app.careerStep === 'genre') return renderGenrePick(cfg, genres, layout);
  if (app.careerStep === 'part') return renderPartPick(cfg, group, parts, layout);
  layout('tiers');
  renderCareerTiers(cfg, group);
}

/** Progresso de um gênero com um instrumento na dificuldade atual. */
function progressOf(cfg, genre, part) {
  return careerView(cfg, { genre, part, diff: app.careerDiff }, availableFor(part));
}

function focusPicked() {
  if (!careerFocus) return;
  careerFocus = false;
  requestAnimationFrame(() => ($('#career-pick .pick-card.last:not(:disabled)') || $('#career-pick .pick-card:not(:disabled)'))?.focus());
}

function renderGenrePick(cfg, genres, layout) {
  layout('pick');
  $('#career-total').innerHTML = '';
  $('#career-pick').innerHTML = `<h2>1. Escolha o gênero</h2>
    <p class="hint">Cada gênero é uma carreira com as suas etapas. Depois você escolhe o instrumento.</p>
    <div class="pick-grid">${genres
      .map((g) => {
        const n = groupSongs(g).length;
        const tiers = g.tiers.filter((t) => t.songs.length || t.encore).length;
        // melhor progresso entre os instrumentos, na dificuldade atual
        const best = PARTS.map((k) => ({ k, v: progressOf(cfg, g.genre, k) })).filter((x) => x.v.total).sort((a, b) => b.v.done - a.v.done)[0];
        const prog = best && best.v.done
          ? `<span class="pc-prog ${best.v.finished ? 'done' : ''}">${best.v.finished ? '🏆 completa' : `${best.v.done}/${best.v.total} etapas`} · ${PART_LABEL[best.k]}, ${DIFFS[app.careerDiff].label}</span>`
          : '';
        return `<button class="pick-card ${g.genre === app.careerGenre ? 'last' : ''}" data-genre="${esc(g.genre)}">
          <span class="pc-name">${esc(genreLabel(g.genre))}</span>
          <span class="pc-sub">${tiers} ${tiers === 1 ? 'etapa' : 'etapas'} · ${n} ${n === 1 ? 'música' : 'músicas'}</span>${prog}
        </button>`;
      })
      .join('')}</div>`;
  focusPicked();
}

function renderPartPick(cfg, group, parts, layout) {
  layout('pick');
  $('#career-total').innerHTML = '';
  $('#career-pick').innerHTML = `<h2>2. Escolha o instrumento · ${esc(genreLabel(group.genre))}</h2>
    <p class="hint">A carreira inteira é tocada com este instrumento, e o progresso fica separado por instrumento. <button class="link" data-career-back>← trocar o gênero</button></p>
    <div class="pick-grid">${parts
      .map(({ key, count }) => {
        const v = count ? progressOf(cfg, group.genre, key) : null;
        const prog = v?.done ? `<span class="pc-prog ${v.finished ? 'done' : ''}">${v.finished ? '🏆 completa' : `${v.done}/${v.total} etapas`} no ${DIFFS[app.careerDiff].label}</span>` : '';
        const sub = count ? `${PART_DESC[key]}<br>${count} ${count === 1 ? 'música' : 'músicas'}` : 'Nenhuma música deste gênero tem esse instrumento.';
        return `<button class="pick-card ${key === app.careerPart ? 'last' : ''}" data-cpart="${key}" ${count ? '' : 'disabled'}>
          <span class="pc-icon">${PART_ICON[key]}</span>
          <span class="pc-name">${PART_LABEL[key]}</span>
          <span class="pc-sub">${sub}</span>${prog}
        </button>`;
      })
      .join('')}</div>`;
  focusPicked();
}

$('#career-pick').addEventListener('click', (e) => {
  if (e.target.closest('[data-career-back]')) return careerBack();
  const g = e.target.closest('[data-genre]');
  if (g) {
    app.careerGenre = g.dataset.genre;
    settings.careerGenre = app.careerGenre;
    saveSettings(settings);
    app.careerStep = 'part';
    app.careerSel = null;
    careerFocus = true;
    return renderCareer();
  }
  const p = e.target.closest('[data-cpart]');
  if (p && !p.disabled) {
    app.careerPart = p.dataset.cpart;
    settings.careerPart = app.careerPart;
    saveSettings(settings);
    app.careerStep = 'tiers';
    app.careerSel = null;
    renderCareer();
    $('#screen-career').scrollTop = 0;
  }
});

$('#career-path').addEventListener('click', (e) => {
  const b = e.target.closest('[data-change]');
  if (!b) return;
  app.careerStep = b.dataset.change;
  app.careerSel = null;
  careerFocus = true;
  stopPreview();
  renderCareer();
});

function renderCareerTiers(cfg, group) {
  const tiersEl = $('#career-tiers');
  const detail = $('#career-detail');
  const view = careerViewNow();
  const avail = availableFor(app.careerPart);
  $('#career-path').innerHTML = `
    <div class="cp-item"><span>Gênero</span><b>${esc(genreLabel(group.genre))}</b><button class="link" data-change="genre">trocar</button></div>
    <div class="cp-item"><span>Instrumento</span><b>${PART_ICON[app.careerPart]} ${PART_LABEL[app.careerPart]}</b><button class="link" data-change="part">trocar</button></div>`;
  $('#career-total').innerHTML = view.total
    ? `<span class="big">${view.done}/${view.total}</span> etapas<br><span class="stars">★</span> ${view.stars}/${view.maxStars}`
    : '';
  $('#career-diffs').innerHTML = DIFF_ORDER.map((d) => {
    const v = careerView(cfg, { ...careerAt(), diff: d }, avail);
    return `<button data-cdiff="${d}" class="${d === app.careerDiff ? 'sel' : ''}">${DIFFS[d].label}<small>${v.total ? (v.finished ? '🏆 completa' : `${v.done}/${v.total} etapas`) : '—'}</small></button>`;
  }).join('');
  const need = minStarsOf(cfg);
  $('#career-rule').textContent =
    need > 1
      ? `Para uma música contar, termine sem ser vaiado e com pelo menos ${need} estrelas. O progresso é guardado neste navegador, separado por instrumento e dificuldade.`
      : 'Para uma música contar, termine sem ser vaiado. O progresso é guardado neste navegador, separado por instrumento e dificuldade.';

  if (!view.total) {
    // não deveria acontecer (o instrumento só aparece se alguma música tem a pista), mas por garantia
    tiersEl.innerHTML = `<div class="panel career-empty">Nenhuma música desta carreira tem ${PART_LABEL[app.careerPart]}. <button class="link" data-change-part>Escolher outro instrumento</button></div>`;
    detail.innerHTML = '';
    return;
  }

  // música escolhida: a que o jogador clicou, senão a próxima a tocar
  if (!app.careerSel || !findSong(view, app.careerSel.tierId, app.careerSel.songId)) {
    const t0 = view.tiers[0];
    app.careerSel = nextUp(view) || { tierId: t0.id, songId: (t0.songs[0] || t0.encore).id };
  }
  const sel = app.careerSel;
  const songRow = (t, s) => {
    const meta = libraryMeta(s.id) || {};
    const on = sel.tierId === t.id && sel.songId === s.id;
    return `<li class="tsong ${on ? 'sel' : ''} ${s.passed ? 'passed' : ''} ${s.encore ? 'encore' : ''}" data-tier="${t.id}" data-song="${s.id}" tabindex="0">
      <span class="ts-check">${s.encore ? 'BIS' : s.passed ? '✓' : '•'}</span>
      <span class="ts-title">${esc(meta.title || 'Música')}<small>${esc(meta.artist || 'Artista desconhecido')}</small></span>
      <span class="ts-stars">${stars(s.res?.stars || 0)}</span>
    </li>`;
  };
  tiersEl.innerHTML = view.tiers
    .map((t) => {
      const head = `<header class="tier-head">
        <span class="tier-num">${t.number}</span>
        <div class="tier-name"><b>${esc(t.name)}</b>${t.venue ? `<small>📍 ${esc(t.venue)}</small>` : ''}</div>
        ${!t.unlocked ? '<span class="tier-lock">🔒</span>' : t.complete ? '<span class="tier-done">✓ Concluída</span>' : `<span class="tier-prog">${t.passCount}/${t.required}</span>`}
      </header>`;
      if (!t.unlocked) {
        const n = t.songs.length;
        return `<section class="tier locked">${head}<p class="tier-msg">Termine a etapa ${t.number - 1} para liberar · ${n} ${n === 1 ? 'música' : 'músicas'}${t.encore ? ' + bis' : ''}</p></section>`;
      }
      const enc = !t.encore
        ? ''
        : t.encoreOpen
          ? songRow(t, t.encore)
          : `<li class="tsong encore locked"><span class="ts-check">🔒</span><span class="ts-title">Bis<small>Passe em ${t.required} ${t.required === 1 ? 'música' : 'músicas'} desta etapa para a plateia pedir bis</small></span></li>`;
      const reqLine = t.encore
        ? `Passe em ${t.required} de ${t.songs.length} para liberar o bis; passe no bis para abrir a próxima etapa.`
        : `Passe em ${t.required} de ${t.songs.length} para abrir a próxima etapa.`;
      return `<section class="tier ${t.complete ? 'complete' : ''}">${head}<ol class="tier-songs">${t.songs.map((s) => songRow(t, s)).join('')}${enc}</ol><p class="tier-msg">${t.songs.length ? reqLine : ''} <span class="stars">★</span> ${t.stars}/${t.maxStars}</p></section>`;
    })
    .join('');
  renderCareerDetail(view);
}

function renderCareerDetail(view) {
  const detail = $('#career-detail');
  const found = findSong(view, app.careerSel.tierId, app.careerSel.songId);
  if (!found) {
    detail.innerHTML = '';
    return;
  }
  const { tier, row } = found;
  const sel = { id: row.id, seed: 0 };
  prefetch(sel);
  const song = getSong(sel);
  const st = uploadStatus(row.id);
  const part = song.pending ? app.careerPart : pickPart(song, app.careerPart);
  const status = song.pending
    ? st.state === 'error'
      ? `<p class="up-error">⚠️ ${esc(st.error || 'Não consegui baixar a música.')} <button class="link" data-retry-song="${row.id}">tentar de novo</button></p>`
      : `<p class="hint">Baixando a música… ${Math.round(st.progress * 100)}%</p>`
    : '';
  const notes = song.pending ? '' : ` · ${buildChart(song, app.careerDiff, part).total} notas`;
  const partStars = song.parts?.[part]?.stars || libraryMeta(row.id)?.parts?.find((p) => p.key === part)?.stars || song.stars || 0;
  detail.innerHTML = `
    <span class="kicker">Etapa ${tier.number} · ${esc(tier.name)}${row.encore ? ' · BIS' : ''}</span>
    <h3 class="cd-title">${esc(song.title)}</h3>
    <p class="muted">${esc(song.artist || 'Artista desconhecido')}</p>
    <p class="cd-meta">${song.bpm ? `${song.bpm} BPM · ` : ''}${formatTime(song.duration || 0)}${notes} no ${DIFFS[app.careerDiff].label}<br>${PART_LABEL[part]}: <span class="stars">${stars(partStars)}</span></p>
    <div class="cd-best">${row.res ? `Sua melhor: <span class="stars">${stars(row.res.stars)}</span> · ${Number(row.res.score).toLocaleString('pt-BR')} pontos` : 'Você ainda não passou nesta música.'}</div>
    ${status}
    <button id="btn-career-play" class="btn primary big" ${song.pending || app.starting ? 'disabled' : ''}>${row.encore ? 'Tocar o bis!' : 'Tocar!'}</button>
    <p class="hint">Teclas: ${settings.keys.slice(0, DIFFS[app.careerDiff].lanes).map(keyLabel).join(' ')} · Poder Vilão: ${keyLabel(settings.powerKey)}</p>`;
}

$('#career-diffs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cdiff]');
  if (!b) return;
  app.careerDiff = b.dataset.cdiff;
  settings.careerDiff = app.careerDiff;
  saveSettings(settings);
  app.careerSel = null;
  renderCareer();
});

function pickCareerSong(li) {
  app.careerSel = { tierId: li.dataset.tier, songId: li.dataset.song };
  stopPreview();
  renderCareer();
  // na tela estreita o painel da música fica embaixo das etapas: rola até ele
  if (matchMedia('(max-width: 900px)').matches) $('.career-side').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('#career-tiers').addEventListener('click', (e) => {
  if (e.target.closest('[data-retry-career]')) return openCareer({ resume: true });
  if (e.target.closest('[data-change-part]')) return careerBack();
  const li = e.target.closest('li[data-song]');
  if (li) pickCareerSong(li);
});
$('#career-tiers').addEventListener('keydown', (e) => {
  const li = e.target.closest('li[data-song]');
  if (li && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    pickCareerSong(li);
    $('#btn-career-play')?.focus();
  }
});
$('#career-detail').addEventListener('click', (e) => {
  const retry = e.target.closest('[data-retry-song]');
  if (retry) return ensureLoaded(retry.dataset.retrySong, audio.ensure()).catch(() => {});
  if (e.target.closest('#btn-career-play')) startCareerSong(app.careerSel.tierId, app.careerSel.songId);
});

/** Toca uma música da carreira. at = { genre, part, diff } (padrão: o que está escolhido na tela). */
async function startCareerSong(tierId, songId, at = careerAt()) {
  const cfg = careerConfig();
  if (!cfg || app.starting) return;
  const found = findSong(careerView(cfg, at, availableFor(at.part)), tierId, songId);
  if (!found) return toast('Essa música ainda não está liberada.');
  app.starting = true;
  try {
    const song = await ensureLoaded(songId, audio.ensure());
    app.mode = 'career';
    setBodyMode();
    app.careerPlay = { tierId, songId, at: { ...at } };
    app.careerSel = { tierId, songId };
    const part = pickPart(song, at.part);
    const chart = buildChart(song, at.diff, part);
    const ctx = audio.ensure();
    launchGame({ song, chart, part, mode: 'solo', allowNoFail: false, opponents: [], battle: false, startCtx: ctx.currentTime + 3.2 });
  } catch (err) {
    toast(`Não deu para baixar a música: ${err.message}`);
  } finally {
    app.starting = false;
  }
}

// ================================================================ gráficos 3D
// Gráficos: Alto = pista e palco em 3D (Three.js, num arquivo à parte, carregado em segundo plano); Leve = desenho 2D.
// Se o aparelho não tiver WebGL 2 ou o arquivo não carregar, o jogo segue no Leve.
let stage3d = null;
let stage3dLoading = null;
let stage3dFailed = false;
function load3D() {
  if (settings.graphics === 'light' || stage3d || stage3dFailed) return Promise.resolve(stage3d);
  if (!stage3dLoading) {
    stage3dLoading = import('./stage3d.js')
      .then((m) => {
        stage3d = m.createStage3D($('#game3d'));
        if (stage3d) stage3d.warmup();
        else stage3dFailed = true;
        return stage3d;
      })
      .catch((err) => {
        console.warn('Band Hero: não deu para carregar o modo 3D', err);
        stage3dFailed = true;
        return null;
      })
      .finally(() => {
        stage3dLoading = null;
        if (!$('#modal-settings').classList.contains('hidden')) renderSettings();
      });
  }
  return stage3dLoading;
}
// carrega depois que o menu já apareceu
setTimeout(load3D, 800);

// ================================================================ partida
function launchGame({ song, chart, part, mode, opponents, battle, bands = null, allowNoFail = true, startCtx }) {
  stopPreview();
  autoFullscreen();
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
    allowNoFail,
    me: { id: app.myId, name: settings.name, color: settings.color },
    opponents,
    battle,
    bands,
    net,
    onFinish: (stats) => onGameFinish(stats, song),
    onEscape: () => togglePause(),
    stage3d: settings.graphics !== 'light' ? stage3d : null,
  });
  const ap = new URLSearchParams(location.search).get('autoplay');
  if (ap) g.autoplay = Math.min(1, parseFloat(ap) || 1);
  app.game = g;
  g.start(startCtx);
  // o 3D ainda estava carregando: entra assim que ficar pronto
  if (!g.stage3d && settings.graphics !== 'light' && !stage3dFailed) {
    load3D().then((s) => {
      if (s && app.game === g) g.useStage3D(s);
    });
  }
}

function startSolo() {
  const song = getSong(app.sel);
  if (!song || song.pending) return;
  app.mode = 'solo';
  setBodyMode();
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
  const bands = m.mode === 'bands' ? { myTeam: me.team, names: m.bandNames || {} } : null;
  const ctx = audio.ensure();
  const delay = (m.startAt - net.offset - Date.now()) / 1000;
  launchGame({ song, chart, part, mode: 'online', opponents, battle: false, bands, startCtx: ctx.currentTime + delay });
}

function onGameFinish(stats, song) {
  if (app.mode !== 'solo' && app.mode !== 'career') return; // online: espera o resultado de todos
  const mode = app.mode;
  setTimeout(() => {
    if (!app.game || app.mode !== mode) return;
    const part = app.game.part;
    app.game.destroy();
    app.game = null;
    if (mode === 'career') showCareerResults(stats, song, part);
    else showSoloResults(stats, song, part);
  }, stats.failed ? 400 : 1600);
}

function togglePause() {
  const g = app.game;
  if (!g || g.finished) return;
  const ov = $('#pause');
  if (!ov.classList.contains('hidden')) {
    // o mesmo Esc que tirou da tela cheia (e já pausou) não pode despausar logo em seguida
    if (performance.now() - fsPausedAt < 600) return;
    return resumeGame();
  }
  const solo = app.mode === 'solo' || app.mode === 'career';
  if (solo) g.pause();
  $('#pause-title').textContent = solo ? 'Pausado' : 'Sair da partida?';
  $('#btn-resume').textContent = solo ? 'Continuar' : 'Voltar ao jogo';
  ov.classList.remove('hidden');
}

function resumeGame() {
  $('#pause').classList.add('hidden');
  if (app.game?.paused) app.game.resume();
}

function restart() {
  if (app.mode === 'career' && app.careerPlay) {
    const cp = app.careerPlay;
    startCareerSong(cp.tierId, cp.songId, cp.at);
  } else startSolo();
}

$('#btn-resume').onclick = resumeGame;
$('#btn-restart').onclick = () => {
  $('#pause').classList.add('hidden');
  audio.resume();
  restart();
};
$('#btn-quit').onclick = () => {
  $('#pause').classList.add('hidden');
  app.game?.destroy();
  app.game = null;
  audio.resume();
  if (app.mode === 'online') {
    leaveOnline();
    renderMulti();
    show('screen-multi');
  } else if (app.mode === 'career') {
    openCareer({ resume: true });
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
// Celular: segurar o dedo numa nota longa não pode virar "selecionar texto", lupa ou menu do navegador.
// Quando isso acontecia, o navegador cancelava o toque e a nota longa caía no meio.
// (Os toques continuam chegando ao jogo: os eventos de ponteiro vêm antes destes.)
const blockTouch = (e) => {
  if (e.target.closest?.('#pause')) return; // os botões da pausa funcionam com o toque normal
  if (e.cancelable) e.preventDefault();
};
for (const ev of ['touchstart', 'touchmove', 'touchend']) $('#screen-game').addEventListener(ev, blockTouch, { passive: false });
for (const ev of ['selectstart', 'contextmenu', 'dragstart']) {
  document.addEventListener(ev, (e) => {
    if (document.body.classList.contains('in-game') && !e.target.closest?.('#pause')) e.preventDefault();
  });
}
document.addEventListener('visibilitychange', () => {
  const g = app.game;
  if (document.hidden && g && (app.mode === 'solo' || app.mode === 'career') && !g.paused && !g.finished) togglePause();
});

// ================================================================ resultados
/** inst: mostra o instrumento de cada um (quando a música tem mais de um para escolher). */
function rankingHtml(rows, { numbered = true, inst = false } = {}) {
  return `<ol class="ranking">${rows
    .map((r, k) => {
      const tags = [];
      if (r.me) tags.push('<span class="tag">você</span>');
      if (r.eliminated) tags.push('<span class="tag red">☠ eliminado</span>');
      if (r.failed) tags.push('<span class="tag red">vaiado</span>');
      if (r.incomplete) tags.push('<span class="tag">não terminou</span>');
      if (r.record) tags.push('<span class="tag gold">novo recorde</span>');
      return `<li style="animation-delay:${k * 0.08}s">
        <span class="pos">${numbered ? `${k + 1}º` : ''}</span>
        <span class="rname"><span class="dot" style="background:${esc(r.color)}"></span>${esc(r.name)} ${tags.join(' ')}</span>
        <span class="rstats">${inst && PART_LABEL[r.instrument] ? `${PART_LABEL[r.instrument]} · ` : ''}${DIFFS[r.difficulty]?.label || ''} · ${r.accuracy}% de acerto · combo máx. ${r.maxCombo} · ${r.hits}/${r.total} notas</span>
        <span class="rscore">${Number(r.score).toLocaleString('pt-BR')}<span class="stars">${stars(r.stars || 0)}</span></span>
      </li>`;
    })
    .join('')}</ol>`;
}

/** Arruma os botões da tela de resultado. */
function resultButtons({ again = null, encore = null, back }) {
  $('#btn-again').classList.toggle('hidden', !again);
  if (again) $('#btn-again').textContent = again;
  $('#btn-encore').classList.toggle('hidden', !encore);
  if (encore) $('#btn-encore').textContent = encore;
  $('#btn-back-room').textContent = back;
}

function showSoloResults(stats, song, part = app.part) {
  const key = recordKey(app.sel, part);
  const best = getBest(key, app.diff);
  const record = !stats.failed && stats.score > best;
  if (record) setBest(key, app.diff, stats.score);
  $('#results-title').textContent = stats.failed ? 'Vaiado!' : record ? 'Novo recorde!' : stats.stars >= 4 ? 'Mandou bem!' : 'Fim de show';
  $('#results-song').textContent = `${song.title}${song.artist ? ` — ${song.artist}` : ''} · Treino`;
  $('#career-news').classList.add('hidden');
  $('#results-body').innerHTML = rankingHtml([{ name: settings.name, color: settings.color, ...stats, instrument: part, record }], { inst: partsOf(song).length > 1 });
  resultButtons({ again: 'Jogar de novo', back: 'Escolher outra música' });
  show('screen-results');
}

function showCareerResults(stats, song, part) {
  const cp = app.careerPlay;
  const cfg = careerConfig();
  const ev = recordResult(cfg, cp.at, cp.tierId, cp.songId, stats, availableFor(cp.at.part));
  const need = minStarsOf(cfg);
  const news = [];
  let title;
  if (stats.failed) title = 'Vaiado!';
  else if (!ev.passed) title = 'Quase!';
  else if (ev.finished) title = 'Carreira completa!';
  else if (ev.tierDone) title = 'Etapa concluída!';
  else if (ev.encore) title = 'A plateia pede bis!';
  else title = stats.stars >= 4 ? 'Mandou bem!' : 'Passou!';
  if (stats.failed) news.push('A plateia te vaiou até zerar. A música não conta: tente de novo!');
  else if (!ev.passed) news.push(`Você fez ${stats.stars} ${stats.stars === 1 ? 'estrela' : 'estrelas'}, e esta carreira pede pelo menos ${need} para a música contar.`);
  const encoreMeta = ev.encore ? libraryMeta(ev.encore.songId) : null;
  if (ev.encore) news.push(`🔥 A plateia quer mais! Bis liberado: <b>${esc(encoreMeta?.title || 'bis')}</b>`);
  if (ev.tierDone && !ev.finished) news.push(`✅ Etapa <b>${esc(ev.tierDone)}</b> concluída`);
  if (ev.nextTier) news.push(`🎸 Nova etapa liberada: <b>${esc(ev.nextTier.name)}</b>${ev.nextTier.venue ? ` — 📍 ${esc(ev.nextTier.venue)}` : ''}`);
  if (ev.finished) {
    const harder = DIFF_ORDER[DIFF_ORDER.indexOf(cp.at.diff) + 1];
    news.push(`🏆 Você completou a carreira de ${esc(genreLabel(cp.at.genre))} na ${PART_LABEL[cp.at.part]}, no ${DIFFS[cp.at.diff].label}! ${harder ? `Que tal tentar no ${DIFFS[harder].label} ou com outro instrumento?` : 'Que tal com outro instrumento?'}`);
  }
  const cn = $('#career-news');
  cn.innerHTML = news.map((n) => `<li>${n}</li>`).join('');
  cn.classList.toggle('hidden', !news.length);
  $('#results-title').textContent = title;
  $('#results-song').textContent = `${song.title}${song.artist ? ` — ${song.artist}` : ''} · Carreira ${genreLabel(cp.at.genre)}, ${PART_LABEL[cp.at.part]}, ${DIFFS[cp.at.diff].label}`;
  $('#results-body').innerHTML = rankingHtml([{ name: settings.name, color: settings.color, ...stats, instrument: part, record: ev.passed && ev.best }], { numbered: false, inst: partsOf(song).length > 1 });
  app.encoreNext = ev.encore;
  app.careerSel = ev.encore ? { ...ev.encore } : { tierId: cp.tierId, songId: cp.songId };
  resultButtons({
    encore: ev.encore ? `Tocar o bis: ${encoreMeta?.title || ''}` : null,
    again: ev.passed ? 'Tocar de novo' : 'Tentar de novo',
    back: 'Voltar à carreira',
  });
  if (ev.passed && !ev.encore) app.careerSel = null; // volta já apontando para a próxima música
  show('screen-results');
}

function showOnlineResults(m) {
  const song = getSong(m.song);
  const finish = () => {
    app.game?.destroy();
    app.game = null;
    $('#pause').classList.add('hidden');
    const rows = m.ranking.map((r) => ({ ...r, me: r.id === app.myId }));
    const inst = partsOf(song).length > 1;
    const extra = '';
    $('#career-news').classList.add('hidden');
    if (m.mode === 'bands' && m.bands?.length) {
      const myTeam = rows.find((r) => r.me)?.team;
      const win = m.bands[0];
      $('#results-title').textContent = m.tie ? 'Empate!' : m.bands.length < 2 ? 'Resultado' : win.team === myTeam ? 'Sua banda venceu!' : `${win.name} venceu!`;
      $('#results-song').textContent = `${song.title}${song.artist ? ` — ${song.artist}` : ''} · Banda contra banda${extra}`;
      $('#results-body').innerHTML = `<div class="band-results">${m.bands
        .map((b, k) => {
          const winner = k === 0 && !m.tie && m.bands.length > 1;
          return `<div class="band-card ${winner ? 'winner' : ''}" style="--band:${BAND_COLORS[b.team]}">
            <div class="band-card-head">
              <span class="band-dot"></span><b>${esc(b.name)}</b>
              ${winner ? '<span class="tag gold">vencedora</span>' : ''}${b.out ? '<span class="tag red">eliminada</span>' : ''}${b.team === myTeam ? '<span class="tag">sua banda</span>' : ''}
              <span class="band-score">${Number(b.score).toLocaleString('pt-BR')}</span>
            </div>
            ${rankingHtml(rows.filter((r) => r.team === b.team), { inst })}
          </div>`;
        })
        .join('')}</div>`;
    } else {
      const winner = rows[0];
      $('#results-title').textContent = rows.length < 2 ? 'Resultado' : winner.id === app.myId ? 'Você venceu!' : `${winner.name} venceu!`;
      $('#results-song').textContent = `${song.title}${song.artist ? ` — ${song.artist}` : ''}${extra}`;
      $('#results-body').innerHTML = rankingHtml(rows, { inst });
    }
    resultButtons({ back: 'Voltar à sala' });
    show('screen-results');
  };
  if (app.game) setTimeout(finish, 800);
  else finish();
}

$('#btn-again').onclick = () => restart();
$('#btn-encore').onclick = () => {
  const e = app.encoreNext;
  if (!e) return;
  startCareerSong(e.tierId, e.songId, app.careerPlay?.at);
};
$('#btn-back-room').onclick = () => {
  if (app.mode === 'career') return openCareer({ resume: true });
  if (!app.mode) return goHome();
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
  const gfx = settings.graphics === 'light' ? 'light' : 'high';
  $$('#graphics button').forEach((b) => b.classList.toggle('sel', b.dataset.gfx === gfx));
  $('#fs-field').classList.toggle('hidden', fsInstalled);
  $('#fs-field .fs-row').classList.toggle('hidden', !fsSupported);
  $('#fs-auto').checked = !!settings.fullscreenAuto;
  $('#fs-hint').textContent = fsSupported ? 'Para sair, aperte Esc. No Treino e na Carreira a música pausa.' : FS_HINT_IOS;
  $('#gfx-hint').textContent =
    gfx === 'high' && stage3dFailed ? 'Este aparelho não conseguiu abrir o modo 3D, então o jogo usa o Leve.' : gfx === 'high' && stage3dLoading ? 'Carregando o modo 3D…' : '';
}

function openModal(id) {
  if (id === '#modal-settings') {
    nameInput.value = settings.name;
    renderColors();
    renderSettings();
  }
  $(id).classList.remove('hidden');
}
function closeModals() {
  listening = null;
  const wasSettings = !$('#modal-settings').classList.contains('hidden');
  $$('.modal').forEach((m) => m.classList.add('hidden'));
  if (wasSettings && app.mode === 'online' && net.connected) net.send('hello', { name: settings.name, color: settings.color, difficulty: app.diff });
  const scr = currentScreen();
  if (scr === 'screen-room') renderRoom();
  if (scr === 'screen-career') renderCareer();
  if (scr === 'screen-home') ($('.menu-item.focus') || $('.menu-item'))?.focus();
}
$('#btn-settings-2').onclick = () => openModal('#modal-settings');
$('#btn-help').onclick = () => openModal('#modal-help');
$$('.modal').forEach((m) =>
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
      if (e.code === 'Escape' && $('.modal:not(.hidden)')) {
        e.stopPropagation();
        closeModals();
      }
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
$$('[data-preset]').forEach((b) =>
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
$$('#graphics button').forEach((b) =>
  b.addEventListener('click', () => {
    settings.graphics = b.dataset.gfx;
    saveSettings(settings);
    if (settings.graphics === 'high') load3D();
    renderSettings();
  }),
);
$('#fs-auto').onchange = (e) => {
  settings.fullscreenAuto = e.target.checked;
  saveSettings(settings);
};
$('#nofail').onchange = (e) => {
  settings.noFail = e.target.checked;
  saveSettings(settings);
};
$('#btn-reset-settings').onclick = () => {
  Object.assign(settings, { keys: [...DEFAULTS.keys], powerKey: DEFAULTS.powerKey, offset: 0, speed: 1, volume: 0.8, noFail: false, graphics: DEFAULTS.graphics, fullscreenAuto: false });
  load3D();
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
