// Guitar Villain — conexão com o servidor e sincronização de relógio.
export class Net {
  constructor() {
    this.ws = null;
    this.handlers = {};
    this.offset = 0; // relógio do servidor - relógio local (ms)
    this.rtt = 0;
    this.samples = [];
    this.id = null;
    this.connecting = null; // Promise da conexão em andamento
  }

  get connected() {
    return this.ws && this.ws.readyState === 1;
  }

  connect() {
    if (this.connected) return Promise.resolve();
    // já conectando: espera a mesma conexão (senão sobraria uma conexão aberta e esquecida)
    if (this.connecting) return this.connecting;
    const p = (this.connecting = new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      this.ws = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        this.sync();
        this.syncTimer = setInterval(() => this.sync(), 15000);
      };
      ws.onerror = () => {
        if (!opened) reject(new Error('Não foi possível conectar ao servidor.'));
      };
      ws.onclose = () => {
        clearInterval(this.syncTimer);
        if (this.ws === ws) this.ws = null;
        if (opened) this.emit('close', {});
        reject(new Error('Não foi possível conectar ao servidor.')); // (não faz nada se já tinha conectado)
      };
      ws.onmessage = (ev) => {
        let m;
        try {
          m = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (m.type === 'pong') return this._pong(m);
        if (m.type === 'welcome') {
          this.id = m.id;
          resolve();
        }
        this.emit(m.type, m);
      };
    }));
    const done = () => {
      if (this.connecting === p) this.connecting = null;
    };
    p.then(done, done);
    return p;
  }

  close() {
    this.connecting = null;
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.close();
    }
  }

  send(type, data = {}) {
    if (this.connected) this.ws.send(JSON.stringify({ type, ...data }));
  }

  on(type, fn) {
    (this.handlers[type] ||= []).push(fn);
  }

  emit(type, m) {
    (this.handlers[type] || []).forEach((fn) => fn(m));
  }

  // Estilo NTP: várias medições, usa as de menor latência.
  sync() {
    let n = 0;
    const tick = () => {
      if (!this.connected) return;
      this.send('ping', { t: Date.now() });
      if (++n < 8) setTimeout(tick, 120);
    };
    tick();
  }

  _pong(m) {
    const now = Date.now();
    const rtt = now - m.t;
    this.samples.push({ rtt, off: m.s - (m.t + rtt / 2) });
    if (this.samples.length > 24) this.samples.shift();
    const best = [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, 5);
    const offs = best.map((s) => s.off).sort((a, b) => a - b);
    this.offset = offs[Math.floor(offs.length / 2)];
    this.rtt = best[0].rtt;
  }

  serverNow() {
    return Date.now() + this.offset;
  }
}
