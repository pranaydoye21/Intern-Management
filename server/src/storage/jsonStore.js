import fs from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../utils/logger.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Thread-safe (in-process) atomic JSON store with per-file mutex queues
 * and hot-file in-memory caching + LRU eviction for cold files.
 */
export class JsonStore {
  constructor(baseDir, { coldCacheLimit = 200 } = {}) {
    this.baseDir = path.resolve(baseDir);
    this.coldCacheLimit = coldCacheLimit;
    this.hotCache = new Map(); // pinned core files
    this.coldCache = new Map(); // LRU for attendance/ & submissions/
    this.locks = new Map(); // relPath -> Promise chain
    this.tmpCounter = 0;
  }

  resolvePath(relPath) {
    const clean = relPath.replace(/^[\\/]+/, '');
    const target = path.resolve(this.baseDir, clean);
    if (!target.startsWith(this.baseDir)) {
      throw new Error(`Invalid storage path traversal: ${relPath}`);
    }
    return target;
  }

  isHotPath(relPath) {
    const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    return !norm.includes('/');
  }

  _getFromCache(normPath) {
    if (this.hotCache.has(normPath)) {
      return this.hotCache.get(normPath);
    }
    if (this.coldCache.has(normPath)) {
      const val = this.coldCache.get(normPath);
      // Refresh LRU position
      this.coldCache.delete(normPath);
      this.coldCache.set(normPath, val);
      return val;
    }
    return undefined;
  }

  _setInCache(normPath, value) {
    if (this.isHotPath(normPath)) {
      this.hotCache.set(normPath, value);
      return;
    }
    if (this.coldCache.has(normPath)) {
      this.coldCache.delete(normPath);
    } else if (this.coldCache.size >= this.coldCacheLimit) {
      const oldestKey = this.coldCache.keys().next().value;
      this.coldCache.delete(oldestKey);
    }
    this.coldCache.set(normPath, value);
  }

  _normKey(relPath) {
    return relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  }

  /**
   * Serialize async operations per file path using an in-process promise queue.
   */
  async withLock(relPath, fn) {
    const key = this._normKey(relPath);
    const prev = this.locks.get(key) || Promise.resolve();
    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => next, () => next);
    this.locks.set(key, tail);

    try {
      await prev;
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === tail) {
        this.locks.delete(key);
      }
    }
  }

  async ensureDirs() {
    await fs.mkdir(this.baseDir, { recursive: true });
    await fs.mkdir(path.join(this.baseDir, 'attendance'), { recursive: true });
    await fs.mkdir(path.join(this.baseDir, 'submissions'), { recursive: true });
    await fs.mkdir(path.join(this.baseDir, 'uploads'), { recursive: true });
    await fs.mkdir(path.join(this.baseDir, 'backups'), { recursive: true });
    await fs.mkdir(path.join(this.baseDir, 'archive'), { recursive: true });
  }

  /**
   * Read parsed JSON (returns internal cached reference when readOnly=true for O(1) reads,
   * or a deep clone by default).
   */
  async read(relPath, defaultValue, { readOnly = false } = {}) {
    const key = this._normKey(relPath);
    const cached = this._getFromCache(key);
    if (cached !== undefined) {
      return readOnly ? cached : structuredClone(cached);
    }

    const absPath = this.resolvePath(key);
    try {
      const raw = await fs.readFile(absPath, 'utf8');
      const parsed = JSON.parse(raw);
      this._setInCache(key, parsed);
      return readOnly ? parsed : structuredClone(parsed);
    } catch (err) {
      if (err.code === 'ENOENT') {
        const fallback = typeof defaultValue === 'function' ? defaultValue() : structuredClone(defaultValue);
        this._setInCache(key, fallback);
        return readOnly ? fallback : structuredClone(fallback);
      }
      logger.error('Failed to read JSON file', { relPath: key, error: err.message });
      throw err;
    }
  }

  async _writeRawAtomic(relPath, data, { pretty = false } = {}) {
    const key = this._normKey(relPath);
    const absPath = this.resolvePath(key);
    await fs.mkdir(path.dirname(absPath), { recursive: true });

    const serialized = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
    this.tmpCounter += 1;
    const tmpPath = `${absPath}.${process.pid}.${this.tmpCounter}.tmp`;

    await fs.writeFile(tmpPath, serialized, 'utf8');

    // Atomic rename with brief backoff retry for Windows transient file-lock edge cases
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await fs.rename(tmpPath, absPath);
        break;
      } catch (err) {
        if ((err.code === 'EPERM' || err.code === 'EBUSY') && attempt < 3) {
          await sleep(10 * (attempt + 1));
          continue;
        }
        // Clean up orphan tmp on hard failure
        await fs.unlink(tmpPath).catch(() => {});
        throw err;
      }
    }

    this._setInCache(key, structuredClone(data));
    return data;
  }

  async write(relPath, data, options = {}) {
    return this.withLock(relPath, async () => {
      return this._writeRawAtomic(relPath, data, options);
    });
  }

  /**
   * Atomic read-modify-write under the file mutex.
   */
  async update(relPath, defaultValue, mutator, options = {}) {
    return this.withLock(relPath, async () => {
      const current = await this.read(relPath, defaultValue, { readOnly: false });
      const next = await mutator(current);
      const finalValue = next === undefined ? current : next;
      await this._writeRawAtomic(relPath, finalValue, options);
      return structuredClone(finalValue);
    });
  }

  async remove(relPath) {
    const key = this._normKey(relPath);
    return this.withLock(key, async () => {
      const absPath = this.resolvePath(key);
      this.hotCache.delete(key);
      this.coldCache.delete(key);
      try {
        await fs.unlink(absPath);
        return true;
      } catch (err) {
        if (err.code === 'ENOENT') return false;
        throw err;
      }
    });
  }

  clearCache() {
    this.hotCache.clear();
    this.coldCache.clear();
  }
}
