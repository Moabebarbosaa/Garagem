// Band Hero — configurações salvas no navegador.
// as chaves guardam o nome antigo do jogo (Guitar Villain) para ninguém perder configurações e recordes
const KEY = 'guitar-villain-settings';

export const KEY_PRESETS = {
  asdfg: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG'],
  dfjkl: ['KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL'],
  f1f5: ['F1', 'F2', 'F3', 'F4', 'F5'],
  nums: ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'],
};

export const DEFAULTS = {
  keys: KEY_PRESETS.asdfg,
  powerKey: 'Space',
  offset: 0,
  speed: 1,
  volume: 0.8,
  noFail: false,
  name: '',
  color: '#ff2e88',
  difficulty: 'medium',
  instrument: 'full',
  graphics: 'high', // 'high' = pista e palco em 3D (Three.js); 'light' = desenho 2D, para aparelhos fracos
  fullscreenAuto: false, // entra em tela cheia sozinho ao começar uma partida
};

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    const s = { ...DEFAULTS, ...saved };
    if (!Array.isArray(s.keys) || s.keys.length !== 5) s.keys = [...DEFAULTS.keys];
    return s;
  } catch {
    return { ...DEFAULTS, keys: [...DEFAULTS.keys] };
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* armazenamento indisponível: segue sem salvar */
  }
}

export function keyLabel(code) {
  if (!code) return '?';
  const map = { Space: 'Espaço', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Semicolon: ';', Comma: ',', Period: '.', Slash: '/', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Enter: 'Enter', ShiftLeft: 'Shift', ShiftRight: 'Shift D', ControlLeft: 'Ctrl', AltLeft: 'Alt' };
  if (map[code]) return map[code];
  return code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');
}

const BEST = 'guitar-villain-best';
export function getBest(songKey, diff) {
  try {
    return JSON.parse(localStorage.getItem(BEST) || '{}')[`${songKey}|${diff}`] || 0;
  } catch {
    return 0;
  }
}

export function setBest(songKey, diff, score) {
  try {
    const all = JSON.parse(localStorage.getItem(BEST) || '{}');
    all[`${songKey}|${diff}`] = score;
    localStorage.setItem(BEST, JSON.stringify(all));
  } catch {
    /* ignora */
  }
}
