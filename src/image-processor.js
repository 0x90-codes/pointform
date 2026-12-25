import { runImageJob } from './image-jobs.js';

/** RPC boundary. Worker jobs never change UI state, and errors reject their caller. */
export class ImageProcessor {
  constructor(workerFactory = typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
    ? () => new Worker(new URL('./image-worker.js', import.meta.url), { type: 'module' }) : null) {
    this.pending = new Map();
    this.nextId = 1;
    this.closed = false;
    if (workerFactory) {
      try {
        this.worker = workerFactory();
        this.worker.addEventListener('message', ({ data }) => {
          const request = this.pending.get(data.id);
          if (!request) return;
          this.pending.delete(data.id);
          if (data.error) request.reject(new Error(data.error));
          else request.resolve(data.result);
        });
        const fail = () => this.dispose(new Error('Image worker stopped. Reload to restart it.'));
        this.worker.addEventListener('error', fail);
        this.worker.addEventListener('messageerror', fail);
      } catch {
        this.worker = null;
      }
    }
  }

  get backend() { return this.worker ? 'Worker' : 'Main thread'; }

  request(job) {
    if (this.closed) return Promise.reject(new Error('Image processor is closed.'));
    if (!this.worker) return Promise.resolve().then(() => runImageJob(job));
    const id = this.nextId++;
    const transfer = [];
    // A single copy is necessary because the UI owns the source pixels for
    // ASCII rendering and recovery. Transfer that copy rather than clone twice.
    if (job.image) {
      const data = job.image.data.slice();
      job = { ...job, image: { ...job.image, data } };
      transfer.push(data.buffer);
    }
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.worker.postMessage({ id, job }, transfer); }
      catch (error) { this.pending.delete(id); reject(error); }
    });
  }

  dispose(error = new Error('Image processor disposed.')) {
    this.closed = true;
    this.worker?.terminate();
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
}

/**
 * One running task and one pending task at most. Slider scrubs and source swaps
 * coalesce; a stale result cannot overwrite a newer image/settings selection.
 */
export class LatestJobQueue {
  constructor(work, commit, { onError = () => {}, onBusy = () => {} } = {}) {
    this.work = work;
    this.commit = commit;
    this.onError = onError;
    this.onBusy = onBusy;
    this.version = 0;
    this.running = false;
    this.queued = null;
    this.timer = null;
    this.latest = Promise.resolve({ status: 'idle' });
    this.closed = false;
  }

  submit(input, delay = 0) {
    if (this.closed) return Promise.resolve({ status: 'cancelled' });
    const id = ++this.version;
    clearTimeout(this.timer);
    this.timer = null;
    if (this.queued) this.queued.resolve({ status: 'superseded' });
    this.latest = new Promise(resolve => {
      this.queued = { id, input, resolve, ready: delay <= 0 };
    });
    this.onBusy(true);
    if (delay > 0) this.timer = setTimeout(() => {
      this.timer = null;
      if (this.queued?.id === id) this.queued.ready = true;
      this.pump();
    }, delay);
    else this.pump();
    return this.latest;
  }

  async pump() {
    if (this.running || !this.queued?.ready || this.closed) return;
    const job = this.queued;
    this.queued = null;
    this.running = true;
    try {
      const result = await this.work(job.input);
      if (!this.closed && job.id === this.version) {
        this.commit(result, job.input);
        job.resolve({ status: 'committed' });
      } else job.resolve({ status: 'superseded' });
    } catch (error) {
      if (!this.closed && job.id === this.version) {
        this.onError(error, job.input);
        job.resolve({ status: 'failed', error });
      } else job.resolve({ status: 'superseded' });
    } finally {
      this.running = false;
      if (this.queued?.ready) this.pump();
      else if (!this.queued) this.onBusy(false);
    }
  }

  async flush() {
    // Another input can arrive while awaiting an earlier build. Follow the
    // newest promise until the committed selection is stable.
    for (;;) {
      if (this.queued) {
        clearTimeout(this.timer);
        this.timer = null;
        this.queued.ready = true;
        this.pump();
      }
      const tracked = this.latest;
      const result = await tracked;
      if (tracked === this.latest) {
        if (result.status === 'failed') throw result.error;
        if (result.status==='cancelled') throw new Error('Image processing was cancelled.');
        return result;
      }
    }
  }

  dispose() {
    this.closed = true;
    this.version++;
    clearTimeout(this.timer);
    this.queued?.resolve({ status: 'cancelled' });
    this.queued = null;
    this.onBusy(false);
  }
}
