// Band Hero — painel do admin (/admin): envio e edição das músicas e montagem do Modo Carreira.
import { AudioEngine } from './audio.js';
import { PARTS, PART_LABEL } from './chart.js';
import { formatTime } from './music.js';
import {
  refreshLibrary, libraryState, libraryIds, libraryMeta, onLibraryChange, ensureLoaded,
  analyzeFiles, packSong, previewCounts, uploadSong, songFromData, tagsFromFileName, guessRoles, ROLES, ROLE_LABEL, MIN_PART_NOTES,
  isAdmin, checkAdmin, adminLogin, adminLogout, adminFetch, renameSong, deleteSong,
} from './library.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const stars = (n) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));
const audio = new AudioEngine();
const preview = { id: null, timer: null }; // música tocando a prévia na lista
let careerSaved = null; // carreira como está no servidor
let draft = null; // o que o admin está editando
let dirty = false;
let curGenre = null; // gênero cuja carreira o admin está montando ('' = músicas sem gênero)
['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, () => audio.ensure(), { capture: true }));

let toastTimer;
function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/** Dificuldade de uma música (estrelas da pista principal: Geral, senão a primeira). */
function songStars(meta) {
  const p = meta?.parts?.find((x) => x.key === 'full') || meta?.parts?.[0];
  return p?.stars || meta?.stars || 0;
}
const songTitle = (id) => libraryMeta(id)?.title || 'Música apagada';

// ================================================================ gêneros
const GENRE_SUGGESTIONS = ['Rock', 'Hard Rock', 'Metal', 'Punk', 'Pop', 'Pop Rock', 'Indie', 'MPB', 'Sertanejo', 'Samba', 'Pagode', 'Forró', 'Axé', 'Funk', 'Rap', 'Reggae', 'Blues', 'Jazz', 'Eletrônica', 'Gospel'];
const genreOf = (id) => libraryMeta(id)?.genre || '';
const genreName = (g) => g || 'Sem gênero';
const lower = (g) => (g || '').toLocaleLowerCase('pt-BR');

/** Gêneros que existem: os das músicas e os que já têm carreira ('' por último, só se for usado). */
function allGenres() {
  const out = new Map();
  for (const id of libraryIds()) out.set(lower(genreOf(id)), genreOf(id));
  for (const g of draft?.genres || []) if (!out.has(lower(g.genre))) out.set(lower(g.genre), g.genre);
  return [...out.values()].sort((a, b) => (!a) - (!b) || a.localeCompare(b, 'pt-BR'));
}

/** Sugestões do campo de gênero: os que já existem e os mais comuns. */
function renderGenreList() {
  const used = allGenres().filter(Boolean);
  const seen = new Set(used.map(lower));
  const all = [...used, ...GENRE_SUGGESTIONS.filter((g) => !seen.has(lower(g)))];
  const html = all.map((g) => `<option value="${esc(g)}"></option>`).join('');
  if ($('#genre-list').innerHTML !== html) $('#genre-list').innerHTML = html;
}

/** Carreira no formato 1 (uma lista de etapas só) vira um gênero sem nome. */
function normalizeCareer(c) {
  const out = { ...c, genres: Array.isArray(c?.genres) ? c.genres : Array.isArray(c?.tiers) ? [{ genre: '', tiers: c.tiers }] : [] };
  delete out.tiers;
  return out;
}

/** A carreira do gênero escolhido (create: cria se ainda não existe). */
function curGroup(create = false) {
  if (!draft) return null;
  let g = draft.genres.find((x) => x.genre === curGenre);
  if (!g && create) {
    g = { genre: curGenre, tiers: [] };
    draft.genres.push(g);
  }
  return g || null;
}
const curTiers = () => curGroup()?.tiers || [];

// ================================================================ login e abas
function renderAuth() {
  const admin = isAdmin();
  $('#login').classList.toggle('hidden', admin);
  $('#panel').classList.toggle('hidden', !admin);
  $('#btn-logout').classList.toggle('hidden', !admin);
  if (!admin) setTimeout(() => $('#admin-pass').focus(), 30);
}

async function doLogin() {
  const btn = $('#btn-login');
  btn.disabled = true;
  try {
    await adminLogin($('#admin-pass').value);
    $('#admin-error').classList.add('hidden');
    toast('Pronto: você é o admin neste navegador.');
    start();
  } catch (err) {
    $('#admin-error').textContent = err.message;
    $('#admin-error').classList.remove('hidden');
  }
  btn.disabled = false;
}
$('#btn-login').onclick = doLogin;
$('#admin-pass').addEventListener('keydown', (e) => e.key === 'Enter' && doLogin());
$('#btn-logout').onclick = () => {
  adminLogout();
  renderAuth();
  toast('Você saiu do admin.');
};

function showTab(name) {
  if (!['musicas', 'carreira'].includes(name)) name = 'musicas';
  $$('.tab').forEach((b) => b.classList.toggle('sel', b.dataset.tab === name));
  $$('.tab-body').forEach((d) => d.classList.toggle('hidden', d.id !== `tab-${name}`));
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
}
$$('.tab').forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));

let started = false;
function start() {
  renderAuth();
  if (!isAdmin() || started) return;
  started = true;
  refreshLibrary().catch(() => toast('Não consegui buscar as músicas no servidor.'));
  loadCareer();
}

onLibraryChange(() => {
  renderAuth();
  renderSongs();
  renderCareerEditor();
});

showTab(location.hash.slice(1));
renderAuth();
checkAdmin().then(start);
start();

// ================================================================ músicas
let songsSig = '';
function renderSongs() {
  const list = $('#admin-songs');
  const ids = libraryIds();
  $('#tab-count').textContent = ids.length ? `(${ids.length})` : '';
  if (libraryState() !== 'ready') {
    list.innerHTML = `<li class="hint">${libraryState() === 'error' ? 'Não consegui buscar as músicas.' : 'Carregando…'}</li>`;
    songsSig = '';
    return;
  }
  // só redesenha se algo mudou e ninguém está digitando (senão apaga o que o admin escreveu)
  renderGenreList();
  const sig = ids.map((id) => `${id}:${libraryMeta(id)?.title}:${libraryMeta(id)?.artist}:${genreOf(id)}:${careerUse(id)}:${preview.id === id}`).join('|') + `|${!!careerSaved}`;
  if (sig === songsSig) return;
  if (list.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  songsSig = sig;
  list.innerHTML = ids.length
    ? ids
        .map((id) => {
          const m = libraryMeta(id) || {};
          const parts = (m.parts || []).map((p) => `${PART_LABEL[p.key]} <span class="stars">${stars(p.stars || 0)}</span>`).join(' · ');
          const use = careerUse(id);
          return `<li data-song="${id}">
            <button class="play ${preview.id === id ? 'on' : ''}" data-act="play" title="Ouvir prévia">${preview.id === id ? '■' : '▶'}</button>
            <input data-f="title" value="${esc(m.title || '')}" maxlength="60" aria-label="Título">
            <input data-f="artist" value="${esc(m.artist || '')}" maxlength="60" placeholder="Artista" aria-label="Artista">
            <input data-f="genre" value="${esc(m.genre || '')}" maxlength="30" placeholder="Gênero" aria-label="Gênero" list="genre-list">
            <button class="btn small" data-act="save">Salvar</button>
            <button class="btn small danger" data-act="del">Apagar</button>
            <span class="meta">${parts || '—'}<br>${m.genre ? `<span class="genre-tag">${esc(m.genre)}</span>` : '<span class="genre-tag none">sem gênero</span>'} · ${Math.round(m.bpm || 0)} BPM · ${formatTime(m.duration || 0)}${use ? ` · <span class="in-career">🏆 ${esc(use)}</span>` : ''}</span>
          </li>`;
        })
        .join('')
    : '<li class="hint">Nenhuma música enviada ainda. Clique em “+ Enviar música”.</li>';
}

$('#admin-songs').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  const li = e.target.closest('[data-song]');
  if (!b || !li) return;
  const id = li.dataset.song;
  try {
    if (b.dataset.act === 'play') return togglePreview(id);
    if (b.dataset.act === 'save') {
      const before = genreOf(id);
      await renameSong(id, li.querySelector('[data-f="title"]').value, li.querySelector('[data-f="artist"]').value, li.querySelector('[data-f="genre"]').value);
      songsSig = '';
      const after = genreOf(id);
      toast(before !== after && careerUse(id) ? `Salvo. A música continua nas etapas de ${genreName(before)}; tire de lá se quiser.` : 'Salvo.', 4000);
      renderCareerEditor();
    } else if (!b.dataset.confirm) {
      // apagar pede um segundo clique
      b.dataset.confirm = '1';
      b.textContent = careerUse(id) ? 'Apagar (sai da carreira)?' : 'Apagar mesmo?';
      setTimeout(() => {
        if (!b.isConnected) return;
        delete b.dataset.confirm;
        b.textContent = 'Apagar';
      }, 3500);
    } else {
      if (preview.id === id) stopPreview();
      await deleteSong(id);
      // o servidor tira a música da carreira; aqui também, sem perder o que não foi salvo
      for (const c of [draft, careerSaved]) if (c) removeSongFrom(c, id);
      renderCareerEditor();
      toast('Música apagada.');
    }
  } catch (err) {
    toast(err.message);
    renderAuth();
  }
});
$('#admin-songs').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !e.target.matches('input')) return;
  e.target.closest('li')?.querySelector('[data-act="save"]')?.click();
});

// prévia de 12 s (baixa as faixas na primeira vez)
function togglePreview(id) {
  if (preview.id === id) return stopPreview();
  stopPreview();
  preview.id = id;
  songsSig = '';
  renderSongs();
  ensureLoaded(id, audio.ensure())
    .then((song) => {
      if (preview.id !== id) return;
      audio.preview(song, 12);
      preview.timer = setTimeout(stopPreview, 12500);
    })
    .catch((err) => {
      if (preview.id === id) stopPreview();
      toast(err.message);
    });
}
function stopPreview() {
  clearTimeout(preview.timer);
  if (preview.id) audio.stopSong(0.2);
  preview.id = null;
  songsSig = '';
  renderSongs();
}

// ================================================================ enviar música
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
  if (!isAdmin()) return renderAuth();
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

function openModal() {
  $('#modal-upload').classList.remove('hidden');
}
function closeModal() {
  cancelUpload();
  $('#modal-upload').classList.add('hidden');
}
$('#modal-upload').addEventListener('click', (e) => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) closeModal();
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !$('#modal-upload').classList.contains('hidden')) closeModal();
});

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
  $('#up-genre-in').value = '';
  renderGenreList();
  $('#up-error').classList.add('hidden');
  $('#up-result').classList.add('hidden');
  $('#btn-up-save').disabled = true;
  $('#up-stems').classList.toggle('hidden', single);
  $('#up-progress').classList.toggle('hidden', !single);
  if (!single) renderStemList();
  openModal();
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
  const begin = ctx.currentTime + 0.1;
  audio.playSong(song, begin - from, { from, until: from + seconds });
  const gain = ctx.createGain();
  gain.gain.value = 0.9;
  gain.connect(audio.master);
  song.beats.forEach((b, k) => {
    if (b >= from && b < from + seconds) audio.click(begin + (b - from), k % 4 === 0 ? 1 : 0.55, gain);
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
  const genre = $('#up-genre-in').value.trim();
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
    if (genre) data.genre = genre;
    const meta = await uploadSong(up.session, data, (p) => upProgress(p, `Enviando para o servidor… ${Math.round(p * 100)}%`));
    if (token !== up.token) return;
    up.busy = false;
    closeModal();
    songsSig = '';
    toast(meta.replaced ? `“${meta.title}” já estava no servidor: atualizei as notas e o nome.` : `“${meta.title}” entrou na lista de músicas!`);
  } catch (err) {
    up.busy = false;
    btn.disabled = false;
    upError(err.message);
  }
};

// ================================================================ modo carreira

async function loadCareer() {
  try {
    const r = await fetch('/api/career', { cache: 'no-store' });
    const { career } = await r.json();
    careerSaved = normalizeCareer(career);
    if (!dirty) draft = structuredClone(careerSaved);
    renderCareerEditor();
  } catch {
    toast('Não consegui buscar a carreira no servidor.');
  }
}

function setDirty(v = true) {
  dirty = v;
  $('#career-dirty').classList.toggle('hidden', !dirty);
  $('#tab-dirty').classList.toggle('hidden', !dirty);
  $('#btn-career-save').disabled = !dirty;
}
window.addEventListener('beforeunload', (e) => {
  if (!dirty) return;
  e.preventDefault();
  e.returnValue = '';
});

/** Em que etapa(s) a música está (no que o admin está editando). */
function careerUse(id) {
  const c = draft || careerSaved;
  if (!c) return '';
  const out = [];
  for (const g of c.genres || []) {
    g.tiers.forEach((t, i) => {
      if (t.songs.includes(id)) out.push(`${genreName(g.genre)}, etapa ${i + 1}`);
      if (t.encore === id) out.push(`${genreName(g.genre)}, bis da etapa ${i + 1}`);
    });
  }
  return out.join(' · ');
}

function removeSongFrom(c, id) {
  for (const t of (c.genres || []).flatMap((g) => g.tiers)) {
    t.songs = t.songs.filter((s) => s !== id);
    if (t.encore === id) t.encore = null;
    t.required = Math.min(t.required || 0, t.songs.length) || (t.songs.length ? 1 : 0);
  }
}

const newId = () => 't' + Math.random().toString(16).slice(2, 10);

/** Escolha do gênero que o admin está montando. */
function renderGenreBar() {
  const genres = allGenres();
  if (curGenre === null || !genres.includes(curGenre)) {
    // começa pelo primeiro gênero que tem música; sem nenhum, as músicas sem gênero
    curGenre = genres.find((g) => libraryIds().some((id) => genreOf(id) === g)) ?? genres[0] ?? '';
  }
  const list = genres.includes(curGenre) ? genres : [...genres, curGenre];
  const sel = $('#career-genre');
  const html = list
    .map((g) => {
      const n = libraryIds().filter((id) => genreOf(id) === g).length;
      const t = draft.genres.find((x) => x.genre === g)?.tiers.length || 0;
      return `<option value="${esc(g)}" ${g === curGenre ? 'selected' : ''}>${esc(genreName(g))} · ${n} ${n === 1 ? 'música' : 'músicas'} · ${t ? `${t} ${t === 1 ? 'etapa' : 'etapas'}` : 'sem carreira'}</option>`;
    })
    .join('');
  if (sel.innerHTML !== html) sel.innerHTML = html;
  sel.value = curGenre;
  const n = libraryIds().filter((id) => genreOf(id) === curGenre).length;
  $('#genre-info').innerHTML = !n
    ? `Nenhuma música com o gênero <b>${esc(genreName(curGenre))}</b>. Defina o gênero das músicas na aba Músicas.`
    : curGenre
      ? `Só as músicas de <b>${esc(curGenre)}</b> entram nas etapas deste gênero. Os jogadores veem o gênero assim que ele tiver uma etapa com música.`
      : 'Músicas que ainda não têm gênero. Para organizar melhor, defina o gênero delas na aba Músicas.';
}

$('#career-genre').addEventListener('change', (e) => {
  curGenre = e.target.value;
  forceRender();
});

function renderCareerEditor() {
  if (!draft) return;
  const nameIn = $('#career-name-in');
  if (document.activeElement !== nameIn) nameIn.value = draft.name || '';
  $('#career-min').value = String(draft.minStars || 0);
  renderGenreBar();
  const box = $('#tiers-edit');
  const focused = box.contains(document.activeElement) && document.activeElement.matches('input');
  if (focused) return; // não apaga o que o admin está digitando
  const ids = libraryIds().filter((id) => genreOf(id) === curGenre); // só as músicas deste gênero
  const tiers = curTiers();
  const where = new Map(); // música → etapas em que aparece
  tiers.forEach((t, i) => [...t.songs, ...(t.encore ? [t.encore] : [])].forEach((id) => where.set(id, [...(where.get(id) || []), i + 1])));
  const option = (id, k) => {
    const m = libraryMeta(id) || {};
    const other = (where.get(id) || []).filter((n) => n !== k + 1);
    return `<option value="${id}">${esc(m.title || id)}${m.artist ? ` — ${esc(m.artist)}` : ''} · ${stars(songStars(m))}${other.length ? ` (já na etapa ${other.join(', ')})` : ''}</option>`;
  };
  box.innerHTML = tiers.length
    ? tiers
        .map((t, k) => {
          const inTier = new Set([...t.songs, ...(t.encore ? [t.encore] : [])]);
          const free = ids.filter((id) => !inTier.has(id));
          const n = t.songs.length;
          const req = Math.min(Math.max(1, t.required || n), n);
          const encoreFree = ids.filter((id) => !t.songs.includes(id));
          return `<div class="tier-edit panel" data-t="${k}">
            <div class="te-head">
              <span class="tier-num">${k + 1}</span>
              <input data-f="name" value="${esc(t.name)}" maxlength="40" placeholder="Nome da etapa" aria-label="Nome da etapa">
              <input data-f="venue" value="${esc(t.venue || '')}" maxlength="40" placeholder="Local do show (ex.: Bar da Esquina)" aria-label="Local">
              <div class="te-tools">
                <button class="btn small" data-act="up" title="Subir a etapa" ${k === 0 ? 'disabled' : ''}>↑</button>
                <button class="btn small" data-act="down" title="Descer a etapa" ${k === tiers.length - 1 ? 'disabled' : ''}>↓</button>
                <button class="btn small danger" data-act="del">Apagar etapa</button>
              </div>
            </div>
            <ol class="te-songs">
              ${t.songs
                .map((id, i) => {
                  const m = libraryMeta(id) || {};
                  return `<li data-s="${i}">
                    <span class="te-n">${i + 1}</span>
                    <span class="te-title">${esc(m.title || 'Música apagada')}<small>${esc(m.artist || 'Artista desconhecido')} · <span class="stars">${stars(songStars(m))}</span> · ${formatTime(m.duration || 0)}${m.title && genreOf(id) !== curGenre ? ` · <span class="te-warn">⚠ o gênero dela agora é ${esc(genreName(genreOf(id)))}</span>` : ''}</small></span>
                    <button class="btn small" data-act="s-up" title="Subir" ${i === 0 ? 'disabled' : ''}>↑</button>
                    <button class="btn small" data-act="s-down" title="Descer" ${i === n - 1 ? 'disabled' : ''}>↓</button>
                    <button class="btn small" data-act="s-del" title="Tirar da etapa">×</button>
                  </li>`;
                })
                .join('')}
              ${n ? '' : '<li class="te-empty">Nenhuma música nesta etapa ainda.</li>'}
            </ol>
            <div class="te-foot">
              <select data-act="add-song" ${free.length ? '' : 'disabled'}><option value="">${free.length ? `+ Adicionar música de ${esc(genreName(curGenre))}…` : ids.length ? 'Todas as músicas deste gênero já estão nesta etapa' : 'Nenhuma música deste gênero'}</option>${free.map((id) => option(id, k)).join('')}</select>
              <label class="te-field">🔥 Bis
                <select data-f="encore"><option value="">Sem bis</option>${encoreFree.map((id) => option(id, k).replace(`value="${id}"`, `value="${id}" ${id === t.encore ? 'selected' : ''}`)).join('')}</select>
              </label>
              <label class="te-field">Passar em
                <select data-f="required" ${n ? '' : 'disabled'}>${n ? Array.from({ length: n }, (_, i) => `<option value="${i + 1}" ${i + 1 === req ? 'selected' : ''}>${i + 1}</option>`).join('') : '<option>0</option>'}</select>
                de ${n} para liberar ${t.encore ? 'o bis' : 'a próxima etapa'}
              </label>
            </div>
          </div>`;
        })
        .join('')
    : `<div class="panel te-none">A carreira de <b>${esc(genreName(curGenre))}</b> ainda não tem etapas. Clique em <b>Montar automaticamente</b> para o jogo dividir as músicas deste gênero em etapas, da mais fácil para a mais difícil, ou em <b>+ Nova etapa</b> para montar do seu jeito.</div>`;

  const used = new Set(where.keys());
  const unused = ids.filter((id) => !used.has(id));
  $('#unused-count').textContent = `(${unused.length})`;
  $('#unused').innerHTML = unused.length
    ? unused.map((id) => `<li>${esc(songTitle(id))} <span class="stars">${stars(songStars(libraryMeta(id)))}</span></li>`).join('')
    : `<li class="hint">${ids.length ? 'Todas as músicas deste gênero estão na carreira.' : 'Nenhuma música deste gênero.'}</li>`;
  songsSig = '';
  renderSongs();
}

$('#career-name-in').addEventListener('input', (e) => {
  if (!draft) return;
  draft.name = e.target.value;
  setDirty();
});
$('#career-min').addEventListener('change', (e) => {
  if (!draft) return;
  draft.minStars = +e.target.value;
  setDirty();
});

const tierOf = (el) => {
  const box = el.closest('[data-t]');
  return box ? curTiers()[+box.dataset.t] : null;
};

$('#tiers-edit').addEventListener('input', (e) => {
  const f = e.target.dataset.f;
  const t = tierOf(e.target);
  if (!t || (f !== 'name' && f !== 'venue')) return;
  t[f] = e.target.value;
  setDirty();
});

/** Redesenha o editor mesmo que um campo de texto dele esteja em foco (depois de mexer na estrutura). */
function forceRender() {
  if ($('#tiers-edit').contains(document.activeElement)) document.activeElement.blur();
  renderCareerEditor();
}

$('#tiers-edit').addEventListener('change', (e) => {
  const t = tierOf(e.target);
  if (!t) return;
  const el = e.target;
  if (el.dataset.act === 'add-song' && el.value) {
    t.songs.push(el.value);
    if (t.required === t.songs.length - 1 || !t.required) t.required = t.songs.length; // "todas" continua sendo todas
  } else if (el.dataset.f === 'encore') t.encore = el.value || null;
  else if (el.dataset.f === 'required') t.required = +el.value;
  else return;
  setDirty();
  forceRender();
});

$('#tiers-edit').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'SELECT') return;
  const k = +b.closest('[data-t]').dataset.t;
  const tiers = curTiers();
  const t = tiers[k];
  const act = b.dataset.act;
  const swap = (arr, i, j) => ([arr[i], arr[j]] = [arr[j], arr[i]]);
  if (act === 'up' && k > 0) swap(tiers, k, k - 1);
  else if (act === 'down' && k < tiers.length - 1) swap(tiers, k, k + 1);
  else if (act === 'del') {
    if (!b.dataset.confirm && (t.songs.length || t.encore)) {
      b.dataset.confirm = '1';
      b.textContent = 'Apagar mesmo?';
      setTimeout(() => {
        if (!b.isConnected) return;
        delete b.dataset.confirm;
        b.textContent = 'Apagar etapa';
      }, 3500);
      return;
    }
    tiers.splice(k, 1);
  } else if (act.startsWith('s-')) {
    const i = +b.closest('[data-s]').dataset.s;
    if (act === 's-up' && i > 0) swap(t.songs, i, i - 1);
    else if (act === 's-down' && i < t.songs.length - 1) swap(t.songs, i, i + 1);
    else if (act === 's-del') {
      t.songs.splice(i, 1);
      t.required = Math.min(t.required || 0, t.songs.length) || (t.songs.length ? 1 : 0);
    } else return;
  } else return;
  setDirty();
  forceRender();
});

// nomes e locais para as etapas novas, do começo da carreira ao topo
const STAGES = [
  ['Começando na garagem', 'Garagem do vizinho'],
  ['Primeiro show', 'Bar da Esquina'],
  ['Pé na estrada', 'Festival universitário'],
  ['Casa cheia', 'Casa de Shows Inferno'],
  ['Turnê nacional', 'Ginásio lotado'],
  ['Cabeça do festival', 'Palco principal'],
  ['Lenda do rock', 'Estádio'],
  ['O vilão supremo', 'Arena do Apocalipse'],
];
const stageName = (k) => STAGES[k] || [`Etapa ${k + 1}`, ''];

$('#btn-add-tier').onclick = () => {
  if (!draft) return;
  const tiers = curGroup(true).tiers;
  const [name, venue] = stageName(tiers.length);
  tiers.push({ id: newId(), name, venue, songs: [], encore: null, required: 0 });
  setDirty();
  forceRender();
  $$('#tiers-edit .tier-edit').item(tiers.length - 1)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
};

/**
 * Montar automaticamente (só o gênero escolhido): ordena as músicas dele da mais fácil para a mais difícil
 * e divide em etapas de até 5 (4 músicas + a mais difícil delas como bis). Para liberar o bis, basta passar em 3 das 4.
 */
function autoTiers() {
  const ids = libraryIds()
    .filter((id) => genreOf(id) === curGenre)
    .map((id) => ({ id, s: songStars(libraryMeta(id)), d: libraryMeta(id)?.duration || 0 }))
    .sort((a, b) => a.s - b.s || a.d - b.d)
    .map((x) => x.id);
  const groups = [];
  let rest = ids.slice();
  while (rest.length) {
    // não deixa sobrar uma etapa final com 1 ou 2 músicas: junta na anterior
    const take = rest.length <= 7 && rest.length > 5 ? Math.ceil(rest.length / 2) : Math.min(5, rest.length);
    groups.push(rest.slice(0, take));
    rest = rest.slice(take);
  }
  return groups.map((g, k) => {
    const [name, venue] = stageName(k);
    const encore = g.length >= 3 ? g[g.length - 1] : null;
    const songs = encore ? g.slice(0, -1) : g;
    return { id: newId(), name, venue, songs, encore, required: songs.length >= 4 ? songs.length - 1 : songs.length };
  });
}

$('#btn-career-auto').onclick = (e) => {
  const b = e.currentTarget;
  if (!draft) return;
  if (!libraryIds().some((id) => genreOf(id) === curGenre)) return toast(`Nenhuma música com o gênero ${genreName(curGenre)}. Defina o gênero das músicas na aba Músicas.`, 4000);
  if (curTiers().length && !b.dataset.confirm) {
    b.dataset.confirm = '1';
    b.textContent = `Substituir as etapas de ${genreName(curGenre)}?`;
    setTimeout(() => {
      delete b.dataset.confirm;
      b.textContent = 'Montar automaticamente';
    }, 3500);
    return;
  }
  delete b.dataset.confirm;
  b.textContent = 'Montar automaticamente';
  const tiers = autoTiers();
  curGroup(true).tiers = tiers;
  setDirty();
  forceRender();
  toast(`Montei ${tiers.length} ${tiers.length === 1 ? 'etapa' : 'etapas'} de ${genreName(curGenre)}. Confira e clique em “Salvar carreira”.`, 4000);
};

$('#btn-career-save').onclick = async () => {
  if (!draft) return;
  for (const g of draft.genres) {
    const empty = g.tiers.findIndex((t) => !t.songs.length && !t.encore);
    if (empty < 0) continue;
    curGenre = g.genre;
    forceRender();
    return toast(`${genreName(g.genre)}: a etapa ${empty + 1} está sem músicas. Adicione alguma ou apague a etapa.`, 4000);
  }
  const btn = $('#btn-career-save');
  btn.disabled = true;
  try {
    // gêneros sem nenhuma etapa não precisam ir para o servidor
    const body = { ...draft, v: 2, genres: draft.genres.filter((g) => g.tiers.length) };
    const r = await adminFetch('/api/career', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const reply = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(reply.error || 'Não consegui salvar a carreira.');
    careerSaved = normalizeCareer(reply.career);
    draft = structuredClone(careerSaved);
    setDirty(false);
    renderCareerEditor();
    toast('Carreira salva! Os jogadores já veem as etapas novas.');
  } catch (err) {
    btn.disabled = false;
    toast(err.message, 4000);
    renderAuth();
  }
};
