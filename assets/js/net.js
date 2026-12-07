// net.js —— 全站唯一请求出口（架构 3.3）：在途去重 / 超时 / 指数退避重试
// 重构版：数据量小，无需 IndexedDB 双层缓存；HTTP 强缓存 + 内存缓存即可
const mem = new Map();

class Net {
  constructor() {
    this.inflight = new Map();
  }
  // 字节拉取（带在途去重与重试）
  async bytes(url, { timeout = 15000, retries = 2 } = {}) {
    if (mem.has(url)) return mem.get(url);
    if (this.inflight.has(url)) return this.inflight.get(url);
    const p = this._do(url, timeout, retries)
      .then(b => { mem.set(url, b); return b; })
      .finally(() => this.inflight.delete(url));
    this.inflight.set(url, p);
    return p;
  }
  async _do(url, timeout, retries) {
    let lastErr;
    for (let i = 0; i <= retries; i++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        lastErr = e;
        if (i < retries) await new Promise(r => setTimeout(r, 300 * 2 ** i));
      } finally { clearTimeout(timer); }
    }
    throw lastErr;
  }
  // 文本（manifest 等：no-cache 语义）
  async text(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.text();
  }
}

export const net = new Net();

// gunzip（浏览器原生）
export async function gunzip(bytes) {
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export const textOf = b => new TextDecoder().decode(b);
