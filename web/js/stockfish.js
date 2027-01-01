import { validateFen } from './analysis-model.js';

export function parseUciInfo(line) {
  if (!line.startsWith('info ')) return null;
  const depth = Number(line.match(/\\bdepth (\\d+)/)?.[1] ?? 0);
  const multipv = Number(line.match(/\\bmultipv (\\d+)/)?.[1] ?? 1);
  const cp = line.match(/\\bscore cp (-?\\d+)/);
  const mate = line.match(/\\bscore mate (-?\\d+)/);
  const pv = line.match(/\\bpv (.+)$/)?.[1]?.trim().split(/\\s+/) ?? [];
  if (!depth || (!cp && !mate)) return null;
  return { depth, multipv, score: cp ? { type: 'cp', value: Number(cp[1]) } : { type: 'mate', value: Number(mate[1]) }, pv };
}

export class StockfishClient {
  constructor({ WorkerClass = globalThis.Worker, workerUrl = '../assets/stockfish/stockfish-18-lite-single.js' } = {}) {
    if (!WorkerClass) throw new Error('Les Web Workers ne sont pas disponibles dans ce navigateur.');
    const resolvedUrl = new URL(workerUrl, import.meta.url);
    this.worker = new WorkerClass(resolvedUrl);
    this.waiters = [];
    this.active = null;
    this.closed = false;
    this.worker.addEventListener('message', (event) => this.receive(String(event.data ?? '')));
    this.worker.addEventListener('error', (event) => {
      const detail = event?.message ? `: ${event.message}` : '';
      this.fail(new Error(`Stockfish n’a pas pu démarrer. Vérifiez que les fichiers WASM sont publiés et accessibles.${detail}`));
    });
    this.worker.addEventListener('messageerror', () => this.fail(new Error('Stockfish a envoyé un message illisible.')));
    this.ready = this.initialize();
  }

  send(line) {
    if (this.closed) throw new Error('Le moteur est fermé.');
    this.worker.postMessage(line);
  }

  waitFor(match, timeout = 15_000) {
    return new Promise((resolve, reject) => {
      const waiter = {
        match,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((item) => item !== waiter);
          reject(new Error('Stockfish ne répond pas. Vérifiez le chargement du moteur et du fichier WASM.'));
        }, timeout),
        resolve: (line) => { clearTimeout(waiter.timer); resolve(line); },
        reject: (error) => { clearTimeout(waiter.timer); reject(error); },
      };
      this.waiters.push(waiter);
    });
  }

  receive(line) {
    const idx = this.waiters.findIndex((item) => item.match(line));
    if (idx >= 0) this.waiters.splice(idx, 1)[0].resolve(line);
    const info = parseUciInfo(line);
    if (info && this.active) this.active.onInfo(info);
    if (line.startsWith('bestmove ') && this.active) {
      const active = this.active;
      this.active = null;
      clearTimeout(active.timer);
      clearTimeout(active.hardTimer);
      active.signal?.removeEventListener('abort', active.abort);
      active.resolve({ bestmove: line.split(/\\s+/)[1], lines: [...active.lines.values()].sort((a, b) => a.multipv - b.multipv), cancelled: !!active.cancelled });
      active.onDone?.();
    }
  }

  fail(error) {
    if (this.closed) return;
    this.closed = true;
    this.waiters.splice(0).forEach((item) => item.reject(error));
    if (this.active) {
      const active = this.active;
      clearTimeout(active.timer);
      clearTimeout(active.hardTimer);
      active.reject(error);
      this.active = null;
      active.signal?.removeEventListener('abort', active.abort);
      active.onDone?.();
    }
    this.worker.terminate();
  }

  async initialize() {
    try {
      const uciReady = this.waitFor((line) => line === 'uciok');
      this.send('uci');
      await uciReady;
      this.send('setoption name Threads value 1');
      this.send('setoption name Hash value 32');
      const engineReady = this.waitFor((line) => line === 'readyok');
      this.send('isready');
      await engineReady;
      return true;
    } catch (error) {
      this.fail(error);
      throw error;
    }
  }

  async analyze(fen, { milliseconds = 1200, multiPV = 1, skill = 20, signal, onInfo = () => {} } = {}) {
    const validFen = validateFen(fen);
    await this.ready;
    if (signal?.aborted) return { bestmove: null, lines: [], cancelled: true };
    if (this.active) {
      const previous = this.active;
      this.stop();
      if (this.active === previous) await new Promise((resolve) => { previous.onDone = resolve; });
    }
    const duration = Math.max(250, Math.min(8000, Math.trunc(milliseconds)));
    const lines = new Map();
    const result = new Promise((resolve, reject) => {
      const active = {
        resolve, reject, lines, signal, cancelled: false,
        abort: () => { if (this.active !== active) return; active.cancelled = true; this.send('stop'); },
        onInfo: (info) => { lines.set(info.multipv, info); onInfo(info); },
        timer: null, hardTimer: null,
      };
      active.timer = setTimeout(() => {
        if (this.active !== active) return;
        this.send('stop');
        active.hardTimer = setTimeout(() => {
          if (this.active !== active) return;
          this.active = null;
          this.closed = true;
          this.worker.terminate();
          active.signal?.removeEventListener('abort', active.abort);
          active.reject(new Error('Stockfish ne s’est pas arrêté correctement. Relancez la page.'));
          active.onDone?.();
        }, 2500);
      }, duration + 2500);
      this.active = active;
      signal?.addEventListener('abort', active.abort, { once: true });
    });
    this.send(`setoption name MultiPV value ${Math.max(1, Math.min(3, Number(multiPV) || 1))}`);
    this.send(`setoption name Skill Level value ${Math.max(0, Math.min(20, Number(skill) || 20))}`);
    this.send(`position fen ${validFen}`);
    this.send(`go movetime ${duration}`);
    return result;
  }

  stop() { if (this.active) this.send('stop'); }

  destroy() {
    if (this.closed) return;
    this.fail(new Error('Le moteur Stockfish a été fermé.'));
  }
}
