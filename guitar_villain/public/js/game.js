// Guitar Villain — partida: entrada, julgamento das notas, pontuação, Poder Vilão, ataques e desenho da tela.
import { LANE_COLORS, BOTTOM_D, makeView, drawHighway, laneX, project, rgba, shade, glowSprite, beatPulse } from './highway.js';
import { DIFFS, PART_LABEL, partsOf } from './chart.js';

// ------------------------------------------------------------ peças de interface desenhadas no canvas
const FONT = '"Chakra Petch", system-ui, sans-serif';
const DISPLAY = '"Metal Mania", "Chakra Petch", sans-serif';
const font = (w, s) => `${w} ${s}px ${FONT}`;

/** Retângulo de cantos arredondados (caminho). */
function rr(c, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** Cartão de vidro: fundo escuro translúcido, tingido se pedir, com a borda acesa em cima. */
function glass(c, x, y, w, h, r = 12, tint = null, strength = 1) {
  rr(c, x, y, w, h, r);
  const g = c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, 'rgba(38,24,58,0.66)');
  g.addColorStop(1, 'rgba(10,6,18,0.8)');
  c.fillStyle = g;
  c.fill();
  if (tint) {
    const tg = c.createLinearGradient(x, 0, x + w, 0);
    tg.addColorStop(0, rgba(tint, 0.34 * strength));
    tg.addColorStop(1, rgba(tint, 0.08 * strength));
    c.fillStyle = tg;
    c.fill();
  }
  const b = c.createLinearGradient(0, y, 0, y + h);
  b.addColorStop(0, tint ? rgba(tint, 0.5 * strength) : 'rgba(255,255,255,0.22)');
  b.addColorStop(1, 'rgba(255,255,255,0.04)');
  c.strokeStyle = b;
  c.lineWidth = 1;
  c.stroke();
}

/** Texto em relevo: camadas mais escuras por baixo, face em degradê e brilho da cor. color: #rrggbb. */
function text3D(c, txt, x, y, size, color, { depth = 4, glow = 0, family = FONT, weight = 700 } = {}) {
  c.font = family === FONT ? font(weight, size) : `${size}px ${family}`;
  c.lineJoin = 'round';
  c.lineWidth = Math.max(2, size * 0.1);
  c.strokeStyle = 'rgba(0,0,0,0.65)';
  c.strokeText(txt, x, y + depth);
  for (let i = depth; i >= 1; i--) {
    c.fillStyle = shade(color, -0.45 - (i / depth) * 0.35);
    c.fillText(txt, x, y + i);
  }
  const g = c.createLinearGradient(0, y - size * 0.8, 0, y + size * 0.1);
  g.addColorStop(0, shade(color, 0.75));
  g.addColorStop(0.55, color);
  g.addColorStop(1, shade(color, -0.2));
  if (glow) {
    c.shadowColor = color;
    c.shadowBlur = glow;
  }
  c.fillStyle = g;
  c.fillText(txt, x, y);
  c.shadowBlur = 0;
  c.shadowColor = 'transparent';
}

/** Recorta um texto para caber na largura, com reticências. */
function fit(c, txt, maxW) {
  if (c.measureText(txt).width <= maxW) return txt;
  let s = txt;
  while (s.length > 1 && c.measureText(`${s}…`).width > maxW) s = s.slice(0, -1);
  return `${s}…`;
}

const mmss = (s) => {
  s = Math.max(0, Math.floor(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const WIN = { perfect: 0.045, great: 0.09, good: 0.135 };
const POINTS = { perfect: 100, great: 75, good: 50 };
const JUDGE = {
  perfect: { text: 'PERFEITO!', color: '#fde047' },
  great: { text: 'ÓTIMO', color: '#86efac' },
  good: { text: 'BOM', color: '#93c5fd' },
};
export const ATTACK_INFO = {
  nevoa: { label: 'Névoa', icon: '🌫️', desc: 'as notas somem perto da linha' },
  tremor: { label: 'Tremor', icon: '💥', desc: 'a pista treme' },
  turbo: { label: 'Turbo', icon: '⚡', desc: 'as notas descem mais rápido' },
  espelho: { label: 'Espelho', icon: '🪞', desc: 'as cores trocam de lado' },
};
// Profundidade da pista: quanto maior, mais "deitada" e comprida ela parece (braço da guitarra mais longo).
// O tempo que a nota leva para atravessar a pista cresce na mesma proporção, para a velocidade perto da linha de
// acerto (a que importa para ler as notas) continuar igual à de antes.
const DEPTH = 3.5; // sua pista (original: 2,6)
const DEPTH_NARROW = 3.2; // celular (original: 2,4)
const DEPTH_MINI = 2.6; // mini-pistas dos rivais (original: 2,0)
const lookFor = (K, oldK) => (1.7 * (1 + K)) / (1 + oldK);
const MULT_COLORS = { 1: '#e5e7eb', 2: '#ff8a1c', 3: '#22d65e', 4: '#c084fc' };
// banda contra banda: A = vermelha, B = azul
export const BAND_COLORS = { A: '#ff3348', B: '#2b8cff' };

export class Game {
  /**
   * opts: { canvas, audio, song, chart, settings, mode: 'solo'|'online', me, opponents, battle, net, onFinish, onEscape,
   *         bands: { myTeam, names } na banda contra banda, allowNoFail: false na carreira (a plateia sempre pode vaiar) }
   */
  constructor(opts) {
    Object.assign(this, opts);
    this.part = this.part || 'guitar';
    this.stage3d = this.stage3d?.ok ? this.stage3d : null; // pista e palco em 3D (Gráficos: Alto), quando disponível
    this.bands = this.bands || null;
    this.multiPart = partsOf(this.song).length > 1; // mostra o instrumento no placar quando dá para escolher
    this.c = this.canvas.getContext('2d');
    this.notes = this.chart.notes;
    this.L = this.chart.lanes;
    this.states = new Uint8Array(this.notes.length);
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.hits = 0;
    this.misses = 0;
    this.ghosts = 0;
    this.counts = { perfect: 0, great: 0, good: 0 };
    this.rock = 0.5;
    this.power = 0;
    this.powerActive = false;
    this.pressed = [false, false, false, false, false];
    this.holding = [-1, -1, -1, -1, -1];
    this.flash = [0, 0, 0, 0, 0];
    this.nextIdx = 0;
    this.broken = new Set();
    this.phraseLeft = new Map(this.chart.phrases);
    this.particles = [];
    this.popups = [];
    this.feed = [];
    this.effects = {};
    this.pendingHits = [];
    this.pendingMisses = [];
    this.lastSend = 0;
    this.finished = false;
    this.failed = false;
    this.eliminated = false;
    this.elimTime = 0;
    this.lastT = -10;
    this.lastCount = 4;
    this.autoRelease = [0, 0, 0, 0, 0];
    this.touchLanes = new Map();
    this.opponents = (this.opponents || []).map((o) => ({
      ...o,
      mate: !!this.bands && o.team === this.bands.myTeam,
      states: new Uint8Array(o.chart.notes.length),
      score: 0, combo: 0, mult: 1, rock: 0.5, power: 0, pa: false, el: false,
      flash: [0, 0, 0, 0, 0],
    }));
    // na banda contra banda, as mini-pistas mostram primeiro os colegas
    if (this.bands) this.opponents.sort((a, b) => (a.mate === b.mate ? 0 : a.mate ? -1 : 1));
    this.keyLane = {};
    this.settings.keys.forEach((code, i) => (this.keyLane[code] = i));
    this._onKeyDown = (e) => this.onKeyDown(e);
    this._onKeyUp = (e) => this.onKeyUp(e);
    this._onResize = () => this.layout();
    this._onPointerDown = (e) => this.onPointer(e, true);
    this._onPointerUp = (e) => this.onPointer(e, false);
    this._loop = () => this.loop();
  }

  // ------------------------------------------------------------ ciclo de vida
  start(songStartCtx) {
    this.songStart = songStartCtx;
    this.audio.playSong(this.song, songStartCtx, { part: this.part });
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('resize', this._onResize);
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    this.stage3d?.show(true);
    this.layout();
    this.running = true;
    this.raf = requestAnimationFrame(this._loop);
  }

  /** Liga o 3D no meio da partida (quando ele termina de carregar depois que a música começou). */
  useStage3D(s) {
    if (!s?.ok || this.stage3d) return;
    this.stage3d = s;
    s.show(true);
    if (this.running) this.layout();
  }

  /** O 3D parou (o navegador derrubou o WebGL): segue no modo Leve. */
  drop3D() {
    this.stage3d?.show(false);
    this.stage3d = null;
    this.buildStage();
  }

  destroy() {
    this.running = false;
    this.stage3d?.show(false);
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('resize', this._onResize);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    this.audio.stopSong(0.15);
  }

  pause() {
    if (this.mode !== 'solo' || this.finished) return;
    this.paused = true;
    this.audio.pause();
  }

  resume() {
    this.paused = false;
    this.audio.resume();
  }

  /** Tempo da música (s) que está soando agora nos alto-falantes. */
  now() {
    const t = performance.now();
    if (!this.latAt || t - this.latAt > 1000) {
      this.lat = this.audio.latency();
      this.latAt = t;
    }
    return this.audio.ctx.currentTime - this.songStart - this.lat;
  }

  layout() {
    const cv = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth || window.innerWidth;
    const H = cv.clientHeight || window.innerHeight;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    this.dpr = dpr;
    this.W = W;
    this.H = H;
    this.narrow = W < 760 || H < 480;
    const L = this.L;
    const laneW = this.narrow ? Math.min((W * 0.92) / L, 110) : Math.min(W * 0.085, H * 0.115, 118);
    const width = laneW * L;
    // perspectiva um pouco mais funda que a antiga e linha de acerto mais alta: sobra lugar para a espessura da pista
    const strikeY = H * (this.narrow ? 0.82 : 0.8);
    const topY = H * (this.narrow ? 0.2 : 0.08);
    this.view = makeView(W / 2, topY, strikeY, width, L, this.narrow ? DEPTH_NARROW : DEPTH);
    this.lookBase = this.narrow ? lookFor(DEPTH_NARROW, 2.4) : lookFor(DEPTH, 2.6);
    this.view.dpr = dpr;

    this.minis = [];
    const sideW = W / 2 - width * 0.6 - 20;
    if (!this.narrow && this.opponents.length && sideW > 140) {
      // banda contra banda: colegas à esquerda, rivais à direita (até 3 de cada); senão, até 4 rivais alternando os lados
      let groups;
      if (this.bands) {
        groups = [
          [-1, this.opponents.filter((o) => o.mate).slice(0, 3)],
          [1, this.opponents.filter((o) => !o.mate).slice(0, 3)],
        ];
      } else {
        const opps = this.opponents.slice(0, 4);
        groups = [
          [-1, opps.filter((_, k) => k % 2 === 0)],
          [1, opps.filter((_, k) => k % 2 === 1)],
        ];
      }
      for (const [side, list] of groups) {
        const slotW = sideW / Math.max(1, list.length);
        list.forEach((op, slot) => {
          const mw = Math.min(slotW * 0.82, 200) * (DIFFS[op.difficulty].lanes / 5);
          const cx = W / 2 + side * (width * 0.6 + 20 + (slot + 0.5) * slotW);
          const short = H < 760;
          const view = makeView(cx, H * (short ? 0.25 : 0.27), H * (short ? 0.55 : 0.58), mw, op.chart.lanes, DEPTH_MINI);
          view.look = lookFor(DEPTH_MINI, 2.0);
          view.dpr = dpr;
          this.minis.push({ op, side, slotW, view });
        });
      }
    }
    this.buildStage();
    this.stage3d?.fit({ W, H, dpr, view: this.view, horizon: this.stageHY });
  }

  /** Partes do palco que não mudam: parede, chão, caixas de som, vinhetas e a plateia. */
  buildStage() {
    const { W, H, narrow } = this;
    const hy = narrow ? H * 0.3 : H * 0.43; // no celular, abaixo do placar
    this.stageHY = hy;
    const mk = (s) => {
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(W * s));
      cv.height = Math.max(1, Math.round(H * s));
      const g = cv.getContext('2d');
      g.scale(s, s);
      return [cv, g];
    };
    // fundo em 1x: só degradês e silhuetas, não precisa de mais resolução (no modo 3D o palco é a cena 3D)
    this.stage = null;
    this.screenRect = null;
    let gr;
    if (!this.stage3d) {
    const [cv, g] = mk(Math.min(1, this.dpr));
    gr = g.createLinearGradient(0, 0, 0, hy);
    gr.addColorStop(0, '#030107');
    gr.addColorStop(0.7, '#0e0619');
    gr.addColorStop(1, '#1b0b30');
    g.fillStyle = gr;
    g.fillRect(0, 0, W, hy);
    gr = g.createLinearGradient(0, hy, 0, H);
    gr.addColorStop(0, '#140822');
    gr.addColorStop(0.4, '#09040f');
    gr.addColorStop(1, '#030106');
    g.fillStyle = gr;
    g.fillRect(0, hy, W, H - hy);

    // telão de LED atrás da banda
    const sw = Math.min(W * 0.5, 760);
    const sh = (hy - H * 0.1) * 0.62;
    const sx = W / 2 - sw / 2;
    const sy = hy - sh - H * 0.03;
    if (sh > 30) {
      gr = g.createLinearGradient(0, sy, 0, sy + sh);
      gr.addColorStop(0, 'rgba(60,18,90,0.35)');
      gr.addColorStop(1, 'rgba(120,20,80,0.22)');
      g.fillStyle = gr;
      g.fillRect(sx, sy, sw, sh);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      for (let yy = sy; yy < sy + sh; yy += 4) g.fillRect(sx, yy, sw, 1.5);
      g.strokeStyle = 'rgba(255,255,255,0.08)';
      g.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
      this.screenRect = { x: sx, y: sy, w: sw, h: sh };
    } else this.screenRect = null;

    // caixas de som empilhadas nas laterais do palco
    if (!narrow) {
      const cw = Math.min(W * 0.085, 130);
      const ch = cw * 0.78;
      for (const side of [-1, 1]) {
        for (let col = 0; col < 2; col++) {
          const x = side < 0 ? W * 0.04 + col * (cw + 4) : W * 0.96 - (col + 1) * (cw + 4);
          for (let row = 0; row < 3; row++) {
            const y = hy + H * 0.02 - (row + 1) * (ch + 3);
            g.fillStyle = '#08050d';
            g.fillRect(x, y, cw, ch);
            g.strokeStyle = 'rgba(255,255,255,0.07)';
            g.lineWidth = 1;
            g.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
            for (const [fx, fy, fr] of [[0.3, 0.32, 0.17], [0.7, 0.32, 0.17], [0.3, 0.72, 0.17], [0.7, 0.72, 0.17]]) {
              g.fillStyle = '#030205';
              g.beginPath();
              g.arc(x + cw * fx, y + ch * fy, cw * fr, 0, Math.PI * 2);
              g.fill();
              g.strokeStyle = 'rgba(255,120,190,0.12)';
              g.stroke();
            }
            g.fillStyle = 'rgba(255,90,170,0.22)';
            g.fillRect(x, y, cw, 1);
          }
        }
      }
    }

    // brilho do horizonte
    g.globalCompositeOperation = 'lighter';
    g.save();
    g.translate(W / 2, hy);
    g.scale(1, 0.3);
    gr = g.createRadialGradient(0, 0, 0, 0, 0, W * 0.6);
    gr.addColorStop(0, 'rgba(255,46,99,0.42)');
    gr.addColorStop(0.35, 'rgba(168,85,247,0.16)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(-W, -W * 0.7, W * 2, W * 1.4);
    g.restore();
    g.fillStyle = 'rgba(255,130,200,0.5)';
    g.fillRect(0, hy - 0.5, W, 1);
    g.globalCompositeOperation = 'source-over';
    this.stage = cv;
    }

    // vinhetas (escura sempre; vermelha quando a plateia está quase te vaiando)
    const [vc, vg] = mk(0.5);
    gr = vg.createRadialGradient(W / 2, H * 0.5, Math.min(W, H) * 0.3, W / 2, H * 0.5, Math.hypot(W, H) * 0.6);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(0,0,0,0.7)');
    vg.fillStyle = gr;
    vg.fillRect(0, 0, W, H);
    this.vignette = vc;
    const [rc, rg] = mk(0.5);
    gr = rg.createRadialGradient(W / 2, H * 0.5, Math.min(W, H) * 0.35, W / 2, H * 0.5, Math.hypot(W, H) * 0.58);
    gr.addColorStop(0, 'rgba(255,0,40,0)');
    gr.addColorStop(1, 'rgba(255,20,60,0.85)');
    rg.fillStyle = gr;
    rg.fillRect(0, 0, W, H);
    this.redVignette = rc;

    // modo Leve: palco com a banda dos lados da pista e plateia perto do palco
    if (!this.stage3d) this.layoutShow2D(hy);

    // poeira no ar, em várias profundidades
    if (!this.dust) {
      this.dust = [];
      for (let k = 0; k < (narrow ? 24 : 44); k++) {
        this.dust.push({ x: Math.random(), y: Math.random(), z: 0.25 + Math.random() * 0.75, ph: Math.random() * 6.28 });
      }
    }
  }

  // ------------------------------------------------------------ entrada
  onKeyDown(e) {
    if (e.code === 'Escape') {
      e.preventDefault();
      this.onEscape?.();
      return;
    }
    const lane = this.keyLane[e.code];
    if (lane !== undefined) {
      e.preventDefault();
      if (!e.repeat && lane < this.L) this.press(lane);
      return;
    }
    if (e.code === this.settings.powerKey) {
      e.preventDefault();
      if (!e.repeat) this.activatePower();
    }
  }

  onKeyUp(e) {
    const lane = this.keyLane[e.code];
    if (lane !== undefined && lane < this.L) this.release(lane);
  }

  onPointer(e, down) {
    if (down) {
      if (e.clientY < this.H * 0.4) return;
      const v = this.view;
      let best = -1;
      let bestD = Infinity;
      for (let l = 0; l < this.L; l++) {
        const d = Math.abs(e.clientX - laneX(v, l, 1, !!this.effects.espelho));
        if (d < bestD) {
          bestD = d;
          best = l;
        }
      }
      if (best < 0 || bestD > v.laneW * 1.2) return;
      e.preventDefault();
      this.touchLanes.set(e.pointerId, best);
      this.press(best);
    } else if (this.touchLanes.has(e.pointerId)) {
      this.release(this.touchLanes.get(e.pointerId));
      this.touchLanes.delete(e.pointerId);
    }
  }

  canPlay() {
    return this.running && !this.paused && !this.finished && !this.eliminated && !this.failed;
  }

  press(lane) {
    this.pressed[lane] = true;
    if (!this.canPlay()) return;
    const t = this.now() - this.settings.offset / 1000;
    if (t < -0.5) return;
    let found = -1;
    for (let i = this.nextIdx; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.t - t > WIN.good) break;
      if (n.lane !== lane || this.states[i] !== 0) continue;
      if (Math.abs(n.t - t) <= WIN.good) {
        found = i;
        break;
      }
    }
    if (found >= 0) this.hit(found, t);
    else this.ghost(lane);
  }

  release(lane) {
    this.pressed[lane] = false;
    const i = this.holding[lane];
    if (i < 0) return;
    this.holding[lane] = -1;
    const n = this.notes[i];
    if (this.canPlay() && this.now() < n.t + n.dur - 0.12) this.audio.leadMute(n.src);
  }

  multiplier() {
    const base = Math.min(4, 1 + Math.floor(this.combo / 10));
    return this.powerActive ? base * 2 : base;
  }

  hit(i, t) {
    const n = this.notes[i];
    const err = Math.abs(t - n.t);
    const j = err <= WIN.perfect ? 'perfect' : err <= WIN.great ? 'great' : 'good';
    this.states[i] = 1;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.hits++;
    this.counts[j]++;
    this.score += POINTS[j] * this.multiplier();
    this.rock = Math.min(1, this.rock + (j === 'perfect' ? 0.02 : 0.015));
    this.audio.leadUnmute();
    this.leadMuted = false;
    this.flash[n.lane] = performance.now();
    this.burst(n.lane, j === 'perfect' ? 10 : 6);
    this.popup(JUDGE[j].text, JUDGE[j].color, 0.9);
    if (n.dur > 0) this.holding[n.lane] = i;
    if (n.pp >= 0 && !this.broken.has(n.pp)) {
      const left = (this.phraseLeft.get(n.pp) || 1) - 1;
      this.phraseLeft.set(n.pp, left);
      if (left === 0) {
        this.power = Math.min(1, this.power + 0.25);
        this.audio.phraseDone();
        this.popup('PODER VILÃO +25%', '#d8b4fe', 1.2, true);
      }
    }
    if (this.combo > 0 && this.combo % 50 === 0) this.popup(`${this.combo} NOTAS SEGUIDAS!`, '#fbbf24', 1.4, true);
    this.pendingHits.push(i);
  }

  miss(i) {
    const n = this.notes[i];
    this.states[i] = 2;
    this.misses++;
    this.breakCombo();
    this.rock -= 0.04;
    if (n.pp >= 0) this.broken.add(n.pp);
    this.pendingMisses.push(i);
    this.checkRock();
  }

  ghost(lane) {
    this.ghosts++;
    this.breakCombo();
    this.rock -= 0.01;
    this.flash[lane] = 0;
    this.checkRock();
  }

  breakCombo() {
    if (this.combo >= 20) this.popup('COMBO PERDIDO', '#f87171', 1);
    this.combo = 0;
    this.leadMuted = true;
    this.audio.leadMute(this.srcNear(this.now()));
    this.audio.clank();
  }

  /** Na pista Geral: de que faixa vem a nota mais perto deste instante (é ela que some quando o jogador erra). */
  srcNear(t) {
    const ns = this.notes;
    if (!ns.length || !ns[0].src) return undefined;
    let lo = 0;
    let hi = ns.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ns[mid].t < t) lo = mid + 1;
      else hi = mid;
    }
    const a = ns[Math.max(0, lo - 1)];
    const b = ns[lo];
    return Math.abs(a.t - t) <= Math.abs(b.t - t) ? a.src : b.src;
  }

  checkRock() {
    if (this.rock > 0) return;
    this.rock = 0;
    const noFail = this.allowNoFail !== false && this.settings.noFail;
    if (this.mode === 'solo' && !noFail && !this.failed) {
      this.failed = true;
      this.audio.leadMute();
      this.audio.boo();
      setTimeout(() => this.finish(), 1800);
    } else if (this.mode === 'online' && this.battle && !this.eliminated) {
      this.eliminated = true;
      this.powerActive = false;
      this.elimTime = Math.max(0, this.now());
      this.audio.leadMute();
      this.audio.boo();
      this.holding = [-1, -1, -1, -1, -1];
      this.net?.send('eliminated');
      this.sendProgress(true);
    }
  }

  activatePower() {
    if (!this.canPlay() || this.powerActive || this.power < 0.5) return;
    this.powerActive = true;
    this.powerFlashAt = performance.now();
    this.audio.powerOn();
    this.popup('PODER VILÃO!', '#e879f9', 1.6, true);
    if (this.mode === 'online' && this.battle) this.net?.send('attack');
  }

  receiveAttack(kind, fromName) {
    const info = ATTACK_INFO[kind];
    if (!info || this.finished) return;
    this.effects[kind] = { until: performance.now() + 7000, from: fromName };
    this.audio.alarm();
  }

  addFeed(text, color = '#e9d5ff') {
    this.feed.push({ text, color, born: performance.now() });
    if (this.feed.length > 5) this.feed.shift();
  }

  /** Atualizações ao vivo dos rivais (vindas do servidor). */
  applyLive(players) {
    const now = performance.now();
    for (const p of players) {
      const op = this.opponents.find((o) => o.id === p.id);
      if (!op) continue;
      Object.assign(op, { score: p.score, combo: p.combo, mult: p.mult, rock: p.rock, power: p.power, pa: p.pa, el: p.el });
      for (const i of p.hits) {
        if (i < op.states.length) {
          op.states[i] = 1;
          op.flash[op.chart.notes[i].lane] = now;
        }
      }
      for (const i of p.misses) if (i < op.states.length) op.states[i] = 2;
      // banda: quando um colega erra, o instrumento dele some do som (e volta quando ele acerta)
      if (op.mate && op.instrument !== this.part && !this.finished) {
        const lastHit = p.hits.length ? Math.max(...p.hits) : -1;
        const lastMiss = p.misses.length ? Math.max(...p.misses) : -1;
        if (p.el) this.audio.partMute(op.instrument);
        else if (lastMiss > lastHit) this.audio.partMute(op.instrument);
        else if (lastHit >= 0) this.audio.partUnmute(op.instrument);
      }
    }
  }

  sendProgress(force) {
    if (this.mode !== 'online' || !this.net) return;
    const now = performance.now();
    if (!force && now - this.lastSend < 150) return;
    this.lastSend = now;
    this.net.send('progress', {
      score: Math.floor(this.score),
      combo: this.combo,
      mult: this.multiplier(),
      rock: +this.rock.toFixed(3),
      power: +this.power.toFixed(3),
      pa: this.powerActive,
      el: this.eliminated,
      hits: this.pendingHits.splice(0),
      misses: this.pendingMisses.splice(0),
    });
  }

  stats() {
    const total = this.notes.length;
    const acc = total ? this.hits / total : 0;
    let stars = acc >= 0.98 ? 5 : acc >= 0.9 ? 4 : acc >= 0.75 ? 3 : acc >= 0.55 ? 2 : 1;
    if (this.failed) stars = 0;
    return {
      score: Math.floor(this.score),
      hits: this.hits,
      misses: this.misses,
      total,
      accuracy: Math.round(acc * 1000) / 10,
      maxCombo: this.maxCombo,
      perfects: this.counts.perfect,
      greats: this.counts.great,
      goods: this.counts.good,
      stars,
      failed: this.failed,
      eliminated: this.eliminated,
      elimTime: this.elimTime,
      difficulty: this.chart.diff,
    };
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    this.sendProgress(true);
    const s = this.stats();
    if (this.failed) this.audio.stopSong(1.2);
    if (this.mode === 'online') this.net?.send('finish', { stats: s });
    this.onFinish?.(s);
  }

  // ------------------------------------------------------------ atualização
  update(t, dt) {
    // notas que passaram sem ser tocadas
    while (this.nextIdx < this.notes.length) {
      const i = this.nextIdx;
      if (this.states[i] !== 0) {
        this.nextIdx++;
        continue;
      }
      if (t - this.settings.offset / 1000 - this.notes[i].t > WIN.good) {
        if (this.canPlay()) this.miss(i);
        else this.states[i] = 2;
        this.nextIdx++;
      } else break;
    }

    // notas longas
    for (let l = 0; l < 5; l++) {
      const i = this.holding[l];
      if (i < 0) continue;
      const n = this.notes[i];
      if (t >= n.t + n.dur) {
        this.holding[l] = -1;
        continue;
      }
      if (this.canPlay() && t > n.t) {
        this.score += dt * (25 / this.song.beatDur) * this.multiplier();
        if (Math.random() < 0.5) this.spark(l);
      }
    }

    // Poder Vilão drena enquanto ativo (meio medidor = 16 batidas)
    if (this.powerActive && this.canPlay()) {
      this.power -= dt / (this.song.beatDur * 32);
      if (this.power <= 0) {
        this.power = 0;
        this.powerActive = false;
      }
    }

    // modo automático (só para testes: ?autoplay=1)
    if (this.autoplay && this.canPlay()) {
      for (let i = this.nextIdx; i < this.notes.length && this.notes[i].t <= t + 0.004; i++) {
        const n = this.notes[i];
        if (this.states[i] !== 0) continue;
        if (Math.random() < this.autoplay) {
          this.press(n.lane);
          this.autoRelease[n.lane] = t + Math.max(0.06, n.dur);
        } else this.autoRelease[n.lane] = 0;
      }
      for (let l = 0; l < this.L; l++) if (this.pressed[l] && this.autoRelease[l] && t > this.autoRelease[l]) {
        this.release(l);
        this.autoRelease[l] = 0;
      }
      if (this.power >= 0.5 && !this.powerActive) this.activatePower();
    }

    // contagem regressiva
    if (t < 0) {
      const n = Math.ceil(-t);
      if (n !== this.lastCount && n <= 3) {
        this.lastCount = n;
        this.audio.tick(n === 1);
      }
    }

    const nowMs = performance.now();
    for (const k of Object.keys(this.effects)) if (this.effects[k].until < nowMs) delete this.effects[k];

    this.sendProgress(false);
    if (!this.finished && t > this.song.duration - 1) this.finish();
  }

  // ------------------------------------------------------------ efeitos visuais
  burst(lane, n) {
    const x = laneX(this.view, lane, 1, !!this.effects.espelho);
    const y = this.view.strikeY;
    for (let k = 0; k < n; k++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      const sp = 220 + Math.random() * 480;
      this.particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.3 + Math.random() * 0.4,
        color: Math.random() < 0.25 ? '#ffffff' : LANE_COLORS[lane], size: 1.2 + Math.random() * 2, glow: Math.random() < 0.12,
      });
    }
  }

  spark(lane) {
    const x = laneX(this.view, lane, 1, !!this.effects.espelho);
    this.particles.push({
      x: x + (Math.random() - 0.5) * 16, y: this.view.strikeY, vx: (Math.random() - 0.5) * 120, vy: -180 - Math.random() * 260,
      life: 0, max: 0.32, color: LANE_COLORS[lane], size: 1.2 + Math.random() * 1.6, glow: Math.random() < 0.12,
    });
  }

  popup(text, color, scale = 1, big = false) {
    if (!big) this.popups = this.popups.filter((p) => p.big);
    this.popups.push({ text, color, scale, big, born: performance.now() });
    if (this.popups.length > 4) this.popups.shift();
  }

  // ------------------------------------------------------------ desenho
  loop() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this._loop);
    const t = this.now();
    const dt = Math.max(0, Math.min(0.1, t - this.lastT));
    this.lastT = t;
    this.update(t, dt);
    this.draw(t, dt);
  }

  draw(t, dt) {
    const c = this.c;
    const { W, H } = this;
    const now = performance.now();
    const v = this.view;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.stage3d && !this.stage3d.ok) this.drop3D();
    const s3 = this.stage3d;

    let look = this.lookBase / this.settings.speed;
    if (this.effects.turbo) look *= 0.55;
    const pk = this.powerFlashAt ? Math.max(0, 1 - (now - this.powerFlashAt) / 500) : 0;

    if (s3) {
      // modo 3D: palco e pista vêm da cena 3D; este canvas fica transparente, só com o que vai por cima
      c.clearRect(0, 0, W, H);
      const bp = this.beatPos(t);
      s3.render({
        t, look, notes: this.notes, states: this.states, beats: this.song.beats, beatDur: this.song.beatDur, beatPos: bp,
        pressed: this.pressed, flash: this.flash, holding: this.holding, mirror: !!this.effects.espelho, fog: !!this.effects.nevoa,
        power: this.powerActive, elim: this.eliminated, broken: this.broken, now, tremor: !!this.effects.tremor, kick: pk,
        // para a banda no fundo: seu instrumento, se você está errando, a plateia e quando o Poder Vilão foi ativado
        part: this.part, src: this.part === 'full' ? this.srcNear(t) : null, muted: this.leadMuted || this.eliminated, rock: this.rock,
        powerAt: this.powerFlashAt || 0,
      });
      c.drawImage(this.vignette, 0, 0, W, H);
    } else this.drawBackground(c, t, now, dt);

    // mini-pistas dos rivais
    for (const m of this.minis) {
      const op = m.op;
      c.globalAlpha = op.el ? 0.35 : 1;
      drawHighway(c, m.view, {
        t, look: m.view.look, chart: op.chart, states: op.states, beatDur: this.song.beatDur, beats: this.song.beats, flash: op.flash,
        powerActive: op.pa, mini: true, now,
      });
      c.globalAlpha = 1;
      this.drawMiniLabel(c, m);
    }

    // sua pista
    if (s3) this.drawParticles(c, dt);
    else {
    c.save();
    if (pk > 0) {
      // Poder Vilão: a câmera dá um tranco para a frente
      const z = 1 + 0.04 * Math.sin(pk * Math.PI);
      c.translate(W / 2, v.strikeY);
      c.scale(z, z);
      c.translate(-W / 2, -v.strikeY);
    }
    if (this.effects.tremor) {
      c.translate(Math.sin(now * 0.05) * 9, Math.cos(now * 0.037) * 6);
      c.translate(W / 2, H / 2);
      c.rotate(Math.sin(now * 0.004) * 0.03);
      c.translate(-W / 2, -H / 2);
    }
    drawHighway(c, v, {
      t, look, chart: this.chart, states: this.states, beatDur: this.song.beatDur, beats: this.song.beats, pressed: this.pressed,
      flash: this.flash, holding: this.holding, mirror: !!this.effects.espelho, fog: !!this.effects.nevoa,
      powerActive: this.powerActive, now, broken: this.broken,
    });
    this.drawParticles(c, dt);
    if (this.eliminated) {
      const pb = project(v, BOTTOM_D);
      const pt = project(v, 1);
      c.fillStyle = 'rgba(110,0,24,0.5)';
      c.beginPath();
      c.moveTo(v.cx - (v.width * pb.s) / 2 * 1.05, pb.y);
      c.lineTo(v.cx - (v.width * pt.s) / 2 * 1.05, pt.y);
      c.lineTo(v.cx + (v.width * pt.s) / 2 * 1.05, pt.y);
      c.lineTo(v.cx + (v.width * pb.s) / 2 * 1.05, pb.y);
      c.closePath();
      c.fill();
    }
    c.restore();
    }

    // clarão roxo do Poder Vilão
    if (pk > 0) {
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = pk * 0.7;
      const R = Math.max(W, H) * (0.35 + (1 - pk) * 0.5);
      c.drawImage(glowSprite('#c026d3'), W / 2 - R, v.strikeY - R * 0.7, R * 2, R * 1.4);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
    }
    // plateia impaciente: as bordas da tela pulsam em vermelho
    if (this.rock < 0.3 && this.canPlay() && t > 0) {
      c.globalAlpha = ((0.3 - this.rock) / 0.3) * (0.4 + 0.25 * Math.sin(now * 0.008));
      c.drawImage(this.redVignette, 0, 0, W, H);
      c.globalAlpha = 1;
    }

    this.drawHud(c, t, now);
    this.drawPopups(c, now);
    this.drawOverlayText(c, t, now);
  }

  /** Fração (0..1) da batida atual; nas músicas em MP3 usa as batidas detectadas. */
  beatPhase(t) {
    const bd = this.song.beatDur;
    const beats = this.song.beats;
    if (!beats?.length) return (t % bd) / bd;
    let k = this._beatK || 0;
    if (k >= beats.length || beats[k] > t) k = 0;
    while (k + 1 < beats.length && beats[k + 1] <= t) k++;
    this._beatK = k;
    const span = k + 1 < beats.length ? beats[k + 1] - beats[k] : bd;
    return Math.max(0, Math.min(1, (t - beats[k]) / span));
  }

  /** Posição contínua em batidas (3,25 = um quarto depois da 4ª batida). */
  beatPos(t) {
    const beats = this.song.beats;
    if (!beats?.length || t <= 0) return t / this.song.beatDur;
    const ph = this.beatPhase(t);
    return (this._beatK || 0) + ph;
  }

  drawBackground(c, t, now, dt) {
    const { W, H } = this;
    const hy = this.stageHY;
    const pa = this.powerActive;
    const pulse = beatPulse(t, this.song.beatDur, this.song.beats);
    const bp = this.beatPos(t);
    c.drawImage(this.stage, 0, 0, W, H);
    c.globalCompositeOperation = 'lighter';

    // telão acende na batida
    const S = this.screenRect;
    if (S) {
      const sg = c.createLinearGradient(S.x, 0, S.x + S.w, 0);
      const a = 0.04 + 0.1 * pulse;
      sg.addColorStop(0, rgba(pa ? '#a855f7' : '#ff2e63', a));
      sg.addColorStop(0.5, rgba(pa ? '#e879f9' : '#a855f7', a * 0.6));
      sg.addColorStop(1, rgba(pa ? '#a855f7' : '#ff2e63', a));
      c.fillStyle = sg;
      c.fillRect(S.x, S.y, S.w, S.h);
    }

    // chão quadriculado em perspectiva: as linhas vêm na sua direção, uma casa por batida
    const gc = pa ? '#c084fc' : '#ff2e63';
    const depth = H - hy;
    c.save();
    c.beginPath();
    c.rect(0, hy, W, depth);
    c.clip();
    const lg = c.createLinearGradient(0, hy, 0, H);
    lg.addColorStop(0, rgba(gc, 0));
    lg.addColorStop(1, rgba(gc, 0.2 + 0.14 * pulse));
    c.strokeStyle = lg;
    c.lineWidth = 1.2;
    c.beginPath();
    const sp = W / 9;
    for (let i = -14; i <= 14; i++) {
      c.moveTo(W / 2, hy);
      c.lineTo(W / 2 + i * sp * 1.5, H);
    }
    c.stroke();
    const frac = bp - Math.floor(bp);
    for (let k = 0; k < 26; k++) {
      const z = 1 + (k + 1 - frac) * 0.5;
      const y = hy + depth / z;
      const a = Math.min(1, ((y - hy) / depth) * 2.2) * (0.16 + 0.14 * pulse);
      if (a < 0.01) continue;
      c.fillStyle = rgba(gc, a);
      c.fillRect(0, y - 0.6, W, Math.max(1, 2.4 / z));
    }
    c.restore();

    // holofotes: refletores no chão do palco com fachos para cima, e fachos que descem de fora da tela,
    // todos balançando e mais fortes na batida
    const cols = pa ? ['#e879f9', '#a855f7', '#a855f7', '#e879f9', '#c026d3', '#f0abfc', '#c026d3'] : ['#ff2e63', '#a855f7', '#a855f7', '#ff2e63', '#7c3aed', '#f43f5e', '#7c3aed'];
    const beam = (x0, y0, x1, y1, spread, col, a) => {
      const grad = c.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, rgba(col, a));
      grad.addColorStop(1, rgba(col, 0));
      c.fillStyle = grad;
      for (const k of [1, 0.3]) {
        c.beginPath();
        c.moveTo(x0 - 4 * k, y0);
        c.lineTo(x1 - spread * k, y1);
        c.lineTo(x1 + spread * k, y1);
        c.lineTo(x0 + 4 * k, y0);
        c.closePath();
        c.fill();
      }
    };
    const fy = hy + depth * 0.04; // os refletores ficam no chão, logo à frente do fundo do palco
    [0.12, 0.3, 0.7, 0.88].forEach((fx, k) => {
      const x0 = W * fx;
      const ang = Math.sin(now * 0.0004 + k * 1.7) * 0.45 + (fx - 0.5) * 0.6;
      const len = H * 1.1;
      beam(x0, fy, x0 + Math.sin(ang) * len, fy - Math.cos(ang) * len, W * 0.055, cols[k], 0.13 + 0.15 * pulse + (pa ? 0.05 : 0));
      c.globalAlpha = 0.35 + 0.35 * pulse;
      c.drawImage(glowSprite(cols[k]), x0 - 40, fy - 6, 80, 16);
      c.globalAlpha = 0.95;
      c.drawImage(glowSprite(cols[k]), x0 - 12, fy - 9, 24, 14);
      c.drawImage(glowSprite('#ffffff'), x0 - 4, fy - 5, 8, 6);
      c.globalAlpha = 1;
    });
    const yf = hy + depth * 0.55;
    [0.08, 0.5, 0.92].forEach((fx, i) => {
      const k = 4 + i;
      const x0 = W * fx;
      const y0 = -H * 0.12;
      const ang = Math.sin(now * 0.00033 + k * 1.3) * 0.38 - (fx - 0.5) * 0.5;
      const len = H * 1.25;
      const x1 = x0 + Math.sin(ang) * len;
      const y1 = y0 + Math.cos(ang) * len;
      const spread = W * 0.06;
      beam(x0, y0, x1, y1, spread, cols[k], 0.05 + 0.08 * pulse + (pa ? 0.04 : 0));
      const u = (yf - y0) / (y1 - y0);
      if (u > 0 && u < 1.2) {
        const xf = x0 + (x1 - x0) * u;
        const pw = spread * 2.4 * u;
        c.globalAlpha = 0.25 + 0.3 * pulse;
        c.drawImage(glowSprite(cols[k]), xf - pw, yf - pw * 0.2, pw * 2, pw * 0.4);
        c.globalAlpha = 1;
      }
    });

    c.globalCompositeOperation = 'source-over';
    this.drawShow2D(c, t, now, pulse);
    c.globalCompositeOperation = 'lighter';

    // poeira no ar: partículas perto (grandes, rápidas) e longe (pequenas, lentas)
    const d = dt || 0.016;
    const dc = pa ? '#f0abfc' : '#ffc2dd';
    for (const p of this.dust) {
      p.y -= d * 0.014 * p.z;
      p.x += Math.sin(now * 0.0003 + p.ph) * d * 0.004 * p.z;
      if (p.y < -0.05) {
        p.y = 1.05;
        p.x = Math.random();
      }
      const s = (1.2 + p.z * 3.2) * (this.narrow ? 0.8 : 1);
      c.globalAlpha = (0.1 + p.z * 0.32) * (0.6 + 0.4 * Math.sin(now * 0.002 + p.ph));
      c.drawImage(glowSprite(dc), p.x * W - s * 2, p.y * H - s * 2, s * 4, s * 4);
    }
    c.globalAlpha = 1;
    if (pa) {
      c.fillStyle = 'rgba(90,20,150,0.12)';
      c.fillRect(0, 0, W, H);
    }
    c.globalCompositeOperation = 'source-over';
    c.drawImage(this.vignette, 0, 0, W, H);
  }

  /** Modo Leve: onde ficam o palco, os músicos (dos lados da pista) e a plateia perto do palco. */
  layoutShow2D(hy) {
    const { W, H, narrow } = this;
    const v = this.view;
    const s = Math.max(1 / (1 + v.K), Math.min(1, (hy - v.horizonY) / (v.strikeY - v.horizonY)));
    const clear = (((v.width * s) / 2) * 1.05 + v.laneW * 0.15 * s) / (W / 2);
    const lo = Math.min(0.75, clear + 0.07);
    const span = Math.max(0.2, 0.95 - lo);
    const h = H * (narrow ? 0.1 : 0.155);
    const at = (side, k) => W / 2 + side * (lo + k * span) * (W / 2);
    const top = hy - H * 0.012;
    this.show2d = {
      top,
      front: hy + H * 0.02,
      band: [
        { key: 'singer', x: at(-1, 0), y: top, h, ph: 0.1 },
        { key: 'guitar', x: at(-1, 0.42), y: top, h, ph: 0.5 },
        { key: 'keys', x: at(-1, 0.8), y: top - H * 0.02, h: h * 0.88, ph: 0.3 },
        { key: 'bass', x: at(1, 0.12), y: top, h, ph: 0.7 },
        { key: 'drums', x: at(1, 0.62), y: top - H * 0.022, h: h * 0.88, ph: 0.9 },
      ],
      rows: [],
    };
    // plateia: do palco até a beirada de baixo da tela, maior quanto mais perto (perspectiva)
    let seed = 5;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let y = hy + H * 0.028;
    let r = h * 0.07;
    const rMax = H * (narrow ? 0.03 : 0.034);
    for (let k = 0; y < H + r * 2 && k < 16; k++) {
      const row = { base: y, r, k, people: [] };
      for (let x = -r * 2; x < W + r * 2; x += r * (2.1 + rnd() * 0.9)) row.people.push({ x, dy: (rnd() - 0.5) * r * 0.7, s: 0.85 + rnd() * 0.3, ph: rnd(), arms: rnd() < 0.3 });
      this.show2d.rows.push(row);
      y += r * 1.7;
      r = Math.min(rMax, r * 1.16);
    }
  }

  /** Modo Leve: palco com fita de LED, a banda em silhueta (com contraluz) tocando no ritmo e a plateia perto do palco. */
  drawShow2D(c, t, now, pulse) {
    const S = this.show2d;
    if (!S) return;
    const { W } = this;
    const pa = this.powerActive;
    const bp = this.beatPos(t);
    const playing = t > 0;
    const accent = pa ? '#e879f9' : '#ff2e63';
    // palco: piso, frente escura e a fita de LED com luzes correndo
    const g = c.createLinearGradient(0, S.top, 0, S.front);
    g.addColorStop(0, '#1a0f27');
    g.addColorStop(1, '#07040c');
    c.fillStyle = g;
    c.fillRect(0, S.top, W, S.front - S.top);
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = rgba(accent, 0.55 + 0.4 * pulse);
    c.lineWidth = 2;
    c.setLineDash([5, 9]);
    c.lineDashOffset = -now * 0.06;
    c.beginPath();
    c.moveTo(0, S.top + 1);
    c.lineTo(W, S.top + 1);
    c.stroke();
    c.restore();

    // banda
    const beatFrac = bp - Math.floor(bp);
    const nod = playing ? Math.pow(1 - beatFrac, 4) : 0;
    const mine = this.part === 'full' ? ['guitar', 'bass', 'keys'].find((k) => k === this.srcNear(t)) || 'guitar' : this.part === 'vocals' ? 'singer' : this.part;
    const rim = pa ? '#f0abfc' : '#ff6b9a';
    for (const m of S.band) {
      const stop = !playing || ((this.leadMuted || this.eliminated) && m.key === mine);
      const u = m.h / 9.5;
      const bob = stop ? 0 : nod;
      // contraluz: a silhueta é desenhada em cor viva um pouco acima, e escura por cima (só a borda de cima acende)
      for (const [dy, col] of [[-1.6, rim], [0, '#0a0610']]) {
        c.save();
        c.translate(m.x, m.y + dy);
        c.fillStyle = col;
        c.strokeStyle = col;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        this.drawMusician2D(c, m.key, u, bp + m.ph, bob, stop);
        c.restore();
      }
      // o seu músico ganha um canhão de luz
      if (m.key === mine) {
        c.save();
        c.globalCompositeOperation = 'lighter';
        const sg = c.createLinearGradient(m.x, m.y - m.h * 2.2, m.x, m.y);
        const k = stop && playing ? 0.05 : 0.12 + 0.06 * pulse;
        sg.addColorStop(0, 'rgba(255,240,250,0)');
        sg.addColorStop(1, `rgba(255,240,250,${k})`);
        c.fillStyle = sg;
        c.beginPath();
        c.moveTo(m.x - m.h * 0.08, m.y - m.h * 2.2);
        c.lineTo(m.x + m.h * 0.08, m.y - m.h * 2.2);
        c.lineTo(m.x + m.h * 0.32, m.y);
        c.lineTo(m.x - m.h * 0.32, m.y);
        c.closePath();
        c.fill();
        c.restore();
      }
    }

    // plateia: do palco até a beirada de baixo; cada fileira vira um só desenho (rápido em aparelho fraco)
    const e = this.failed || this.eliminated || t < 0 ? 0 : Math.max(0, Math.min(1, (this.rock - 0.2) / 0.6));
    const n = S.rows.length;
    c.lineCap = 'round';
    S.rows.forEach((row) => {
      const depth = row.k / Math.max(1, n - 1); // 0 = perto do palco, 1 = perto da câmera
      const ys = row.people.map((p) => {
        const j = Math.max(0, Math.sin((bp + p.ph) * Math.PI * 2));
        return row.base + p.dy - row.r * p.s * (0.1 + 0.7 * e) * j * j;
      });
      const shade = Math.round(13 - depth * 10);
      const col = `rgb(${shade},${Math.round(shade * 0.5)},${Math.round(shade * 1.7)})`;
      c.fillStyle = col;
      c.strokeStyle = col;
      if (e > 0.3) {
        // braços para cima, com a luz do palco por trás
        c.strokeStyle = rgba(rim, 0.16 + 0.22 * (1 - depth));
        c.lineWidth = row.r * 0.42;
        c.beginPath();
        row.people.forEach((p, i) => {
          if (!p.arms) return;
          const r = row.r * p.s;
          for (const sd of [-1, 1]) {
            c.moveTo(p.x + sd * r * 0.9, ys[i] - r * 0.3);
            c.lineTo(p.x + sd * r * 1.5, ys[i] - r * 3.1);
          }
        });
        c.stroke();
      }
      c.beginPath();
      row.people.forEach((p, i) => {
        const r = row.r * p.s;
        const y = ys[i];
        c.moveTo(p.x - r * 1.5, y + r * 0.9);
        c.ellipse(p.x, y + r * 0.9, r * 1.5, r * 1.3, 0, Math.PI, 0);
        c.lineTo(p.x + r * 1.5, y + r * 4.5);
        c.lineTo(p.x - r * 1.5, y + r * 4.5);
        c.closePath();
        c.moveTo(p.x + r, y - r * 0.9);
        c.arc(p.x, y - r * 0.9, r, 0, Math.PI * 2);
      });
      c.fill();
      // luz do palco contornando as cabeças (mais fraca em quem está perto da câmera)
      c.strokeStyle = rgba(rim, 0.5 - depth * 0.32);
      c.lineWidth = 1.2 + depth;
      c.beginPath();
      row.people.forEach((p, i) => {
        const r = row.r * p.s;
        const a0 = Math.PI * 1.15;
        c.moveTo(p.x + Math.cos(a0) * r, ys[i] - r * 0.9 + Math.sin(a0) * r);
        c.arc(p.x, ys[i] - r * 0.9, r, a0, Math.PI * 1.85);
      });
      c.stroke();
    });
  }

  /** Um músico em silhueta, com os pés em (0,0). u: unidade (altura/9,5); b: posição em batidas; nod: 1 na batida. */
  drawMusician2D(c, key, u, b, nod, stop) {
    const line = (w, pts) => {
      c.lineWidth = w * u;
      c.beginPath();
      pts.forEach(([x, y], i) => (i ? c.lineTo(x * u, y * u) : c.moveTo(x * u, y * u)));
      c.stroke();
    };
    const circle = (x, y, r) => {
      c.beginPath();
      c.arc(x * u, y * u, r * u, 0, Math.PI * 2);
      c.fill();
    };
    const ell = (x, y, rx, ry, rot = 0) => {
      c.beginPath();
      c.ellipse(x * u, y * u, rx * u, ry * u, rot, 0, Math.PI * 2);
      c.fill();
    };
    const sway = stop ? 0 : Math.sin(b * Math.PI) * 0.15;
    const seated = key === 'drums';
    const hip = seated ? -3.2 : -4.5;
    const dip = nod * 0.15;
    if (key === 'drums') {
      // bateria na frente do baterista: bumbo, tons e pratos
      const hit = stop ? 0 : Math.pow(1 - (b - Math.floor(b)), 3);
      const side = Math.floor(b) % 2;
      line(0.55, [[-0.9, hip - 3 + dip], [-1.6 - (side ? 0 : 0.4 * (1 - hit)), hip - 1.6], [-2.3, hip - 0.6 - (side ? 0 : 1 - hit)]]);
      line(0.55, [[0.9, hip - 3 + dip], [1.6 + (side ? 0.4 * (1 - hit) : 0), hip - 1.6], [2.3, hip - 0.6 - (side ? 1 - hit : 0)]]);
      c.beginPath();
      c.moveTo(-1.05 * u, (hip - 3 + dip) * u);
      c.lineTo(1.05 * u, (hip - 3 + dip) * u);
      c.lineTo(0.75 * u, hip * u);
      c.lineTo(-0.75 * u, hip * u);
      c.closePath();
      c.fill();
      circle(nod * 0.1, hip - 4 + dip, 0.65);
      circle(0, -1.8, 1.8);
      ell(-1.7, -3.6, 0.9, 0.35);
      ell(1.8, -2.9, 1.0, 0.4);
      ell(-2.8, -6.2, 1.4, 0.18, 0.2);
      ell(2.9, -5.6, 1.5, 0.18, -0.2);
      line(0.12, [[-2.8, -6.2], [-2.8, 0]]);
      line(0.12, [[2.9, -5.6], [2.9, 0]]);
      return;
    }
    // pernas, tronco e cabeça
    line(0.8, [[-0.5, hip], [-0.65, 0]]);
    line(0.8, [[0.5, hip], [0.65, 0]]);
    c.save();
    c.translate(0, dip * u);
    c.rotate(sway * 0.3);
    c.beginPath();
    c.moveTo(-1.05 * u, -7.6 * u);
    c.lineTo(1.05 * u, -7.6 * u);
    c.lineTo(0.75 * u, hip * u);
    c.lineTo(-0.75 * u, hip * u);
    c.closePath();
    c.fill();
    circle(nod * 0.12, -8.6 + nod * 0.15, 0.68);
    const strum = stop ? 0 : Math.sin(b * Math.PI * (key === 'bass' ? 2 : 4));
    if (key === 'guitar' || key === 'bass') {
      const len = key === 'bass' ? 5 : 3.8;
      ell(-0.4, -5.2, 1.25, 0.95, 0.4);
      line(0.32, [[0.4, -5.6], [0.4 + len * 0.92, -5.6 - len * 0.42]]);
      line(0.5, [[-1.05, -7.4], [-1.4, -5.9], [-0.5, -5.4 + strum * 0.35]]);
      line(0.5, [[1.05, -7.4], [2.1, -6.5], [2.9, -6.6]]);
    } else if (key === 'singer') {
      const raise = stop ? 0 : Math.max(0, Math.sin(((b % 16) / 16) * Math.PI) * 1.6 - 0.6);
      line(0.5, [[-1.05, -7.4], [-1.6, -6.2], [-0.45, -8.1]]);
      line(0.5, [[1.05, -7.4], [1.5 + raise * 0.6, -6 - raise * 2.6], [1.8 + raise * 0.4, -4.6 - raise * 5.2]]);
    } else if (key === 'keys') {
      const run = stop ? 0 : Math.sin(b * Math.PI) * 0.6;
      line(0.5, [[-1.05, -7.4], [-1.3, -6], [-1 + run, -5.3]]);
      line(0.5, [[1.05, -7.4], [1.3, -6], [1 + run, -5.3]]);
    }
    c.restore();
    if (key === 'keys') {
      c.fillRect(-2.8 * u, -5.3 * u, 5.6 * u, 0.45 * u);
      line(0.18, [[-1.6, -5], [1.6, 0]]);
      line(0.18, [[1.6, -5], [-1.6, 0]]);
    }
  }

  drawParticles(c, dt) {
    const d = dt || 0.016;
    c.globalCompositeOperation = 'lighter';
    c.lineCap = 'round';
    for (const p of this.particles) {
      p.life += d;
      p.x += p.vx * d;
      p.y += p.vy * d;
      p.vy += 900 * d;
      const k = 1 - p.life / p.max;
      if (k <= 0) continue;
      c.globalAlpha = k;
      c.strokeStyle = p.color;
      c.lineWidth = p.size * (0.5 + 0.5 * k);
      c.beginPath();
      c.moveTo(p.x - p.vx * 0.022, p.y - p.vy * 0.022);
      c.lineTo(p.x, p.y);
      c.stroke();
      if (p.glow) {
        const s = p.size * 4;
        c.globalAlpha = k * 0.6;
        c.drawImage(glowSprite(p.color), p.x - s, p.y - s, s * 2, s * 2);
      }
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    this.particles = this.particles.filter((p) => p.life < p.max);
    if (this.particles.length > 400) this.particles.splice(0, this.particles.length - 400);
  }

  /** Onde termina, embaixo, o cartão de mini-pista mais baixo que cruza a faixa [x0, x1] (0 se nenhum). */
  belowMinis(x0, x1) {
    let y = 0;
    for (const m of this.minis) {
      const L = this.miniLabelRect(m);
      if (L.x < x1 && L.x + L.w > x0) y = Math.max(y, L.y + L.h + 12);
    }
    return y;
  }

  miniLabelRect(m) {
    const v = m.view;
    const w = Math.max(90, Math.min(m.slotW - 10, 168));
    const h = this.bands ? 80 : 64;
    return { x: v.cx - w / 2, y: project(v, BOTTOM_D).y + v.laneW * 0.12 + 8, w, h };
  }

  drawMiniLabel(c, m) {
    const { op, view: v } = m;
    const band = this.bands && BAND_COLORS[op.team];
    const R = this.miniLabelRect(m);
    c.globalAlpha = op.el ? 0.55 : 1;
    glass(c, R.x, R.y, R.w, R.h, 10, band || null, 0.6);
    c.textAlign = 'center';
    let y = R.y + 16;
    if (band) {
      c.font = font(700, 10);
      c.fillStyle = op.mate ? '#f5e8ff' : '#c9bcd9';
      c.fillText(op.mate ? 'SUA BANDA' : 'RIVAL', v.cx, y);
      y += 15;
    }
    c.font = font(700, 13);
    c.fillStyle = op.color;
    c.fillText(fit(c, op.name, R.w - 16), v.cx, y);
    c.font = font(700, 18);
    c.fillStyle = '#f5f3ff';
    c.fillText(op.score.toLocaleString('pt-BR'), v.cx, y + 19);
    c.font = font(600, 11);
    c.fillStyle = op.pa ? '#e879f9' : MULT_COLORS[Math.min(4, op.mult)] || '#e5e7eb';
    const inst = this.multiPart ? `${PART_LABEL[op.instrument] || ''} ` : '';
    // cartão estreito (muita gente na sala): linha mais curta para não invadir o vizinho
    const info = R.w < 130 ? `x${op.mult} · ${inst || DIFFS[op.difficulty].label}` : `x${op.mult} · combo ${op.combo} · ${inst}${DIFFS[op.difficulty].label}`;
    c.fillText(fit(c, info, R.w - 12), v.cx, y + 33);
    // plateia
    const bw = R.w - 24;
    rr(c, v.cx - bw / 2, R.y + R.h - 10, bw, 4, 2);
    c.fillStyle = 'rgba(255,255,255,0.12)';
    c.fill();
    if (op.rock > 0) {
      rr(c, v.cx - bw / 2, R.y + R.h - 10, Math.max(4, bw * op.rock), 4, 2);
      c.fillStyle = op.rock > 0.6 ? '#22c55e' : op.rock > 0.3 ? '#facc15' : '#ef4444';
      c.fill();
    }
    c.globalAlpha = 1;
    if (op.el) {
      c.textAlign = 'center';
      text3D(c, '☠ ELIMINADO', v.cx, (v.topY + v.strikeY) / 2, 18, '#f87171', { depth: 2, family: DISPLAY });
    }
  }

  drawHud(c, t, now) {
    const { W, H } = this;
    const v = this.view;
    const n = this.narrow;
    const mult = this.multiplier();
    const multCol = this.powerActive ? '#f0abfc' : MULT_COLORS[Math.min(4, mult)];
    if (mult > (this._lastMult || 1)) this.multBumpAt = now;
    this._lastMult = mult;

    // cartão da música: título, artista e progresso
    const sub = `${this.song.artist}${this.song.artist ? ' · ' : ''}${this.multiPart ? `${PART_LABEL[this.part] || ''} · ` : ''}${DIFFS[this.chart.diff].label}`;
    const tx = n ? 10 : 14;
    const ty = n ? 10 : 14;
    c.font = font(700, n ? 14 : 16);
    const tw0 = c.measureText(this.song.title).width;
    c.font = font(500, n ? 11 : 12.5);
    const tw1 = c.measureText(sub).width;
    const cw = Math.min(n ? W * 0.56 : Math.min(380, W * 0.3), Math.max(n ? 150 : 240, Math.max(tw0 + (n ? 24 : 96), tw1 + 24)));
    const chh = n ? 50 : 60;
    glass(c, tx, ty, cw, chh, n ? 10 : 12);
    c.textAlign = 'left';
    c.fillStyle = '#f5f3ff';
    c.font = font(700, n ? 14 : 16);
    c.fillText(fit(c, this.song.title, cw - (n ? 24 : 96)), tx + 12, ty + (n ? 19 : 23));
    c.fillStyle = '#a596b8';
    c.font = font(500, n ? 11 : 12.5);
    c.fillText(fit(c, sub, cw - 24), tx + 12, ty + (n ? 34 : 41));
    if (!n) {
      c.textAlign = 'right';
      c.font = font(600, 12);
      c.fillStyle = '#c4b5fd';
      c.fillText(`${mmss(t)} / ${mmss(this.song.duration)}`, tx + cw - 12, ty + 23);
    }
    const prog = Math.max(0, Math.min(1, t / this.song.duration));
    const px = tx + 12;
    const pw = cw - 24;
    const py = ty + chh - (n ? 9 : 11);
    rr(c, px, py, pw, 3, 1.5);
    c.fillStyle = 'rgba(255,255,255,0.1)';
    c.fill();
    if (prog > 0) {
      const pg = c.createLinearGradient(px, 0, px + pw, 0);
      pg.addColorStop(0, '#ff2e63');
      pg.addColorStop(1, '#a855f7');
      rr(c, px, py, Math.max(3, pw * prog), 3, 1.5);
      c.fillStyle = pg;
      c.fill();
      c.globalCompositeOperation = 'lighter';
      c.drawImage(glowSprite('#ff6b9a'), px + pw * prog - 9, py - 7, 18, 17);
      c.globalCompositeOperation = 'source-over';
    }

    // placar geral (online)
    const sbTop = ty + chh + (n ? 54 : 12);
    if (this.mode === 'online' && this.bands) this.drawBandBoard(c, tx, sbTop);
    else if (this.mode === 'online') {
      const rows = [{ name: this.me.name, color: this.me.color, score: Math.floor(this.score), el: this.eliminated, me: true }, ...this.opponents.map((o) => ({ name: o.name, color: o.color, score: o.score, el: o.el }))];
      rows.sort((a, b) => (a.el !== b.el ? (a.el ? 1 : -1) : b.score - a.score));
      rows.forEach((r, k) => (r.rank = k + 1));
      const maxRows = n ? 4 : H < 760 ? 5 : 8;
      if (rows.length > maxRows) {
        const mine = rows.find((r) => r.me);
        rows.splice(maxRows);
        if (!rows.includes(mine)) rows[maxRows - 1] = mine;
      }
      const rw = n ? Math.min(200, W * 0.5) : 232;
      const rh = n ? 21 : H < 760 ? 23 : 27;
      let y = sbTop;
      rows.forEach((r) => {
        glass(c, tx, y, rw, rh - 4, 8, r.me ? '#ff2e63' : null, 0.9);
        rr(c, tx + 6, y + 5, 3, rh - 14, 1.5);
        c.fillStyle = r.color;
        c.fill();
        c.font = font(700, n ? 11 : 13);
        c.textAlign = 'left';
        c.fillStyle = r.el ? '#6b6478' : '#f5f3ff';
        const by = y + (rh - 4) / 2 + (n ? 4 : 4.5);
        c.fillText(fit(c, `${r.rank}. ${r.el ? '☠ ' : ''}${r.name}`, rw - 96), tx + 16, by);
        c.textAlign = 'right';
        c.fillText(r.score.toLocaleString('pt-BR'), tx + rw - 10, by);
        y += rh;
      });
      this._boardBottom = y;
    }

    this._hudBottom = this.mode === 'online' ? this._boardBottom || sbTop : ty + chh + 44;

    // feed (ataques/eliminações), em cápsulas no canto de cima à direita
    c.textAlign = 'right';
    const meterW = n ? Math.min(cw, 160, W * 0.42) : cw;
    let fy = n ? 66 : 16;
    const feedMax = n ? W - 10 - (tx + meterW + 8) : W * 0.4;
    const feed = n ? this.feed.filter((f) => now - f.born <= 5000).slice(-2) : this.feed;
    for (const f of feed) {
      const age = now - f.born;
      if (age > 5000) continue;
      c.globalAlpha = Math.min(1, (5000 - age) / 800) * Math.min(1, age / 150);
      c.font = font(600, n ? 11 : 13);
      const fh = n ? 22 : 26;
      const w = Math.min(c.measureText(f.text).width + (n ? 20 : 24), feedMax);
      const fx = n ? W - 10 : W - 14;
      glass(c, fx - w, fy, w, fh, fh / 2, f.color, 0.45);
      c.fillStyle = f.color;
      c.fillText(fit(c, f.text, w - (n ? 20 : 24)), fx - (n ? 10 : 12), fy + fh * 0.67);
      fy += fh + 5;
    }
    c.globalAlpha = 1;

    const rail = v.laneW * 0.15;
    const boardL = v.cx - (v.width / 2) * 1.05 - rail;
    const boardR = v.cx + (v.width / 2) * 1.05 + rail;
    if (n) {
      // celular: pontos no canto de cima à direita, medidores embaixo do título
      const sw = Math.min(170, W * 0.4);
      const sx = W - 10 - sw;
      glass(c, sx, 10, sw, 50, 10, this.powerActive ? '#a855f7' : null, 0.7);
      c.textAlign = 'right';
      c.fillStyle = '#fff';
      c.font = font(700, 22);
      c.fillText(Math.floor(this.score).toLocaleString('pt-BR'), sx + sw - 12, 34);
      c.font = font(700, 12);
      c.fillStyle = multCol;
      c.fillText(`x${mult}  ·  combo ${this.combo}`, sx + sw - 12, 51);
      this.drawMeters(c, tx, ty + chh + 6, meterW, 38, true);
    } else {
      // placar à esquerda da pista
      const k = Math.max(0.78, Math.min(1, H / 900));
      const cw2 = Math.max(150, Math.min(210, (boardL - 36) / k));
      const ch2 = 146;
      const x2 = boardL - 22 - cw2 * k;
      const y2 = Math.min(Math.max(v.strikeY - 88 * k, this.belowMinis(x2, x2 + cw2 * k)), H - ch2 * k - 8);
      c.save();
      c.translate(x2, y2);
      c.scale(k, k);
      this.drawScoreCard(c, 0, 0, cw2, ch2, mult, multCol, now);
      c.restore();
      // medidores à direita
      const mw = 100;
      const mh = 168;
      const x3 = boardR + 22;
      const y3 = Math.min(Math.max(v.strikeY + 40 - mh * k, this.belowMinis(x3, x3 + mw * k) + 30 * k), H - mh * k - 8);
      c.save();
      c.translate(x3, y3);
      c.scale(k, k);
      this.drawMeters(c, 0, 0, mw, mh, false);
      c.restore();
    }

    // ataques recebidos
    const active = Object.entries(this.effects);
    if (active.length) {
      active.forEach(([k, e], idx) => {
        const info = ATTACK_INFO[k];
        const left = Math.max(0, (e.until - now) / 7000);
        const bw = Math.min(380, W - 24);
        const y = (n ? Math.max(H * 0.17, (this._hudBottom || 0) + 34) : 96) + idx * 52;
        const shake = left > 0.92 ? Math.sin(now * 0.08) * 4 * (left - 0.92) * 12 : 0;
        const x = W / 2 - bw / 2 + shake;
        glass(c, x, y - 25, bw, 44, 12, '#ff1744', 1);
        c.textAlign = 'center';
        c.font = font(700, n ? 15 : 17);
        c.fillStyle = '#fff';
        c.fillText(fit(c, `${info.icon} ${info.label.toUpperCase()}! — de ${e.from}`, bw - 24), W / 2 + shake, y + 1);
        rr(c, x + 14, y + 9, bw - 28, 3, 1.5);
        c.fillStyle = 'rgba(255,255,255,0.15)';
        c.fill();
        rr(c, x + 14, y + 9, Math.max(3, (bw - 28) * left), 3, 1.5);
        c.fillStyle = '#ffccd5';
        c.fill();
      });
    }
  }

  /** Cartão com pontos, multiplicador (mostrador) e combo. */
  drawScoreCard(c, x, y, w, h, mult, multCol, now) {
    glass(c, x, y, w, h, 14, this.powerActive ? '#a855f7' : null, 0.8);
    c.textAlign = 'left';
    c.font = font(600, 10.5);
    c.fillStyle = '#a596b8';
    c.fillText('PONTOS', x + 14, y + 22);
    const txt = Math.floor(this.score).toLocaleString('pt-BR');
    let size = 34;
    c.font = font(700, size);
    const tw = c.measureText(txt).width;
    if (tw > w - 28) size = Math.floor((size * (w - 28)) / tw);
    c.textAlign = 'right';
    c.font = font(700, size);
    c.shadowColor = this.powerActive ? 'rgba(232,121,249,0.7)' : 'rgba(255,46,99,0.6)';
    c.shadowBlur = 14;
    c.fillStyle = '#ffffff';
    c.fillText(txt, x + w - 14, y + 58);
    c.shadowBlur = 0;
    c.shadowColor = 'transparent';
    c.fillStyle = 'rgba(255,255,255,0.08)';
    c.fillRect(x + 14, y + 72, w - 28, 1);
    const R = 30;
    const oy = y + 72 + (h - 72) / 2;
    this.drawDial(c, x + 14 + R, oy, R, mult, multCol, now);
    c.textAlign = 'right';
    c.font = font(600, 10.5);
    c.fillStyle = '#a596b8';
    c.fillText('COMBO', x + w - 14, oy - 8);
    c.font = font(700, 24);
    c.fillStyle = '#f5f3ff';
    c.fillText(String(this.combo), x + w - 14, oy + 18);
  }

  /** Mostrador do multiplicador: disco com relevo, 10 segmentos acesos pelo combo e o xN no meio. */
  drawDial(c, ox, oy, R, mult, multCol, now) {
    const bump = this.multBumpAt ? Math.max(0, 1 - (now - this.multBumpAt) / 400) : 0;
    let g = c.createRadialGradient(ox - R * 0.3, oy - R * 0.4, 2, ox, oy, R);
    g.addColorStop(0, '#3d2e52');
    g.addColorStop(1, '#0a0612');
    c.fillStyle = g;
    c.beginPath();
    c.arc(ox, oy, R, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.14)';
    c.lineWidth = 1;
    c.stroke();
    const filled = Math.min(4, Math.floor(this.combo / 10) + 1) >= 4 ? 10 : this.combo % 10;
    c.lineCap = 'butt';
    c.lineWidth = 5;
    for (let k = 0; k < 10; k++) {
      const a0 = -Math.PI / 2 + (k / 10) * Math.PI * 2 + 0.06;
      const a1 = a0 + (Math.PI * 2) / 10 - 0.12;
      const on = k < filled;
      if (on) {
        c.strokeStyle = rgba(multCol, 0.25);
        c.lineWidth = 10;
        c.beginPath();
        c.arc(ox, oy, R - 5, a0, a1);
        c.stroke();
        c.lineWidth = 5;
      }
      c.strokeStyle = on ? multCol : 'rgba(255,255,255,0.1)';
      c.beginPath();
      c.arc(ox, oy, R - 5, a0, a1);
      c.stroke();
    }
    g = c.createRadialGradient(ox - R * 0.2, oy - R * 0.3, 1, ox, oy, R * 0.7);
    g.addColorStop(0, '#2c2039');
    g.addColorStop(1, '#07040b');
    c.fillStyle = g;
    c.beginPath();
    c.arc(ox, oy, R * 0.66, 0, Math.PI * 2);
    c.fill();
    if (bump > 0) {
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = bump * 0.8;
      c.drawImage(glowSprite(multCol), ox - R * 2, oy - R * 2, R * 4, R * 4);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
    }
    const sc = 1 + 0.25 * Math.sin(bump * Math.PI);
    c.save();
    c.translate(ox, oy + 7);
    c.scale(sc, sc);
    c.textAlign = 'center';
    text3D(c, `x${mult}`, 0, 0, 21, multCol, { depth: 3, glow: 10 });
    c.restore();
  }

  /** Banda contra banda: cabo de guerra e o placar de cada banda com os integrantes (no celular e em telas baixas, só os totais). */
  drawBandBoard(c, x, top) {
    const { W, H } = this;
    const n = this.narrow;
    const compact = n || H < 760;
    const my = this.bands.myTeam;
    const teams = my === 'B' ? ['B', 'A'] : ['A', 'B']; // a sua banda primeiro
    const rows = { A: [], B: [] };
    rows[my]?.push({ name: this.me.name, color: this.me.color, score: Math.floor(this.score), el: this.eliminated, me: true });
    for (const o of this.opponents) rows[o.team]?.push({ name: o.name, color: o.color, score: o.score, el: o.el });
    const total = (t) => rows[t].reduce((a, r) => a + r.score, 0);
    const name = (t) => this.bands.names?.[t] || `Banda ${t}`;

    // cabo de guerra: no topo, no meio (no celular, em cima do placar das bandas)
    const ta = total('A');
    const tb = total('B');
    const share = ta + tb > 0 ? ta / (ta + tb) : 0.5;
    const rw = n ? Math.min(W * 0.56, 300) : 242;
    const bw = n ? rw - 24 : Math.min(W * 0.4, 520);
    const x0 = n ? x + 12 : W / 2 - bw / 2;
    const y0 = n ? top + 12 : 18;
    if (n) glass(c, x, top, rw, 30, 10);
    else glass(c, x0 - 12, y0 - 9, bw + 24, 52, 14);
    c.save();
    rr(c, x0, y0, bw, 8, 4);
    c.clip();
    let g = c.createLinearGradient(0, y0, 0, y0 + 8);
    g.addColorStop(0, shade(BAND_COLORS.A, 0.35));
    g.addColorStop(1, shade(BAND_COLORS.A, -0.2));
    c.fillStyle = g;
    c.fillRect(x0, y0, bw * share, 8);
    g = c.createLinearGradient(0, y0, 0, y0 + 8);
    g.addColorStop(0, shade(BAND_COLORS.B, 0.35));
    g.addColorStop(1, shade(BAND_COLORS.B, -0.2));
    c.fillStyle = g;
    c.fillRect(x0 + bw * share, y0, bw * (1 - share), 8);
    c.restore();
    c.globalCompositeOperation = 'lighter';
    c.drawImage(glowSprite('#ffffff'), x0 + bw * share - 13, y0 - 9, 26, 26);
    c.globalCompositeOperation = 'source-over';
    rr(c, x0 + bw * share - 2, y0 - 5, 4, 18, 2);
    c.fillStyle = '#fff';
    c.fill();
    if (!n) {
      c.font = font(700, 13);
      c.textAlign = 'left';
      c.fillStyle = '#ffd0d6';
      c.fillText(`${name('A')} ${ta.toLocaleString('pt-BR')}`, x0, y0 + 29);
      c.textAlign = 'right';
      c.fillStyle = '#cfe2ff';
      c.fillText(`${tb.toLocaleString('pt-BR')} ${name('B')}`, x0 + bw, y0 + 29);
    }

    // placar das bandas
    let y = n ? top + 36 : top;
    for (const t of teams) {
      if (!rows[t].length) continue;
      const list = compact ? [] : rows[t].sort((a, b) => b.score - a.score);
      const head = n ? 24 : 26;
      const ch = head + (list.length ? list.length * 16 + 6 : 0);
      glass(c, x, y, rw, ch, n ? 8 : 10, BAND_COLORS[t], t === my ? 1 : 0.55);
      c.font = font(700, n ? 12 : 14);
      c.textAlign = 'left';
      c.fillStyle = '#fff';
      const hy = y + head / 2 + (n ? 4 : 5);
      c.fillText(fit(c, `${name(t)}${t === my ? ' (sua)' : ''}`, rw - 90), x + 12, hy);
      c.textAlign = 'right';
      c.fillText(total(t).toLocaleString('pt-BR'), x + rw - 12, hy);
      let ry = y + head + 12;
      for (const r of list) {
        c.font = font(r.me ? 700 : 500, 12);
        c.textAlign = 'left';
        c.fillStyle = r.el ? '#6b6478' : r.me ? '#fff' : '#d8cfe6';
        c.fillText(fit(c, `${r.el ? '☠ ' : ''}${r.name}`, rw - 100), x + 18, ry);
        c.textAlign = 'right';
        c.fillText(r.score.toLocaleString('pt-BR'), x + rw - 12, ry);
        ry += 16;
      }
      y += ch + (n ? 5 : 8);
    }
    this._boardBottom = y;
  }

  drawMeters(c, x, y, w, h, horizontal) {
    const rockCol = this.rock > 0.6 ? '#22c55e' : this.rock > 0.3 ? '#facc15' : '#ef4444';
    const ready = this.power >= 0.5 && !this.powerActive && this.canPlay();
    const pulse = ready ? 0.6 + 0.4 * Math.sin(performance.now() * 0.012) : 1;
    const keyName = this.settings.powerKey === 'Space' ? 'ESPAÇO' : this.settings.powerKey.replace(/^Key|^Digit/, '');
    if (horizontal) {
      glass(c, x, y, w, h, 10);
      const lw = 56;
      const bx = x + 10 + lw;
      const bw = w - 20 - lw;
      c.textAlign = 'left';
      c.font = font(600, 9.5);
      c.fillStyle = '#a596b8';
      c.fillText('PLATEIA', x + 10, y + 15);
      c.fillStyle = ready ? `rgba(232,121,249,${pulse})` : '#a596b8';
      c.fillText(ready ? 'PODER ⚡' : 'PODER', x + 10, y + 30);
      this.pill(c, bx, y + 9, bw, 7, this.rock, rockCol);
      this.pill(c, bx, y + 24, bw, 7, this.power, this.powerActive ? '#f0abfc' : `rgba(168,85,247,${pulse})`, 0.5);
      return;
    }
    glass(c, x, y, w, h, 14, this.powerActive ? '#a855f7' : null, 0.7);
    const th = h - 44;
    const ty = y + 14;
    // plateia
    const rx = x + 22;
    const rw = 18;
    const g = c.createLinearGradient(0, ty + th, 0, ty);
    g.addColorStop(0, '#ef4444');
    g.addColorStop(0.45, '#facc15');
    g.addColorStop(1, '#22c55e');
    this.tube(c, rx, ty, rw, th, 1, g, 0.22);
    this.tube(c, rx, ty, rw, th, this.rock, g, 1);
    const ry = ty + th * (1 - this.rock);
    c.globalCompositeOperation = 'lighter';
    c.drawImage(glowSprite(rockCol), rx - 14, ry - 10, rw + 28, 20);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#fff';
    c.beginPath();
    c.moveTo(rx - 9, ry);
    c.lineTo(rx - 2, ry - 5);
    c.lineTo(rx - 2, ry + 5);
    c.fill();
    // poder vilão
    const pw = 16;
    const px = x + w - 22 - pw;
    let pg;
    if (this.powerActive) {
      pg = c.createLinearGradient(0, ty + th, 0, ty);
      pg.addColorStop(0, '#c026d3');
      pg.addColorStop(1, '#f5d0fe');
    } else {
      pg = c.createLinearGradient(0, ty + th, 0, ty);
      pg.addColorStop(0, `rgba(109,40,217,${pulse})`);
      pg.addColorStop(1, `rgba(192,132,252,${pulse})`);
    }
    if (ready || this.powerActive) {
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = this.powerActive ? 0.7 : 0.45 * pulse;
      c.drawImage(glowSprite('#a855f7'), px - 22, ty + th * (1 - this.power) - 20, pw + 44, th * this.power + 40);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
    }
    this.tube(c, px, ty, pw, th, this.power, pg, 1);
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.fillRect(px - 4, ty + th / 2 - 0.5, pw + 8, 1.5);
    // rótulos
    c.textAlign = 'center';
    c.font = font(600, 9.5);
    c.fillStyle = '#a596b8';
    c.fillText('PLATEIA', rx + rw / 2, y + h - 13);
    c.fillStyle = this.powerActive ? '#f0abfc' : ready ? `rgba(232,121,249,${pulse})` : '#a596b8';
    c.fillText('PODER', px + pw / 2, y + h - 13);
    if (ready) {
      c.font = font(700, 12);
      const kw = c.measureText(`${keyName}!`).width + 20;
      glass(c, x + w / 2 - kw / 2, y - 30, kw, 22, 11, '#a855f7', pulse);
      c.fillStyle = `rgba(245,208,254,${0.7 + 0.3 * pulse})`;
      c.fillText(`${keyName}!`, x + w / 2, y - 15);
    }
  }

  /** Barra horizontal arredondada (medidores do celular). */
  pill(c, x, y, w, h, frac, fill, mark) {
    rr(c, x, y, w, h, h / 2);
    c.fillStyle = 'rgba(0,0,0,0.45)';
    c.fill();
    if (frac > 0) {
      rr(c, x, y, Math.max(h, w * frac), h, h / 2);
      c.fillStyle = fill;
      c.fill();
      rr(c, x + 2, y + 1, Math.max(0, w * frac - 4), h * 0.35, h * 0.2);
      c.fillStyle = 'rgba(255,255,255,0.3)';
      c.fill();
    }
    if (mark) {
      c.fillStyle = 'rgba(255,255,255,0.6)';
      c.fillRect(x + w * mark - 0.5, y - 2, 1, h + 4);
    }
  }

  /** Tubo de vidro vertical, cheio de baixo para cima até frac. */
  tube(c, x, y, w, h, frac, fill, alpha) {
    if (alpha === 1) {
      rr(c, x, y, w, h, w / 2);
      c.fillStyle = 'rgba(0,0,0,0.5)';
      c.fill();
    }
    const fh = h * Math.max(0, Math.min(1, frac));
    if (fh > 0.5) {
      c.save();
      rr(c, x, y, w, h, w / 2);
      c.clip();
      c.globalAlpha = alpha;
      c.fillStyle = fill;
      c.fillRect(x, y + h - fh, w, fh);
      c.globalAlpha = 1;
      if (alpha === 1) {
        const gl = c.createLinearGradient(x, 0, x + w, 0);
        gl.addColorStop(0, 'rgba(255,255,255,0.05)');
        gl.addColorStop(0.3, 'rgba(255,255,255,0.4)');
        gl.addColorStop(0.55, 'rgba(255,255,255,0)');
        gl.addColorStop(1, 'rgba(0,0,0,0.3)');
        c.fillStyle = gl;
        c.fillRect(x, y + h - fh, w, fh);
      }
      c.restore();
    }
    if (alpha === 1) {
      rr(c, x, y, w, h, w / 2);
      c.strokeStyle = 'rgba(255,255,255,0.16)';
      c.lineWidth = 1;
      c.stroke();
    }
  }

  drawPopups(c, now) {
    const v = this.view;
    c.textAlign = 'center';
    for (const p of this.popups) {
      const age = (now - p.born) / 1000;
      const dur = p.big ? 1.3 : 0.5;
      if (age > dur) continue;
      const k = age / dur;
      const y = p.big ? v.strikeY - (v.strikeY - v.topY) * 0.45 - k * 30 : v.strikeY - v.laneW * 1.3 - k * 26;
      // entra estourando (passa um pouco do tamanho e volta)
      const e = Math.min(1, age / 0.14);
      const pop = e < 1 ? 0.55 + 0.6 * Math.sin(e * Math.PI * 0.75) : 1;
      const s = (p.big ? 30 : 25) * p.scale * pop;
      c.globalAlpha = k < 0.65 ? 1 : 1 - (k - 0.65) / 0.35;
      text3D(c, p.text, v.cx, y, s, p.color, { depth: p.big ? 5 : 3, glow: p.big ? 20 : 12 });
    }
    c.globalAlpha = 1;
    this.popups = this.popups.filter((p) => (now - p.born) / 1000 < (p.big ? 1.3 : 0.5));
  }

  drawOverlayText(c, t, now) {
    const { W, H } = this;
    c.textAlign = 'center';
    if (t < 0.6) {
      const txt = t < 0 ? String(Math.min(9, Math.ceil(-t))) : 'VAI!';
      const frac = t < 0 ? 1 - (-t % 1) : t / 0.6;
      c.globalAlpha = t < 0 ? Math.min(1, 0.3 + frac * 3) : 1 - frac;
      text3D(c, txt, W / 2, H * 0.45, Math.round(110 + frac * 40), '#ff2e63', { depth: 8, glow: 34, family: DISPLAY });
      c.globalAlpha = 1;
      if (t < -0.2) {
        c.font = font(600, this.narrow ? 13 : 15);
        const keys = this.settings.keys.slice(0, this.L).map((k) => k.replace(/^Key|^Digit/, '')).join('  ');
        const hint = `Teclas: ${keys}   ·   Poder Vilão: ${this.settings.powerKey === 'Space' ? 'Espaço' : this.settings.powerKey}`;
        const hw = Math.min(W - 24, c.measureText(hint).width + 36);
        glass(c, W / 2 - hw / 2, H * 0.45 + 32, hw, 34, 17);
        c.fillStyle = '#d8ccf5';
        c.fillText(fit(c, hint, hw - 24), W / 2, H * 0.45 + 54);
      }
    }
    if (this.eliminated) {
      text3D(c, 'ELIMINADO', W / 2, H * 0.42, this.narrow ? 48 : 64, '#f87171', { depth: 6, glow: 24, family: DISPLAY });
      c.font = font(600, this.narrow ? 13 : 16);
      const msg = 'A plateia te expulsou do palco. Assista seus rivais até o fim.';
      const mw = Math.min(W - 24, c.measureText(msg).width + 36);
      glass(c, W / 2 - mw / 2, H * 0.42 + 18, mw, 34, 17, '#ef4444', 0.6);
      c.fillStyle = '#fecaca';
      c.fillText(fit(c, msg, mw - 24), W / 2, H * 0.42 + 40);
    }
    if (this.failed) {
      text3D(c, 'VOCÊ FOI VAIADO!', W / 2, H * 0.42, this.narrow ? 40 : 64, '#f87171', { depth: 6, glow: 24, family: DISPLAY });
    }
    if (this.finished && this.mode === 'online' && !this.failed) {
      const bw = Math.min(620, W - 24);
      glass(c, W / 2 - bw / 2, H * 0.4 - 38, bw, 60, 16);
      c.font = font(700, this.narrow ? 16 : 22);
      c.fillStyle = '#f5f3ff';
      const dots = '.'.repeat(1 + (Math.floor(now / 400) % 3));
      c.fillText(fit(c, `Fim da música! Esperando os outros vilões${dots}`, bw - 24), W / 2, H * 0.4);
    }
  }
}
