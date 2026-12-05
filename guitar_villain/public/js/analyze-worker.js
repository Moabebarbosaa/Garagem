// Guitar Villain — roda a análise de áudio fora da tela principal, para o jogo não travar.
// As mensagens são os comandos de runCommand (analyze-core.js), cada uma com um id para a resposta.
import { runCommand } from './analyze-core.js';

const store = new Map();

self.onmessage = (e) => {
  const { id, ...msg } = e.data;
  try {
    const res = runCommand(store, msg, (p, label) => self.postMessage({ type: 'progress', id, p, label }));
    self.postMessage({ type: 'done', id, res });
  } catch (err) {
    self.postMessage({ type: 'error', id, message: err?.message || String(err) });
  }
};
