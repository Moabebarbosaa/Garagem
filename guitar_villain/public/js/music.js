// Guitar Villain — as músicas do jogo. Só existem as enviadas pelo admin (library.js):
// o jogo não vem com músicas próprias.
import { isUpload, uploadedSong } from './library.js';

export const STYLE_LABEL = { mp3: 'MP3' };

/** A música escolhida ({ id, seed }) no formato do jogo, ou null se nenhuma foi escolhida. */
export function getSong(sel) {
  return isUpload(sel?.id) ? uploadedSong(sel.id) : null;
}

export function formatTime(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
