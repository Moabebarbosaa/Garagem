// Band Hero — Modo Carreira, no estilo do Guitar Hero 3.
//
// O admin monta a carreira no painel (/admin): etapas em ordem, cada uma com um nome, um local, algumas
// músicas e, se quiser, um bis. Passar nas músicas exigidas libera o bis; passar no bis (ou nas músicas
// exigidas, se a etapa não tiver bis) abre a próxima etapa. A configuração vem do servidor; o progresso
// de cada jogador fica no navegador dele, separado por dificuldade.

const PROGRESS_KEY = 'guitar-villain-career'; // nome antigo do jogo: mantido para não perder o progresso salvo

let config = null;
let state = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'

/** Busca a carreira montada pelo admin. */
export async function fetchCareer() {
  if (state !== 'ready') state = 'loading';
  try {
    const r = await fetch('/api/career', { cache: 'no-store' });
    if (!r.ok) throw new Error(`Servidor respondeu ${r.status}`);
    config = (await r.json()).career;
    state = 'ready';
  } catch (err) {
    if (state !== 'ready') state = 'error';
    throw err;
  }
  return config;
}

export const careerConfig = () => config;
export const careerState = () => state;

// ---------------------------------------------------------------- progresso
// { [dificuldade]: { [id da etapa]: { [id da música]: { stars, score } } } }
function loadProgress() {
  try {
    const p = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}');
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
}

function saveProgress(p) {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
  } catch {
    /* armazenamento indisponível: segue sem salvar */
  }
}

/** Apaga o progresso de uma dificuldade. */
export function resetProgress(diff) {
  const p = loadProgress();
  delete p[diff];
  saveProgress(p);
}

/** Estrelas mínimas para uma música contar (0 no admin = basta não ser vaiado, ou seja, 1 estrela). */
export const minStarsOf = (cfg) => Math.max(1, cfg?.minStars || 0);

/**
 * Situação da carreira numa dificuldade. available(id) diz se a música ainda existe no servidor
 * (as que foram apagadas somem da etapa).
 */
export function careerView(cfg, diff, available = () => true) {
  const prog = loadProgress()[diff] || {};
  const need = minStarsOf(cfg);
  const row = (res, id, encore = false) => ({ id, res: res[id] || null, passed: (res[id]?.stars || 0) >= need, encore });
  const tiers = [];
  let open = true;
  for (const [index, t] of (cfg?.tiers || []).entries()) {
    const res = prog[t.id] || {};
    const songs = t.songs.filter(available).map((id) => row(res, id));
    const encore = t.encore && available(t.encore) ? row(res, t.encore, true) : null;
    if (!songs.length && !encore) continue; // etapa vazia (as músicas foram apagadas): pula
    const required = Math.min(Math.max(1, t.required || songs.length), songs.length);
    const passCount = songs.filter((s) => s.passed).length;
    const encoreOpen = open && passCount >= required;
    const complete = passCount >= required && (!encore || encore.passed);
    const stars = [...songs, ...(encore ? [encore] : [])].reduce((a, s) => a + (s.res?.stars || 0), 0);
    tiers.push({
      id: t.id, index, number: tiers.length + 1, name: t.name, venue: t.venue,
      songs, encore, required, passCount, unlocked: open, encoreOpen, complete,
      stars, maxStars: 5 * (songs.length + (encore ? 1 : 0)),
    });
    open = open && complete;
  }
  const done = tiers.filter((t) => t.complete).length;
  return {
    tiers,
    done,
    total: tiers.length,
    finished: tiers.length > 0 && done === tiers.length,
    stars: tiers.reduce((a, t) => a + t.stars, 0),
    maxStars: tiers.reduce((a, t) => a + t.maxStars, 0),
  };
}

/** Uma música da carreira: a etapa e a linha dela (ou null se não está liberada). */
export function findSong(view, tierId, songId) {
  const tier = view.tiers.find((t) => t.id === tierId);
  if (!tier || !tier.unlocked) return null;
  const row = tier.songs.find((s) => s.id === songId) || (tier.encore?.id === songId ? tier.encore : null);
  if (!row || (row.encore && !tier.encoreOpen)) return null;
  return { tier, row };
}

/**
 * Guarda o resultado de uma música (fica a melhor marca) e conta o que mudou na carreira:
 * { passed, best, encore: { tierId, songId } | null, tierDone, nextTier, finished }.
 */
export function recordResult(cfg, diff, tierId, songId, stats, available) {
  const before = careerView(cfg, diff, available);
  const need = minStarsOf(cfg);
  const passed = !stats.failed && stats.stars >= need;
  const p = loadProgress();
  const old = p[diff]?.[tierId]?.[songId];
  let best = false;
  if (passed) {
    p[diff] ||= {};
    p[diff][tierId] ||= {};
    const stars = Math.max(old?.stars || 0, stats.stars);
    const score = Math.max(old?.score || 0, stats.score);
    best = !old || stats.score > (old.score || 0);
    p[diff][tierId][songId] = { stars, score };
    saveProgress(p);
  }
  const after = careerView(cfg, diff, available);
  const tb = before.tiers.find((t) => t.id === tierId);
  const ta = after.tiers.find((t) => t.id === tierId);
  const out = { passed, best, encore: null, tierDone: null, nextTier: null, finished: false };
  if (!ta || !tb) return out;
  if (ta.encore && ta.encoreOpen && !tb.encoreOpen) out.encore = { tierId, songId: ta.encore.id };
  if (ta.complete && !tb.complete) out.tierDone = ta.name;
  const k = after.tiers.indexOf(ta);
  const next = after.tiers[k + 1];
  if (next && next.unlocked && !before.tiers[k + 1]?.unlocked) out.nextTier = next;
  out.finished = after.finished && !before.finished;
  return out;
}

/**
 * A próxima música a tocar: na primeira etapa ainda não concluída, o bis (se a plateia já pediu)
 * ou a primeira música que falta; com tudo liberado concluído, a primeira que ainda não passou. null se não sobrou nada.
 */
export function nextUp(view) {
  const open = view.tiers.filter((t) => t.unlocked);
  const pick = (t) => {
    if (t.encore && t.encoreOpen && !t.encore.passed) return { tierId: t.id, songId: t.encore.id };
    const s = t.songs.find((x) => !x.passed);
    return s ? { tierId: t.id, songId: s.id } : null;
  };
  const current = open.find((t) => !t.complete);
  if (current) return pick(current);
  for (const t of open) {
    const p = pick(t);
    if (p) return p;
  }
  return null;
}
