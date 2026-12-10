// Band Hero — motor de áudio. As músicas da casa são sintetizadas ao vivo com Web Audio;
// as enviadas tocam a partir dos áudios decodificados (um MP3 só ou uma faixa por instrumento).
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
// Músicas com faixas separadas: o instrumento de quem está jogando fica bem mais alto que os outros
// (≈ +4 dB nele e −4,4 dB nas outras faixas, uns 8,5 dB de diferença), para ouvir bem o que você toca.
// O compressor da saída (em _build) segura os picos, então o reforço não distorce.
const FOCUS_MINE = 1.6;
const FOCUS_OTHERS = 0.6;

// iPhone/iPad: por padrão o Safari trata o Web Audio como som "ambiente", que some com o celular no
// silencioso (a chave do lado ou o botão de Ação). "playback" avisa que é música, como num app de música:
// toca mesmo no silencioso (Safari 16.4 ou mais novo). Nos outros navegadores navigator.audioSession não existe.
function playbackSession() {
  try {
    if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback';
  } catch {}
}
playbackSession();

// iOS antigo (antes do 16.4) não tem essa opção: um <audio> mudo tocando em loop faz o mesmo efeito.
// Só funciona se começar durante um toque, então é tentado de novo a cada toque até dar certo.
const OLD_IOS =
  typeof navigator !== 'undefined' &&
  !navigator.audioSession &&
  (/iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
let silentEl = null;
function silentKeepAlive() {
  if (!OLD_IOS || silentEl) return;
  // WAV de 0,1 s de silêncio (8 kHz, 8 bits, mono)
  const n = 800;
  const buf = new DataView(new ArrayBuffer(44 + n));
  const str = (o, t) => [...t].forEach((ch, i) => buf.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); buf.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); buf.setUint32(16, 16, true);
  buf.setUint16(20, 1, true); buf.setUint16(22, 1, true); buf.setUint32(24, 8000, true); buf.setUint32(28, 8000, true);
  buf.setUint16(32, 1, true); buf.setUint16(34, 8, true); str(36, 'data'); buf.setUint32(40, n, true);
  for (let i = 0; i < n; i++) buf.setUint8(44 + i, 128);
  const el = (silentEl = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))));
  el.loop = true;
  el.setAttribute('playsinline', '');
  el.play().catch(() => (silentEl = null));
}

function distortionCurve(amount) {
  const n = 2048;
  const curve = new Float32Array(n);
  const k = Math.max(0.0001, amount);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

// Envelope ADSR que funciona mesmo para notas curtíssimas.
function adsr(param, t, peak, a, d, sus, end, r) {
  const p = Math.max(peak, 0.0002);
  const s = Math.max(p * sus, 0.0001);
  param.setValueAtTime(0.0001, t);
  const ta = t + a;
  param.exponentialRampToValueAtTime(p, ta);
  const te = Math.max(end, ta + 0.002);
  param.exponentialRampToValueAtTime(s, Math.min(ta + d, te));
  param.setValueAtTime(s, te);
  param.exponentialRampToValueAtTime(0.0001, te + r);
  return te + r;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.volume = 0.8;
    this.g = null;
    this.song = null;
    this.timer = null;
    this.paused = false;
    this.lastClank = 0;
  }

  /** Cria/retoma o AudioContext. Chame sempre dentro de um gesto do usuário (clique/tecla). */
  ensure() {
    playbackSession();
    silentKeepAlive();
    if (!this.ctx) this._build(null);
    // no iPhone o estado também pode ser "interrupted" (ligação, outro app tocando, tela bloqueada)
    if (this.ctx.state !== 'running' && this.ctx.state !== 'closed' && !this.paused) this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  latency() {
    const c = this.ctx;
    return c ? (c.outputLatency || 0) + (c.baseLatency || 0) : 0;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  _build(existing) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const c = (this.ctx = existing || new AC({ latencyHint: 'interactive' }));
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 12;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    this.master.connect(comp).connect(c.destination);
    this.sfx = c.createGain();
    this.sfx.gain.value = 0.6;
    this.sfx.connect(this.master);
    this.impulse = this._impulse(2.4);
    const len = c.sampleRate;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  _impulse(seconds) {
    const c = this.ctx;
    const len = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    return buf;
  }

  /** Monta uma cadeia de mixagem nova para cada música (assim a anterior pode sumir sem cortar a nova). */
  _graph(tone) {
    const c = this.ctx;
    const g = {};
    const node = (type, props = {}) => {
      const n = type === 'gain' ? c.createGain() : c.createBiquadFilter();
      if (type !== 'gain') n.type = type;
      for (const [k, v] of Object.entries(props)) {
        if (n[k] instanceof AudioParam) n[k].value = v;
        else n[k] = v;
      }
      return n;
    };
    const send = (from, amount, to) => from.connect(node('gain', { gain: amount })).connect(to);

    g.out = node('gain', { gain: 0 });
    g.out.connect(this.master);
    g.reverb = c.createConvolver();
    g.reverb.buffer = this.impulse;
    g.reverb.connect(node('gain', { gain: 0.9 })).connect(g.out);
    g.delay = c.createDelay(2);
    g.delay.delayTime.value = (tone.delayTime || 0.3);
    const dlp = node('lowpass', { frequency: 2600 });
    const fb = node('gain', { gain: 0.35 });
    g.delay.connect(dlp).connect(fb).connect(g.delay);
    dlp.connect(node('gain', { gain: 0.6 })).connect(g.out);

    g.drums = node('gain', { gain: 0.62 });
    g.drums.connect(g.out);
    send(g.drums, 0.08, g.reverb);

    g.bass = node('gain', { gain: 0.55 });
    g.bass.connect(g.out);

    g.rhy = node('gain', { gain: 1 });
    const rs = c.createWaveShaper();
    rs.curve = distortionCurve(30);
    rs.oversample = '2x';
    const rOut = node('gain', { gain: 0.2 });
    g.rhy.connect(rs).connect(node('highpass', { frequency: 90 })).connect(node('lowpass', { frequency: 2800 })).connect(rOut).connect(g.out);
    send(rOut, 0.1, g.reverb);

    g.pad = node('gain', { gain: 0.8 });
    g.pad.connect(g.out);
    send(g.pad, 0.35, g.reverb);
    send(g.pad, tone.padDelay || 0, g.delay);

    g.lead = node('gain', { gain: 1 });
    const ls = c.createWaveShaper();
    ls.curve = distortionCurve(tone.drive);
    ls.oversample = '4x';
    g.gate = node('gain', { gain: 1 });
    const lOut = node('gain', { gain: tone.level });
    g.lead
      .connect(ls)
      .connect(node('highpass', { frequency: 170 }))
      .connect(node('peaking', { frequency: 1400, gain: 4, Q: 0.8 }))
      .connect(node('lowpass', { frequency: tone.lp, Q: 0.7 }))
      .connect(g.gate)
      .connect(lOut)
      .connect(g.out);
    send(lOut, tone.rev, g.reverb);
    send(lOut, tone.delay || 0, g.delay);
    g.tone = tone;
    return g;
  }

  // ------------------------------------------------------------ reprodução
  /**
   * Toca uma música. songStart = instante (no relógio do AudioContext) em que o tempo 0 da música soa.
   * opts.from/opts.until permitem tocar só um trecho (prévia). opts.part = instrumento de quem está
   * jogando: nas músicas com faixas separadas, é a faixa dele que some quando ele erra.
   */
  playSong(song, songStart, opts = {}) {
    this.ensure();
    this.stopSong(0.05);
    if (song.kind === 'mp3') return this._playBuffer(song, songStart, opts);
    const c = this.ctx;
    this.g = this._graph(song.tone);
    this.g.out.gain.setValueAtTime(0, c.currentTime);
    this.g.out.gain.setTargetAtTime(0.85, Math.max(c.currentTime, songStart + (opts.from || 0) - 0.05), 0.01);
    this.song = song;
    this.songStart = songStart;
    this.until = opts.until ?? Infinity;
    const from = opts.from || 0;
    this.bi = song.backing.findIndex((e) => e.t >= from);
    if (this.bi < 0) this.bi = song.backing.length;
    this.li = song.lead.findIndex((e) => e.t >= from);
    if (this.li < 0) this.li = song.lead.length;
    if (Number.isFinite(this.until)) {
      const end = songStart + this.until;
      this.g.out.gain.setTargetAtTime(0, end - 0.4, 0.15);
    }
    this.timer = setInterval(() => this._pump(), 25);
    this._pump();
  }

  stopSong(fade = 0.08) {
    clearInterval(this.timer);
    this.timer = null;
    this.song = null;
    if (this.g && this.ctx) {
      const old = this.g;
      const now = this.ctx.currentTime;
      old.out.gain.cancelScheduledValues(now);
      old.out.gain.setTargetAtTime(0, now, Math.max(0.005, fade / 3));
      for (const src of old.srcs || []) {
        try {
          src.stop(now + fade + 0.3);
        } catch {}
      }
      setTimeout(() => old.out.disconnect(), (fade + 1.5) * 1000);
    }
    this.g = null;
  }

  // ------------------------------------------------------------ músicas enviadas
  /**
   * Mixagem das músicas enviadas. Com faixas separadas, cada faixa tem o seu volume e errar faz sumir
   * só a do seu instrumento. Com um MP3 único não há faixa da guitarra para tirar: o som passa direto
   * (dry) e, em paralelo, por um passa-baixa (muffle), e errar troca um pelo outro — a música fica
   * abafada até você acertar de novo.
   */
  _mp3Graph() {
    const c = this.ctx;
    const g = { kind: 'mp3', srcs: [], mine: null, stemVol: {}, base: new Map(), muted: new Set(), teamMuted: new Set() };
    g.out = c.createGain();
    g.out.gain.value = 0;
    g.out.connect(this.master);
    g.in = c.createGain();
    g.in.gain.value = 0.8; // MP3s costumam vir masterizados bem alto
    g.dry = c.createGain();
    g.muffle = c.createGain();
    g.muffle.gain.value = 0;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 450;
    lp.Q.value = 0.4;
    g.in.connect(g.dry).connect(g.out);
    g.in.connect(lp).connect(g.muffle).connect(g.out);
    return g;
  }

  _playBuffer(song, songStart, opts) {
    const c = this.ctx;
    const g = (this.g = this._mp3Graph());
    this.song = song;
    this.songStart = songStart;
    this.until = opts.until ?? Infinity;
    // nada para sintetizar: o _pump só cuida de parar no fim
    this.bi = song.backing.length;
    this.li = song.lead.length;
    const from = opts.from || 0;
    const startAt = Math.max(c.currentTime + 0.01, songStart + from); // se a partida já começou, entra no meio
    const offset = startAt - songStart;
    g.out.gain.setValueAtTime(0, c.currentTime);
    g.out.gain.setTargetAtTime(1, startAt, offset > 0.05 ? 0.03 : 0.002);
    // todas as faixas começam no mesmo instante do relógio de áudio, então ficam alinhadas na amostra
    const stems = (song.stems || []).filter((st) => st.buffer && offset < st.buffer.duration);
    // destaque só quando o instrumento escolhido tem faixa própria (na Geral ou num MP3 único, fica tudo igual)
    const focus = !!opts.part && stems.length > 1 && stems.some((st) => st.key === opts.part);
    for (const st of stems) {
      const vol = c.createGain();
      const level = !focus ? 1 : st.key === opts.part ? FOCUS_MINE : FOCUS_OTHERS;
      vol.gain.value = level;
      g.base.set(vol, level);
      vol.connect(g.in);
      const src = c.createBufferSource();
      src.buffer = st.buffer;
      src.connect(vol);
      src.start(startAt, offset);
      g.srcs.push(src);
      g.stemVol[st.key] = vol;
      if (opts.part && st.key === opts.part) g.mine = vol;
    }
    if (Number.isFinite(this.until)) g.out.gain.setTargetAtTime(0, songStart + this.until - 0.4, 0.15);
    this.timer = setInterval(() => this._pump(), 100);
  }

  pause() {
    this.paused = true;
    if (this.ctx) this.ctx.suspend();
  }

  resume() {
    this.paused = false;
    if (this.ctx) this.ctx.resume();
  }

  _pump() {
    const s = this.song;
    if (!s || !this.g) return;
    const c = this.ctx;
    const horizon = c.currentTime + 0.35;
    const late = c.currentTime - 0.03;
    while (this.bi < s.backing.length && this.songStart + s.backing[this.bi].t < horizon) {
      const e = s.backing[this.bi++];
      if (e.t >= this.until) {
        this.bi = s.backing.length;
        break;
      }
      const at = this.songStart + e.t;
      if (at >= late) this._play(e, at);
    }
    while (this.li < s.lead.length && this.songStart + s.lead[this.li].t < horizon) {
      const e = s.lead[this.li++];
      if (e.t >= this.until) {
        this.li = s.lead.length;
        break;
      }
      const at = this.songStart + e.t;
      if (at >= late) this.lead(at, e.m, e.d, e.ch);
    }
    if (c.currentTime > this.songStart + Math.min(this.until, s.duration) + 0.5) this.stopSong(0.3);
  }

  _play(e, t) {
    switch (e.i) {
      case 'kick': return this.kick(t, e.v);
      case 'snare': return this.snare(t, e.v);
      case 'hat': return this.hat(t, e.v, e.open);
      case 'crash': return this.crash(t, e.v);
      case 'tom': return this.tom(t, e.f, e.v);
      case 'tri': return this.triangle(t, e.v, e.open);
      case 'click': return this.click(t, e.v, this.g.drums);
      case 'bass': return this.bass(t, e.m, e.d, e.v);
      case 'pow': return this.power(t, e.m, e.d, e.v, e.mute);
      case 'pad': return this.padChord(t, e.ms, e.d, e.v);
      case 'pluck': return this.pluck(t, e.m, e.d, e.v);
      case 'acc': return this.accordion(t, e.ms, e.d, e.v);
    }
  }

  // ------------------------------------------------------------ guitarra solo (controlada pelo jogador)
  /** src: na pista Geral, de que faixa vem a nota que o jogador errou (é ela que some). */
  leadMute(src) {
    if (!this.g) return;
    const now = this.ctx.currentTime;
    const vol = this.g.mine || (src && this.g.stemVol?.[src]);
    if (vol) {
      this.g.muted.add(vol);
      return this._fade(vol, now, 0, 0.015);
    }
    // faixas separadas sem uma faixa certa para calar (pista Geral num trecho sem instrumento, ou quando
    // você perde): somem só os instrumentos; a voz e o acompanhamento ("backing") seguem iguais
    const inst = Object.entries(this.g.stemVol || {}).filter(([k]) => k !== 'backing' && k !== 'mix').map(([, v]) => v);
    if (inst.length) {
      for (const v of inst) {
        this.g.muted.add(v);
        this._fade(v, now, 0, 0.015);
      }
      return;
    }
    if (this.g.kind === 'mp3') return this._muffle(now, 0.18, 0.95, 0.02);
    this.g.gate.gain.cancelScheduledValues(now);
    this.g.gate.gain.setTargetAtTime(0, now, 0.015);
  }

  leadUnmute() {
    if (!this.g) return;
    const now = this.ctx.currentTime;
    if (this.g.kind === 'mp3') {
      // a faixa de um colega de banda que está errando continua muda
      for (const vol of this.g.muted) if (!this.g.teamMuted.has(vol)) this._fade(vol, now, this._base(vol), 0.004);
      this.g.muted.clear();
      return this._muffle(now, 1, 0, 0.01);
    }
    this.g.gate.gain.cancelScheduledValues(now);
    this.g.gate.gain.setTargetAtTime(1, now, 0.004);
  }

  /** Banda contra banda: some com a faixa do instrumento de um colega que errou. */
  partMute(key) {
    const vol = this.g?.stemVol?.[key];
    if (!vol || vol === this.g.mine || this.g.teamMuted.has(vol)) return;
    this.g.teamMuted.add(vol);
    this._fade(vol, this.ctx.currentTime, 0, 0.015);
  }

  /** ...e traz de volta quando ele acerta (a não ser que o seu próprio erro também a tenha calado). */
  partUnmute(key) {
    const vol = this.g?.stemVol?.[key];
    if (!vol || !this.g.teamMuted.has(vol)) return;
    this.g.teamMuted.delete(vol);
    if (!this.g.muted.has(vol)) this._fade(vol, this.ctx.currentTime, this._base(vol), 0.004);
  }

  /** Volume normal de uma faixa (o seu instrumento um pouco acima das outras). */
  _base(vol) {
    return this.g?.base?.get(vol) ?? 1;
  }

  _fade(node, now, v, tc) {
    node.gain.cancelScheduledValues(now);
    node.gain.setTargetAtTime(v, now, tc);
  }

  _muffle(now, dry, muffled, tc) {
    for (const [node, v] of [[this.g.dry, dry], [this.g.muffle, muffled]]) {
      node.gain.cancelScheduledValues(now);
      node.gain.setTargetAtTime(v, now, tc);
    }
  }

  lead(t, midi, dur, chord) {
    const c = this.ctx;
    const g = this.g;
    const f = mtof(midi);
    const out = c.createGain();
    const end = adsr(out.gain, t, 0.5, 0.005, 0.15, 0.62, t + Math.max(dur - 0.02, 0.06), 0.09);
    out.connect(g.lead);
    const freqs = chord ? [f, f * 1.4983] : [f];
    const oscs = [];
    for (const fr of freqs) {
      for (const det of [-7, 7]) {
        const o = c.createOscillator();
        o.type = g.tone.wave;
        o.frequency.value = fr;
        o.detune.value = det;
        o.connect(out);
        oscs.push(o);
      }
    }
    if (dur > 0.3) {
      const lfo = c.createOscillator();
      lfo.frequency.value = 5.6;
      const depth = c.createGain();
      depth.gain.setValueAtTime(0, t);
      depth.gain.setValueAtTime(0, t + 0.18);
      depth.gain.linearRampToValueAtTime(20, t + 0.45);
      lfo.connect(depth);
      oscs.forEach((o) => depth.connect(o.detune));
      lfo.start(t);
      lfo.stop(end + 0.05);
    }
    oscs.forEach((o) => {
      o.start(t);
      o.stop(end + 0.05);
    });
  }

  // ------------------------------------------------------------ bateria
  _noise(t, dur, dest, type, freq, peak, decay, q) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    if (q) f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(t + Math.min(dur, decay + 0.02));
  }

  _tone(t, type, f0, f1, glide, peak, decay, dest) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + glide);
    const g = c.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + decay + 0.02);
  }

  kick(t, v = 1) {
    const d = this.g.drums;
    const c = this.ctx;
    const o = c.createOscillator();
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(50, t + 0.08);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.3);
    const g = c.createGain();
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
    o.connect(g).connect(d);
    o.start(t);
    o.stop(t + 0.4);
    this._noise(t, 0.02, d, 'highpass', 3000, v * 0.25, 0.015);
  }

  snare(t, v = 1) {
    const d = this.g.drums;
    this._noise(t, 0.25, d, 'highpass', 1000, v * 0.55, 0.2);
    this._tone(t, 'triangle', 190, 150, 0.08, v * 0.45, 0.1, d);
  }

  hat(t, v = 0.4, open = false) {
    this._noise(t, 0.3, this.g.drums, 'highpass', 7500, v * 0.28, open ? 0.2 : 0.045);
  }

  crash(t, v = 1) {
    this._noise(t, 1.8, this.g.drums, 'highpass', 4200, v * 0.32, 1.6);
  }

  tom(t, f, v = 0.7) {
    this._tone(t, 'sine', f, f * 0.65, 0.25, v * 0.8, 0.3, this.g.drums);
  }

  triangle(t, v = 0.6, open = false) {
    for (const f of [2950, 4130, 5420]) this._tone(t, 'sine', f, f, 0, v * 0.05, open ? 0.45 : 0.06, this.g.drums);
  }

  click(t, v = 1, dest = this.sfx) {
    this._tone(t, 'sine', 2100, 1800, 0.03, v * 0.5, 0.05, dest);
    this._noise(t, 0.03, dest, 'bandpass', 3500, v * 0.3, 0.02, 2);
  }

  // ------------------------------------------------------------ baixo, base e teclados
  bass(t, m, dur, v = 0.9) {
    const c = this.ctx;
    const f = mtof(m);
    const out = c.createGain();
    const end = adsr(out.gain, t, v * 0.55, 0.004, 0.2, 0.7, t + Math.max(dur - 0.03, 0.05), 0.06);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1500, t);
    lp.frequency.exponentialRampToValueAtTime(520, t + 0.15);
    lp.connect(out).connect(this.g.bass);
    const o1 = c.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = f;
    const o2 = c.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = f;
    const sub = c.createGain();
    sub.gain.value = 0.6;
    o1.connect(lp);
    o2.connect(sub).connect(out);
    for (const o of [o1, o2]) {
      o.start(t);
      o.stop(end + 0.02);
    }
  }

  power(t, m, dur, v = 0.6, mute = false) {
    const c = this.ctx;
    const out = c.createGain();
    const end = mute
      ? adsr(out.gain, t, v * 0.35, 0.003, 0.05, 0.3, t + Math.min(dur, 0.09), 0.04)
      : adsr(out.gain, t, v * 0.35, 0.004, 0.3, 0.65, t + Math.max(dur - 0.03, 0.05), 0.12);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = mute ? 650 : 4000;
    lp.connect(out).connect(this.g.rhy);
    for (const iv of [0, 7, 12]) {
      for (const det of [-5, 5]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(m + iv);
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(end + 0.02);
      }
    }
  }

  padChord(t, ms, dur, v = 0.5) {
    const c = this.ctx;
    const out = c.createGain();
    const end = adsr(out.gain, t, v * 0.12, 0.25, 0.4, 0.8, t + dur, 0.5);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1700;
    lp.connect(out).connect(this.g.pad);
    for (const m of ms) {
      for (const det of [-9, 9]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(m);
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(end + 0.02);
      }
    }
  }

  pluck(t, m, dur, v = 0.35) {
    const c = this.ctx;
    const out = c.createGain();
    const end = adsr(out.gain, t, v * 0.22, 0.003, 0.18, 0.2, t + dur, 0.1);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3600, t);
    lp.frequency.exponentialRampToValueAtTime(600, t + 0.2);
    lp.connect(out).connect(this.g.pad);
    const o = c.createOscillator();
    o.type = 'square';
    o.frequency.value = mtof(m);
    o.connect(lp);
    o.start(t);
    o.stop(end + 0.02);
  }

  accordion(t, ms, dur, v = 0.45) {
    const c = this.ctx;
    const out = c.createGain();
    const end = adsr(out.gain, t, v * 0.13, 0.015, 0.1, 0.8, t + dur, 0.06);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    lp.connect(out).connect(this.g.pad);
    for (const m of ms) {
      const a = c.createOscillator();
      a.type = 'sawtooth';
      a.frequency.value = mtof(m);
      const b = c.createOscillator();
      b.type = 'square';
      b.frequency.value = mtof(m);
      b.detune.value = 14;
      for (const o of [a, b]) {
        o.connect(lp);
        o.start(t);
        o.stop(end + 0.02);
      }
    }
  }

  // ------------------------------------------------------------ efeitos sonoros do jogo
  clank() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this.lastClank < 0.09) return;
    this.lastClank = t;
    this._noise(t, 0.12, this.sfx, 'bandpass', 700, 0.5, 0.1, 1.5);
    this._tone(t, 'sawtooth', 82, 70, 0.12, 0.18, 0.14, this.sfx);
    this._tone(t, 'sawtooth', 87.5, 74, 0.12, 0.14, 0.14, this.sfx);
  }

  powerOn() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._tone(t, 'sawtooth', 160, 900, 0.4, 0.14, 0.5, this.sfx);
    this._tone(t, 'sawtooth', 169, 950, 0.4, 0.1, 0.5, this.sfx);
    this._noise(t, 0.6, this.sfx, 'bandpass', 1800, 0.25, 0.5, 0.8);
    for (const [i, f] of [[0, 220], [1, 233.1], [2, 329.6]]) this._tone(t + 0.35 + i * 0.01, 'square', f, f, 0, 0.06, 0.6, this.sfx);
  }

  phraseDone() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [1046.5, 1318.5, 1568, 2093].forEach((f, i) => this._tone(t + i * 0.05, 'sine', f, f, 0, 0.12, 0.25, this.sfx));
  }

  alarm() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [880, 622, 880, 622].forEach((f, i) => this._tone(t + i * 0.1, 'square', f, f, 0, 0.07, 0.09, this.sfx));
  }

  boo() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [[0, 311], [0.35, 293.7], [0.7, 277.2], [1.05, 261.6]].forEach(([dt, f], i) =>
      this._tone(t + dt, 'sawtooth', f, i === 3 ? f * 0.8 : f, i === 3 ? 0.9 : 0, 0.12, i === 3 ? 1.1 : 0.3, this.sfx),
    );
  }

  tick(hi = false) {
    if (!this.ctx) return;
    this.click(this.ctx.currentTime, hi ? 1 : 0.6, this.sfx);
  }

  /** Prévia de ~12 s do refrão. */
  preview(song, seconds = 12) {
    this.ensure();
    const from = song.previewT;
    const start = this.ctx.currentTime + 0.08;
    this.playSong(song, start - from, { from, until: from + seconds });
  }
}
