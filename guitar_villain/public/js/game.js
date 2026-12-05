// Guitar Villain — partida: entrada, julgamento das notas, pontuação, Poder Vilão, ataques e desenho da tela.
import { LANE_COLORS, makeView, drawHighway, laneX, project, rgba } from './highway.js';
import { DIFFS, PART_LABEL, partsOf } from './chart.js';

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
    this.layout();
    this.running = true;
    this.raf = requestAnimationFrame(this._loop);
  }

  destroy() {
    this.running = false;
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
    const strikeY = H * (this.narrow ? 0.84 : 0.86);
    const topY = H * (this.narrow ? 0.2 : 0.07);
    this.view = makeView(W / 2, topY, strikeY, width, L);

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
          this.minis.push({ op, view: makeView(cx, H * 0.3, H * 0.64, mw, op.chart.lanes, 2.0) });
        });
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
    this.flash[n.lane] = performance.now();
    this.burst(n.lane, j === 'perfect' ? 18 : 11);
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
      const sp = 180 + Math.random() * 420;
      this.particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.35 + Math.random() * 0.35,
        color: Math.random() < 0.4 ? '#ffffff' : LANE_COLORS[lane], size: 2 + Math.random() * 3.5,
      });
    }
  }

  spark(lane) {
    const x = laneX(this.view, lane, 1, !!this.effects.espelho);
    this.particles.push({ x: x + (Math.random() - 0.5) * 16, y: this.view.strikeY, vx: (Math.random() - 0.5) * 120, vy: -150 - Math.random() * 250, life: 0, max: 0.3, color: LANE_COLORS[lane], size: 2 + Math.random() * 2 });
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
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawBackground(c, t, now);

    let look = 1.7 / this.settings.speed;
    if (this.effects.turbo) look *= 0.55;

    // mini-pistas dos rivais
    for (const m of this.minis) {
      const op = m.op;
      c.globalAlpha = op.el ? 0.35 : 1;
      drawHighway(c, m.view, {
        t, look: 1.7, chart: op.chart, states: op.states, beatDur: this.song.beatDur, beats: this.song.beats, flash: op.flash,
        powerActive: op.pa, mini: true, now,
      });
      c.globalAlpha = 1;
      this.drawMiniLabel(c, m);
    }

    // sua pista
    c.save();
    if (this.effects.tremor) {
      c.translate(Math.sin(now * 0.05) * 9, Math.cos(now * 0.037) * 6);
      c.translate(W / 2, H / 2);
      c.rotate(Math.sin(now * 0.004) * 0.03);
      c.translate(-W / 2, -H / 2);
    }
    drawHighway(c, this.view, {
      t, look, chart: this.chart, states: this.states, beatDur: this.song.beatDur, beats: this.song.beats, pressed: this.pressed,
      flash: this.flash, holding: this.holding, mirror: !!this.effects.espelho, fog: !!this.effects.nevoa,
      powerActive: this.powerActive, now, broken: this.broken,
    });
    this.drawParticles(c, dt);
    if (this.eliminated) {
      const v = this.view;
      const pb = project(v, -0.05);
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

  drawBackground(c, t, now) {
    const { W, H } = this;
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#06030b');
    g.addColorStop(1, this.powerActive ? '#26093f' : '#140a1d');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    const phase = t > 0 ? this.beatPhase(t) : 1;
    const pulse = Math.exp(-phase * 4);
    const cols = ['#ff2e63', '#a855f7', '#ff2e63', '#7c3aed', '#f43f5e', '#a855f7'];
    c.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 6; k++) {
      const x0 = (W * (k + 0.5)) / 6;
      const ang = Math.sin(now * 0.00035 + k * 1.9) * 0.45;
      const len = H * 1.15;
      const spread = W * 0.07;
      const x1 = x0 + Math.sin(ang) * len;
      const y1 = Math.cos(ang) * len;
      const grad = c.createLinearGradient(x0, 0, x1, y1);
      grad.addColorStop(0, rgba(cols[k], 0.1 + 0.12 * pulse));
      grad.addColorStop(1, rgba(cols[k], 0));
      c.fillStyle = grad;
      c.beginPath();
      c.moveTo(x0 - 6, -10);
      c.lineTo(x1 - spread, y1);
      c.lineTo(x1 + spread, y1);
      c.lineTo(x0 + 6, -10);
      c.closePath();
      c.fill();
    }
    c.globalCompositeOperation = 'source-over';
    const vg = c.createRadialGradient(W / 2, H * 0.55, H * 0.2, W / 2, H * 0.55, H * 0.95);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    c.fillStyle = vg;
    c.fillRect(0, 0, W, H);
  }

  drawParticles(c, dt) {
    c.globalCompositeOperation = 'lighter';
    for (const p of this.particles) {
      p.life += dt || 0.016;
      p.x += p.vx * (dt || 0.016);
      p.y += p.vy * (dt || 0.016);
      p.vy += 900 * (dt || 0.016);
      const k = 1 - p.life / p.max;
      if (k <= 0) continue;
      c.fillStyle = p.color;
      c.globalAlpha = k;
      c.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    this.particles = this.particles.filter((p) => p.life < p.max);
    if (this.particles.length > 400) this.particles.splice(0, this.particles.length - 400);
  }

  drawMiniLabel(c, m) {
    const { op, view: v } = m;
    const y = v.strikeY + 34;
    c.textAlign = 'center';
    if (this.bands && BAND_COLORS[op.team]) {
      // faixa da cor da banda em cima do nome
      c.fillStyle = BAND_COLORS[op.team];
      c.fillRect(v.cx - 28, y - 30, 56, 4);
      c.font = '600 11px "Chakra Petch", system-ui, sans-serif';
      c.fillStyle = op.mate ? '#e9d5ff' : '#a596b8';
      c.fillText(op.mate ? 'SUA BANDA' : 'RIVAL', v.cx, y - 16);
    }
    c.fillStyle = op.color;
    c.font = '700 15px "Chakra Petch", system-ui, sans-serif';
    c.fillText(op.name, v.cx, y);
    c.fillStyle = '#f5f3ff';
    c.font = '700 20px "Chakra Petch", system-ui, sans-serif';
    c.fillText(op.score.toLocaleString('pt-BR'), v.cx, y + 22);
    c.font = '600 12px "Chakra Petch", system-ui, sans-serif';
    c.fillStyle = op.pa ? '#e879f9' : MULT_COLORS[Math.min(4, op.mult)] || '#e5e7eb';
    const inst = this.multiPart ? `${PART_LABEL[op.instrument] || ''} ` : '';
    // mini-pista estreita (muita gente na sala): linha mais curta para não invadir a vizinha
    c.fillText(v.width < 130 ? `x${op.mult} · ${inst || DIFFS[op.difficulty].label}` : `x${op.mult} · combo ${op.combo} · ${inst}${DIFFS[op.difficulty].label}`, v.cx, y + 40);
    // plateia
    const bw = v.width * 0.9;
    c.fillStyle = 'rgba(255,255,255,0.12)';
    c.fillRect(v.cx - bw / 2, y + 48, bw, 5);
    c.fillStyle = op.rock > 0.6 ? '#22c55e' : op.rock > 0.3 ? '#facc15' : '#ef4444';
    c.fillRect(v.cx - bw / 2, y + 48, bw * op.rock, 5);
    if (op.el) {
      c.font = '700 18px "Metal Mania", "Chakra Petch", sans-serif';
      c.fillStyle = '#f87171';
      c.fillText('☠ ELIMINADO', v.cx, (v.topY + v.strikeY) / 2);
    }
  }

  drawHud(c, t, now) {
    const { W, H } = this;
    const v = this.view;
    const font = (w, s) => `${w} ${s}px "Chakra Petch", system-ui, sans-serif`;
    const mult = this.multiplier();
    const multCol = this.powerActive ? '#f0abfc' : MULT_COLORS[Math.min(4, mult)];

    // barra de progresso
    c.fillStyle = 'rgba(255,255,255,0.08)';
    c.fillRect(0, 0, W, 4);
    c.fillStyle = '#ff2e63';
    c.fillRect(0, 0, W * Math.max(0, Math.min(1, t / this.song.duration)), 4);

    // título
    c.textAlign = 'left';
    c.fillStyle = '#f5f3ff';
    c.font = font(700, 16);
    c.fillText(this.song.title, 16, 28);
    c.fillStyle = '#a596b8';
    c.font = font(500, 13);
    c.fillText(`${this.song.artist}${this.song.artist ? ' · ' : ''}${this.multiPart ? `${PART_LABEL[this.part] || ''} · ` : ''}${DIFFS[this.chart.diff].label}`, 16, 46);

    // placar geral (online)
    if (this.mode === 'online' && this.bands) this.drawBandBoard(c, font);
    else if (this.mode === 'online') {
      const rows = [{ name: this.me.name, color: this.me.color, score: Math.floor(this.score), el: this.eliminated, me: true }, ...this.opponents.map((o) => ({ name: o.name, color: o.color, score: o.score, el: o.el }))];
      rows.sort((a, b) => (a.el !== b.el ? (a.el ? 1 : -1) : b.score - a.score));
      let y = 76;
      rows.forEach((r, k) => {
        c.fillStyle = r.me ? 'rgba(255,46,99,0.18)' : 'rgba(255,255,255,0.05)';
        c.fillRect(12, y - 15, 210, 21);
        c.fillStyle = r.color;
        c.fillRect(12, y - 15, 4, 21);
        c.font = font(700, 13);
        c.fillStyle = r.el ? '#6b6478' : '#f5f3ff';
        c.fillText(`${k + 1}. ${r.el ? '☠ ' : ''}${r.name}`, 22, y);
        c.textAlign = 'right';
        c.fillText(r.score.toLocaleString('pt-BR'), 216, y);
        c.textAlign = 'left';
        y += 24;
      });
    }

    // feed (ataques/eliminações)
    c.textAlign = 'right';
    let fy = 30;
    for (const f of this.feed) {
      const age = now - f.born;
      if (age > 5000) continue;
      c.globalAlpha = Math.min(1, (5000 - age) / 800);
      c.font = font(600, 14);
      c.fillStyle = f.color;
      c.fillText(f.text, W - 16, fy);
      fy += 22;
    }
    c.globalAlpha = 1;

    const left = v.cx - v.width / 2;
    const right = v.cx + v.width / 2;
    if (this.narrow) {
      // HUD compacto no topo (celular)
      c.textAlign = 'right';
      c.fillStyle = '#fff';
      c.font = font(700, 24);
      c.fillText(Math.floor(this.score).toLocaleString('pt-BR'), W - 16, 32);
      c.fillStyle = multCol;
      c.font = font(700, 18);
      c.fillText(`x${mult}  ·  ${this.combo}`, W - 16, 56);
      this.drawMeters(c, 16, H * 0.12, W * 0.42, 8, true);
    } else {
      // pontuação + multiplicador à esquerda da pista
      c.textAlign = 'right';
      c.fillStyle = '#fff';
      c.font = font(700, 38);
      c.shadowColor = 'rgba(255,46,99,0.6)';
      c.shadowBlur = 12;
      c.fillText(Math.floor(this.score).toLocaleString('pt-BR'), left - 28, v.strikeY - 96);
      c.shadowBlur = 0;
      c.font = font(600, 14);
      c.fillStyle = '#c4b5fd';
      c.fillText(`COMBO ${this.combo}`, left - 28, v.strikeY - 72);
      const ox = left - 70;
      const oy = v.strikeY - 18;
      const R = 34;
      c.fillStyle = 'rgba(10,6,16,0.85)';
      c.beginPath();
      c.arc(ox, oy, R, 0, Math.PI * 2);
      c.fill();
      const filled = Math.min(4, Math.floor(this.combo / 10) + 1) >= 4 ? 10 : this.combo % 10;
      for (let k = 0; k < 10; k++) {
        const a0 = -Math.PI / 2 + (k / 10) * Math.PI * 2 + 0.05;
        const a1 = a0 + (Math.PI * 2) / 10 - 0.1;
        c.strokeStyle = k < filled ? multCol : 'rgba(255,255,255,0.12)';
        c.lineWidth = 6;
        c.beginPath();
        c.arc(ox, oy, R - 4, a0, a1);
        c.stroke();
      }
      c.textAlign = 'center';
      c.fillStyle = multCol;
      c.font = font(700, 26);
      c.fillText(`x${mult}`, ox, oy + 9);
      // medidores à direita
      this.drawMeters(c, right + 30, v.strikeY - 170, 18, 170, false);
    }

    // ataques recebidos
    const active = Object.entries(this.effects);
    if (active.length) {
      c.textAlign = 'center';
      active.forEach(([k, e], idx) => {
        const info = ATTACK_INFO[k];
        const left = Math.max(0, (e.until - now) / 7000);
        const y = (this.narrow ? H * 0.17 : 92) + idx * 46;
        c.fillStyle = 'rgba(150,10,40,0.75)';
        c.fillRect(W / 2 - 170, y - 22, 340, 40);
        c.fillStyle = '#ffccd5';
        c.fillRect(W / 2 - 170, y + 14, 340 * left, 4);
        c.fillStyle = '#fff';
        c.font = font(700, 17);
        c.fillText(`${info.icon} ${info.label.toUpperCase()}! — de ${e.from}`, W / 2, y + 4);
      });
    }
  }

  /** Banda contra banda: cabo de guerra no topo e, à esquerda, o placar de cada banda com os integrantes. */
  drawBandBoard(c, font) {
    const { W } = this;
    const my = this.bands.myTeam;
    const teams = my === 'B' ? ['B', 'A'] : ['A', 'B']; // a sua banda primeiro
    const rows = { A: [], B: [] };
    rows[my]?.push({ name: this.me.name, color: this.me.color, score: Math.floor(this.score), el: this.eliminated, me: true });
    for (const o of this.opponents) rows[o.team]?.push({ name: o.name, color: o.color, score: o.score, el: o.el });
    const total = (t) => rows[t].reduce((a, r) => a + r.score, 0);
    const name = (t) => this.bands.names?.[t] || `Banda ${t}`;

    // cabo de guerra
    const ta = total('A');
    const tb = total('B');
    const share = ta + tb > 0 ? ta / (ta + tb) : 0.5;
    const bw = Math.min(W * 0.42, 520);
    const x0 = W / 2 - bw / 2;
    const y0 = 14;
    c.fillStyle = 'rgba(10,6,16,0.75)';
    c.fillRect(x0 - 4, y0 - 4, bw + 8, 18);
    c.fillStyle = BAND_COLORS.A;
    c.fillRect(x0, y0, bw * share, 10);
    c.fillStyle = BAND_COLORS.B;
    c.fillRect(x0 + bw * share, y0, bw * (1 - share), 10);
    c.fillStyle = '#fff';
    c.fillRect(x0 + bw * share - 1.5, y0 - 4, 3, 18);
    c.font = font(700, 13);
    c.textAlign = 'left';
    c.fillStyle = '#ffd0d6';
    c.fillText(`${name('A')} ${ta.toLocaleString('pt-BR')}`, x0, y0 + 30);
    c.textAlign = 'right';
    c.fillStyle = '#cfe2ff';
    c.fillText(`${tb.toLocaleString('pt-BR')} ${name('B')}`, x0 + bw, y0 + 30);

    // placar das bandas à esquerda
    let y = 76;
    c.textAlign = 'left';
    for (const t of teams) {
      if (!rows[t].length) continue;
      c.fillStyle = rgba(BAND_COLORS[t], t === my ? 0.32 : 0.2);
      c.fillRect(12, y - 16, 230, 23);
      c.fillStyle = BAND_COLORS[t];
      c.fillRect(12, y - 16, 4, 23);
      c.font = font(700, 14);
      c.fillStyle = '#fff';
      c.fillText(`${name(t)}${t === my ? ' (sua)' : ''}`, 22, y);
      c.textAlign = 'right';
      c.fillText(total(t).toLocaleString('pt-BR'), 236, y);
      c.textAlign = 'left';
      y += 21;
      for (const r of rows[t].sort((a, b) => b.score - a.score)) {
        c.font = font(r.me ? 700 : 500, 12);
        c.fillStyle = r.el ? '#6b6478' : r.me ? '#fff' : '#d8cfe6';
        c.fillText(`${r.el ? '☠ ' : ''}${r.name}`, 28, y);
        c.textAlign = 'right';
        c.fillText(r.score.toLocaleString('pt-BR'), 236, y);
        c.textAlign = 'left';
        y += 15;
      }
      y += 10;
    }
  }

  drawMeters(c, x, y, w, h, horizontal) {
    const font = (wt, s) => `${wt} ${s}px "Chakra Petch", system-ui, sans-serif`;
    if (horizontal) {
      c.fillStyle = 'rgba(255,255,255,0.1)';
      c.fillRect(x, y, w, h);
      c.fillStyle = this.rock > 0.6 ? '#22c55e' : this.rock > 0.3 ? '#facc15' : '#ef4444';
      c.fillRect(x, y, w * this.rock, h);
      c.fillStyle = 'rgba(255,255,255,0.1)';
      c.fillRect(x, y + h + 6, w, h);
      c.fillStyle = '#a855f7';
      c.fillRect(x, y + h + 6, w * this.power, h);
      c.textAlign = 'left';
      c.font = font(600, 11);
      c.fillStyle = '#a596b8';
      c.fillText('PLATEIA · PODER', x, y - 6);
      return;
    }
    // plateia (vertical)
    const g = c.createLinearGradient(0, y + h, 0, y);
    g.addColorStop(0, '#ef4444');
    g.addColorStop(0.45, '#facc15');
    g.addColorStop(1, '#22c55e');
    c.fillStyle = 'rgba(10,6,16,0.8)';
    c.fillRect(x - 3, y - 3, w + 6, h + 6);
    c.fillStyle = g;
    c.globalAlpha = 0.35;
    c.fillRect(x, y, w, h);
    c.globalAlpha = 1;
    const ry = y + h * (1 - this.rock);
    c.fillStyle = g;
    c.fillRect(x, ry, w, y + h - ry);
    c.fillStyle = '#fff';
    c.beginPath();
    c.moveTo(x - 9, ry);
    c.lineTo(x - 2, ry - 5);
    c.lineTo(x - 2, ry + 5);
    c.fill();
    // poder vilão
    const px = x + w + 14;
    const pw = 14;
    c.fillStyle = 'rgba(10,6,16,0.8)';
    c.fillRect(px - 3, y - 3, pw + 6, h + 6);
    const ph = h * this.power;
    const ready = this.power >= 0.5 && !this.powerActive;
    const pulse = ready ? 0.6 + 0.4 * Math.sin(performance.now() * 0.012) : 1;
    c.fillStyle = this.powerActive ? '#f0abfc' : `rgba(168,85,247,${pulse})`;
    c.fillRect(px, y + h - ph, pw, ph);
    c.fillStyle = 'rgba(255,255,255,0.5)';
    c.fillRect(px - 3, y + h / 2, pw + 6, 2);
    c.save();
    c.translate(x - 16, y + h);
    c.rotate(-Math.PI / 2);
    c.textAlign = 'left';
    c.font = font(600, 11);
    c.fillStyle = '#a596b8';
    c.fillText('PLATEIA', 0, 0);
    c.restore();
    if (ready) {
      c.textAlign = 'left';
      c.font = font(700, 13);
      c.fillStyle = `rgba(232,121,249,${pulse})`;
      const keyName = this.settings.powerKey === 'Space' ? 'ESPAÇO' : this.settings.powerKey.replace(/^Key|^Digit/, '');
      c.fillText(`${keyName}!`, px - 4, y - 10);
    }
  }

  drawPopups(c, now) {
    const v = this.view;
    c.textAlign = 'center';
    for (const p of this.popups) {
      const age = (now - p.born) / 1000;
      const dur = p.big ? 1.3 : 0.45;
      if (age > dur) continue;
      const k = age / dur;
      const y = p.big ? v.strikeY - (v.strikeY - v.topY) * 0.45 - k * 30 : v.strikeY - 70 - k * 26;
      const s = (p.big ? 30 : 22) * p.scale * (1 + 0.25 * Math.max(0, 1 - age * 8));
      c.globalAlpha = 1 - k * k;
      c.font = `700 ${s}px "Chakra Petch", system-ui, sans-serif`;
      c.lineWidth = 5;
      c.strokeStyle = 'rgba(0,0,0,0.7)';
      c.strokeText(p.text, v.cx, y);
      c.fillStyle = p.color;
      c.fillText(p.text, v.cx, y);
    }
    c.globalAlpha = 1;
    this.popups = this.popups.filter((p) => (now - p.born) / 1000 < (p.big ? 1.3 : 0.45));
  }

  drawOverlayText(c, t, now) {
    const { W, H } = this;
    c.textAlign = 'center';
    if (t < 0.6) {
      const txt = t < 0 ? String(Math.min(9, Math.ceil(-t))) : 'VAI!';
      const frac = t < 0 ? 1 - (-t % 1) : t / 0.6;
      c.globalAlpha = t < 0 ? 1 : 1 - frac;
      c.font = `${Math.round(110 + frac * 40)}px "Metal Mania", "Chakra Petch", sans-serif`;
      c.fillStyle = '#ff2e63';
      c.shadowColor = '#ff2e63';
      c.shadowBlur = 30;
      c.fillText(txt, W / 2, H * 0.45);
      c.shadowBlur = 0;
      c.globalAlpha = 1;
      if (t < -0.2) {
        c.font = '600 16px "Chakra Petch", system-ui, sans-serif';
        c.fillStyle = '#c4b5fd';
        const keys = this.settings.keys.slice(0, this.L).map((k) => k.replace(/^Key|^Digit/, '')).join('  ');
        c.fillText(`Teclas: ${keys}   ·   Poder Vilão: ${this.settings.powerKey === 'Space' ? 'Espaço' : this.settings.powerKey}`, W / 2, H * 0.45 + 50);
      }
    }
    if (this.eliminated) {
      c.font = '64px "Metal Mania", "Chakra Petch", sans-serif';
      c.fillStyle = '#f87171';
      c.fillText('ELIMINADO', W / 2, H * 0.42);
      c.font = '600 16px "Chakra Petch", system-ui, sans-serif';
      c.fillStyle = '#fecaca';
      c.fillText('A plateia te expulsou do palco. Assista seus rivais até o fim.', W / 2, H * 0.42 + 36);
    }
    if (this.failed) {
      c.font = '64px "Metal Mania", "Chakra Petch", sans-serif';
      c.fillStyle = '#f87171';
      c.fillText('VOCÊ FOI VAIADO!', W / 2, H * 0.42);
    }
    if (this.finished && this.mode === 'online' && !this.failed) {
      c.fillStyle = 'rgba(6,3,11,0.6)';
      c.fillRect(0, H * 0.4 - 50, W, 90);
      c.font = '700 22px "Chakra Petch", system-ui, sans-serif';
      c.fillStyle = '#f5f3ff';
      const dots = '.'.repeat(1 + (Math.floor(now / 400) % 3));
      c.fillText(`Fim da música! Esperando os outros vilões${dots}`, W / 2, H * 0.4);
    }
  }
}
