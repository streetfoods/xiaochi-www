// 首页可交互卫星地球：本地 NASA Blue Marble 影像 + Canvas 2D 球面渲染
// 支持拖拽旋转、滚轮/双指连续放大（最高 24×）、平移、点位聚合、点击定位与内容直达。零 Key、零第三方瓦片。
import { net } from './net.js';

const root = document.getElementById('earthHome');
if (root) {
  const ZH = !/^en\b/i.test(document.documentElement.lang || '');
  const T = (zh, en) => (ZH ? zh : en);
  const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stage = document.getElementById('earthStage');
  const canvas = document.getElementById('earthCanvas');
  const fallback = document.getElementById('earthFallback');
  const mapBox = document.getElementById('earthMap');
  const pauseBtn = document.getElementById('earthPause');
  if (REDUCED && pauseBtn) {
    pauseBtn.textContent = '▶';
    pauseBtn.title = T('继续自转', 'Resume rotation');
  }
  const tip = document.getElementById('earthTip');
  const detail = document.getElementById('earthDetail');
  const coordBox = document.getElementById('earthCoord');
  // 全站只保留顶部一个搜索入口：这里接管它的输入与建议，直接驱动地球定位
  const searchInput = document.getElementById('q') || document.getElementById('earthSearch');
  const resultsBox = document.getElementById('suggest') || document.getElementById('earthResults');
  const kindControls = () => [...document.querySelectorAll('#earthHome [data-kind], #earthExplorebar [data-kind]')];
  const defaultKind = root.dataset.defaultKind || 'all';
  const D2R = Math.PI / 180, R2D = 180 / Math.PI, MAX_ZOOM = 6000;
  // 球面直径像素足够大时切到高德瓦片；依据每像素覆盖的地面距离决定瓦片层级
  const TILE_START_ZOOM = 6;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nameOf = o => (ZH ? o?.zh || o?.en : o?.en || o?.zh) || '';
  const hrefOf = it => (ZH ? it.z : it.e) || it.z;

  let groups = [], clusters = [], query = '', kind = defaultKind, selected = null, hovered = null, resultActive = -1;
  let dataReady = false, failed = false;
  const ctx = canvas?.getContext('2d', { alpha: true });
  function setKind(v) {
    kind = v;
    kindControls().forEach(btn => {
      const on = btn.dataset.kind === v;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    selected = null;
    renderDetail();
    rebuildClusters();
    dirty = true;
  }
  if (!ctx) failed = true;

  function useFallback() {
    failed = true;
    if (mapBox) mapBox.style.display = 'none';
    if (fallback) fallback.hidden = false;
    if (pauseBtn) pauseBtn.hidden = true;
    kindControls().forEach(el => { el.closest('.earth-layer-switch, .map-guide')?.setAttribute('hidden', ''); });
  }

  /* ---------- 渐进式卫星贴图：2048 → 4K → 8K → 16K，按需加载 ---------- */
  const LEVELS = [
    { file: 'earth-blue-marble.webp', w: 3840, h: 1920 },
    { file: 'earth-blue-marble-4k.webp', w: 4096, h: 2048 },
    { file: 'earth-blue-marble-8k.webp', w: 8192, h: 4096 },
    { file: 'earth-blue-marble-16k.webp', w: 16383, h: 8192 }
  ];
  const levelImgs = [], loading = new Set(), failedLevels = new Set();
  function loadLevel(i) {
    if (i < 0 || i >= LEVELS.length || levelImgs[i] || loading.has(i) || failedLevels.has(i)) return;
    loading.add(i);
    const im = new Image();
    im.decoding = 'async';
    // 以图片真实像素为准：写死的尺寸一旦与文件不符，采样源矩形就会整体错位
    im.onload = () => {
      levelImgs[i] = im;
      LEVELS[i].w = im.naturalWidth;
      LEVELS[i].h = im.naturalHeight;
      loading.delete(i); dirty = true;
    };
    im.onerror = () => { loading.delete(i); failedLevels.add(i); };
    im.src = new URL(`../img/${LEVELS[i].file}`, import.meta.url).href;
  }
  loadLevel(0);

  /* ---------- 中国境内高德卫星瓦片：放大到街道级。海外仍用本地 NASA 影像 ---------- */
  // 高德瓦片使用 GCJ-02 坐标；我们的点位是 WGS84，采样前需把经纬度转到 GCJ-02。
  const GCJ = { a: 6378245.0, ee: 0.00669342162296594323, pi: Math.PI };
  function outOfChina(lat, lng) { return lng < 73.66 || lng > 135.05 || lat < 3.86 || lat < -90 || lat > 53.55; }
  function gcjLat(x, y) {
    let ret = -100 + 2*x + 3*y + .2*y*y + .1*x*y + .2*Math.sqrt(Math.abs(x));
    ret += (20*Math.sin(6*x*GCJ.pi) + 20*Math.sin(2*x*GCJ.pi)) * 2/3;
    ret += (20*Math.sin(y*GCJ.pi) + 40*Math.sin(y/3*GCJ.pi)) * 2/3;
    ret += (160*Math.sin(y/12*GCJ.pi) + 320*Math.sin(y*GCJ.pi/30)) * 2/3;
    return ret;
  }
  function gcjLng(x, y) {
    let ret = 300 + x + 2*y + .1*x*x + .1*x*y + .1*Math.sqrt(Math.abs(x));
    ret += (20*Math.sin(6*x*GCJ.pi) + 20*Math.sin(2*x*GCJ.pi)) * 2/3;
    ret += (20*Math.sin(x*GCJ.pi) + 40*Math.sin(x/3*GCJ.pi)) * 2/3;
    ret += (150*Math.sin(x/12*GCJ.pi) + 300*Math.sin(x/30*GCJ.pi)) * 2/3;
    return ret;
  }
  function wgs2gcj(lat, lng, out) {
    if (outOfChina(lat, lng)) { out[0] = lat; out[1] = lng; return out; }
    let dLat = gcjLat(lng - 105, lat - 35), dLng = gcjLng(lng - 105, lat - 35);
    const rad = lat * D2R, sin = Math.sin(rad), magic = 1 - GCJ.ee*sin*sin, sq = Math.sqrt(magic);
    out[0] = lat + (dLat*180) / ((GCJ.a*(1-GCJ.ee))/(magic*sq) * GCJ.pi);
    out[1] = lng + (dLng*180) / (GCJ.a/sq * Math.cos(rad) * GCJ.pi);
    return out;
  }

  const TS = 256, MZ = 18, TILE_CACHE_MAX = 80;
  const tileMem = new Map(), tileBusy = new Set(), tileBad = new Set();
  const tileWork = document.createElement('canvas');
  tileWork.width = tileWork.height = TS;
  const tileWorkCtx = tileWork.getContext('2d', { willReadFrequently: true });
  const gcjPair = [0, 0];
  function tileXY(latGCJ, lngGCJ, z) {
    const n = 2 ** z;
    const fx = (lngGCJ + 180) / 360 * n;
    const fy = (1 - Math.log(Math.tan(latGCJ*D2R) + 1/Math.cos(latGCJ*D2R)) / GCJ.pi) / 2 * n;
    return [fx, fy];
  }
  function loadTile(z, tx, ty) {
    if (z > MZ || tx < 0 || ty < 0 || tx >= 2**z || ty >= 2**z) return;
    const key = z + '/' + tx + '/' + ty;
    if (tileMem.has(key) || tileBusy.has(key) || tileBad.has(key)) return;
    tileBusy.add(key);
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.decoding = 'async';
    im.onload = () => {
      tileWorkCtx.clearRect(0, 0, TS, TS);
      tileWorkCtx.drawImage(im, 0, 0, TS, TS);
      const px = tileWorkCtx.getImageData(0, 0, TS, TS).data;
      // 占位图（"此区域无卫星图"）检测：大面积接近同一灰色即判为无数据
      let gray = 0, total = 0;
      for (let i = 0; i < px.length; i += 64) {
        const r = px[i], g = px[i+1], b = px[i+2];
        if (Math.abs(r-g) < 12 && Math.abs(g-b) < 12 && r > 120 && r < 200) gray++;
        total++;
      }
      if (gray / total > 0.9) { tileBad.add(key); }
      else {
        tileMem.set(key, px);
        if (tileMem.size > TILE_CACHE_MAX) tileMem.delete(tileMem.keys().next().value);
      }
      tileBusy.delete(key); dirty = true;
    };
    im.onerror = () => { tileBusy.delete(key); tileBad.add(key); dirty = true; };
    const sub = 1 + ((tx + ty) % 4);
    im.src = `https://webst0${sub}.is.autonavi.com/appmaptile?style=6&x=${tx}&y=${ty}&z=${z}`;
  }

  // 贴图按 512px 分块缓存：拖动时绝大多数像素直接命中已解码的块，
  // 只有视野边缘才按需 getImageData 一小块。彻底告别「每帧重挖整张影像」。
  const TILE = 512, TILE_MAX = 48;
  const tileCache = new Map();
  const tileCanvas = document.createElement('canvas');
  tileCanvas.width = tileCanvas.height = TILE;
  const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true });
  function tileAt(idx, tx, ty, tilesX, tilesY) {
    const key = idx + '|' + tx + '|' + ty;
    const hit = tileCache.get(key);
    if (hit) return hit;
    const L = LEVELS[idx], img = levelImgs[idx];
    if (!img?.naturalWidth || tx >= tilesX || ty >= tilesY) return null;
    const sw = Math.min(TILE, L.w - tx * TILE), sh = Math.min(TILE, L.h - ty * TILE);
    if (sw <= 0 || sh <= 0) return null;
    tileCtx.clearRect(0, 0, TILE, TILE);
    tileCtx.drawImage(img, tx * TILE, ty * TILE, sw, sh, 0, 0, sw, sh);
    const entry = { d: tileCtx.getImageData(0, 0, sw, sh).data, w: sw };
    if (tileCache.size >= TILE_MAX) tileCache.delete(tileCache.keys().next().value);
    tileCache.set(key, entry);
    return entry;
  }

  // 球面先画到离屏缓冲再缩放贴回主画布：逐像素循环量随质量档平方下降。
  // 拖动/动画时自动降到约一半分辨率，松手后恢复清晰。
  const sphereCanvas = document.createElement('canvas');
  const sphereCtx = sphereCanvas.getContext('2d', { willReadFrequently: true });
  let sphereData = null, sphereNw = 0, sphereNh = 0;

  /* ---------- 视角状态 ---------- */
  let lon0 = 105 * D2R, lat0 = 22 * D2R, zoom = 1, panX = 0, panY = 0;
  let paused = REDUCED, interacting = false, lastInput = 0, dirty = true;
  let anim = null;

  function setZoom(v) {
    zoom = clamp(v, 1, MAX_ZOOM);
    if (zoom <= 1.001) { panX = 0; panY = 0; }
    rebuildClusters();
    dirty = true;
  }
  function resetView() {
    anim = { from: [lon0, lat0, zoom, panX, panY], to: [105 * D2R, 22 * D2R, 1, 0, 0], t0: performance.now(), ms: 620 };
    selected = null; renderDetail();
    dirty = true;
  }
  function flyTo(lat, lng, z = 5) {
    let d = lng * D2R - lon0;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    anim = { from: [lon0, lat0, zoom, panX, panY], to: [lon0 + d, lat * D2R, clamp(z, 1, MAX_ZOOM), 0, 0], t0: performance.now(), ms: 760 };
    lastInput = performance.now();
    dirty = true;
  }
  function coordText(lat, lng) {
    const ns = lat >= 0 ? 'N' : 'S', ew = lng >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(3)}°${ns} · ${Math.abs(lng).toFixed(3)}°${ew}`;
  }

  /* ---------- 数据与聚合 ---------- */
  const DATA_URL = new URL('../../data/globe.json', import.meta.url).href;
  net.text(DATA_URL).then(raw => JSON.parse(raw))
    .then(j => {
      groups = Array.isArray(j.groups) ? j.groups : [];
      groups.forEach(g => {
        g._key = nameOf(g.n) + ' ' + nameOf(g.r) + ' ' + g.items.map(i => nameOf(i.n)).join(' ') + ' ' + g.items.map(i => nameOf(i.a)).join(' ');
        g._low = g._key.toLowerCase();
      });
      dataReady = true;
      rebuildClusters();
      dirty = true;
    })
    .catch(useFallback);

  function rebuildClusters() {
    if (!dataReady) return;
    let step = zoom < 1.5 ? 4 : zoom < 2.2 ? 1.5 : zoom < 3 ? 0.45 : zoom < 5 ? 0.08 : zoom < 9 ? 0.02 : zoom < 15 ? 0.006 : 0.002;
    // 窄屏聚合更粗，避免几十个光圈把小小的地球完全盖住
    if (window.innerWidth <= 760) step *= 2.4;
    const q = query.trim().toLowerCase();
    const map = new Map();
    for (const g of groups) {
      if (kind !== 'all' && g.t !== kind) continue;
      if (q && !g._low.includes(q)) continue;
      const k = Math.round(g.lat / step) + '|' + Math.round(g.lng / step);
      let c = map.get(k);
      if (!c) { c = { k, lat: 0, lng: 0, members: [], count: 0, heat: 0, kind: g.t }; map.set(k, c); }
      c.members.push(g); c.count += g.c;
      if (g.heat > c.heat) { c.heat = g.heat; c.lat = g.lat; c.lng = g.lng; c.lead = g; c.kind = g.t; }
    }
    clusters = [...map.values()];
    if (selected && !clusters.some(c => c.members.includes(selected.members?.[0]))) { selected = null; renderDetail(); }
  }

  function filteredGroups() {
    const q = query.trim().toLowerCase();
    return groups.filter(g => (kind === 'all' || g.t === kind) && (!q || g._low.includes(q)));
  }

  /* ---------- 球面渲染（按屏幕分辨率直接绘制，放大不糊） ---------- */
  const vecCache = new Map();
  function vecOf(g) {
    let v = vecCache.get(g.k);
    if (!v) {
      const p = g.lat * D2R, l = g.lng * D2R, cp = Math.cos(p);
      v = [cp * Math.sin(l), Math.sin(p), cp * Math.cos(l)];
      vecCache.set(g.k, v);
    }
    return v;
  }
  function project(g, cx, cy, radius) {
    const v = vecOf(g), cosL = Math.cos(lon0), sinL = Math.sin(lon0), cosB = Math.cos(lat0), sinB = Math.sin(lat0);
    const rx = v[0] * cosL - v[2] * sinL;
    const rz = v[0] * sinL + v[2] * cosL;
    const ny = v[1] * cosB - rz * sinB;
    const nz = v[1] * sinB + rz * cosB;
    return { x: cx + rx * radius, y: cy - ny * radius, z: nz };
  }

  function renderSphere(cx, cy, radius, w, h) {
    const need = radius * Math.PI * 2;
    let idx = -1;
    for (let i = 0; i < LEVELS.length; i++) {
      if (!levelImgs[i]) continue;
      if (LEVELS[i].w <= need * 1.5) idx = i;
      if (need > LEVELS[i].w * 0.78 && i + 1 < LEVELS.length) loadLevel(i + 1);
    }
    // 小屏上球体周长不足以命中最高档阈值时，仍用现有最高清贴图渲染，避免只显示点位
    if (idx < 0) for (let i = LEVELS.length - 1; i >= 0; i--) if (levelImgs[i]) { idx = i; break; }
    if (idx < 0) return;
    const L = LEVELS[idx];
    if (!levelImgs[idx]?.naturalWidth) return;

    // 只渲染球体落在视口内的那块矩形，放大到 24× 也不会被拉伸糊掉。
    // 交互中降低离屏分辨率，松手后自动恢复清晰。
    const x0 = Math.max(0, Math.floor(cx - radius)), x1 = Math.min(w, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius)), y1 = Math.min(h, Math.ceil(cy + radius));
    const bw = x1 - x0, bh = y1 - y0;
    if (bw <= 0 || bh <= 0) return;
    const q = (interacting || performance.now() - lastInput < 160) ? 0.5 : 0.78;
    const Nw = Math.max(2, Math.round(bw * q)), Nh = Math.max(2, Math.round(bh * q));
    if (Nw !== sphereNw || Nh !== sphereNh) {
      sphereCanvas.width = Nw; sphereCanvas.height = Nh;
      sphereData = sphereCtx.createImageData(Nw, Nh);
      sphereNw = Nw; sphereNh = Nh;
    }
    const d = sphereData.data;
    const cosL = Math.cos(lon0), sinL = Math.sin(lon0), cosB = Math.cos(lat0), sinB = Math.sin(lat0);
    // 列方向常量预计算：内层循环只保留 sqrt / asin / atan2 三个超越函数
    const stepX = 1 / (radius * q);
    const xBase = (x0 - cx) / radius + 0.5 * stepX;
    const yBase = (cy - y0) / radius - 0.5 * stepX;
    const colX = new Float32Array(Nw), colX2 = new Float32Array(Nw), colDiff = new Float32Array(Nw);
    for (let x = 0; x < Nw; x++) {
      const u = xBase + x * stepX;
      colX[x] = u; colX2[x] = u * u; colDiff[x] = u * -0.35;
    }

    // 是否启用高德街道级瓦片：放大到一定级别后，按每像素地面距离选瓦片层级。
    // 赤道 Web Mercator 分辨率：156543 米/像素 @ z0；radius 像素覆盖约 π*radius 的可见弧长。
    const tileOn = zoom >= TILE_START_ZOOM;
    const metersPerPx = 20015086 / radius; // 赤道半周长(米)/半径(像素)
    const tz = tileOn ? clamp(Math.round(Math.log2(156543 / Math.max(1, metersPerPx))), 1, MZ) : 0;
    if (tileOn) {
      // 预加载：以球心可见点所在瓦片为中心取邻域（绘制时逐像素精确采样会按需再补）
      wgs2gcj(lat0 * R2D, lon0 * R2D, gcjPair);
      const c = tileXY(gcjPair[0], gcjPair[1], tz);
      const ctx0 = Math.floor(c[0] / TS), cty0 = Math.floor(c[1] / TS);
      const reach = clamp(Math.ceil(radius / TS / 2), 1, 3);
      for (let yy = cty0 - reach; yy <= cty0 + reach; yy++)
        for (let xx = ctx0 - reach; xx <= ctx0 + reach; xx++) loadTile(tz, xx, yy);
    }

    const tilesX = Math.ceil(L.w / TILE), tilesY = Math.ceil(L.h / TILE);
    const scx = L.w / 360, scy = L.h / 180;
    let cTx = -1, cTy = -1, curD = null, curW = TILE, o = 0;
    let cTk = '', satD = null, satX = -1, satY = -1;
    const nTile = tileOn ? 2 ** tz : 1;
    for (let y = 0; y < Nh; y++) {
      const vy = yBase - y * stepX, vy2 = vy * vy;
      const wyB = vy * cosB, rzB = -vy * sinB, rowDiff = vy * 0.32;
      for (let x = 0; x < Nw; x++, o += 4) {
        const r2 = colX2[x] + vy2;
        if (r2 > 1) { d[o + 3] = 0; continue; }
        const z = Math.sqrt(1 - r2);
        const rz = rzB + z * cosB;
        const wy = wyB + z * sinB;
        const wx = colX[x] * cosL + rz * sinL;
        const wz = rz * cosL - colX[x] * sinL;
        const lat = Math.asin(wy < -1 ? -1 : wy > 1 ? 1 : wy) * R2D;
        const lng = Math.atan2(wx, wz) * R2D;
        let sr = 30, sg = 80, sb = 140;
        let usedSat = false;
        // 高德瓦片（仅中国境内）：WGS84→GCJ-02 后按墨卡托瓦片精确采样
        if (tileOn && !outOfChina(lat, lng)) {
          wgs2gcj(lat, lng, gcjPair);
          const sfx = (gcjPair[1] + 180) / 360 * nTile * TS;
          const la = clamp(gcjPair[0], -85, 85) * D2R;
          const sfy = (1 - Math.log(Math.tan(la) + 1/Math.cos(la)) / GCJ.pi) / 2 * nTile * TS;
          satX = Math.floor(sfx / TS); satY = Math.floor(sfy / TS);
          if (satX >= 0 && satY >= 0 && satX < nTile && satY < nTile) {
            const key = tz + '/' + satX + '/' + satY;
            if (key !== cTk) {
              cTk = key; satD = tileMem.get(key) || null;
              if (!satD && !tileBusy.has(key) && !tileBad.has(key)) loadTile(tz, satX, satY);
            }
            if (satD) {
              let ox = (sfx - satX * TS) | 0, oy = (sfy - satY * TS) | 0;
              if (ox < 0) ox = 0; else if (ox >= TS) ox = TS - 1;
              if (oy < 0) oy = 0; else if (oy >= TS) oy = TS - 1;
              const ti = (oy * TS + ox) * 4;
              sr = satD[ti]; sg = satD[ti + 1]; sb = satD[ti + 2]; usedSat = true;
            }
          }
        }
        if (!usedSat) {
          const iu = (lng + 180) * scx, iv = (90 - lat) * scy;
          let tx = (iu / TILE) | 0, ty = (iv / TILE) | 0;
          if (tx < 0) tx = 0; else if (tx >= tilesX) tx = tilesX - 1;
          if (ty < 0) ty = 0; else if (ty >= tilesY) ty = tilesY - 1;
          if (tx !== cTx || ty !== cTy) {
            const e = tileAt(idx, tx, ty, tilesX, tilesY);
            curD = e?.d || null; curW = e?.w || TILE;
            cTx = tx; cTy = ty;
          }
          let ox = (iu - tx * TILE) | 0, oy = (iv - ty * TILE) | 0;
          if (ox < 0) ox = 0; else if (ox >= curW) ox = curW - 1;
          if (oy < 0) oy = 0; else if (oy >= curW) oy = curW - 1;
          const ti = curD ? (oy * curW + ox) * 4 : 0;
          if (curD) { sr = curD[ti]; sg = curD[ti + 1]; sb = curD[ti + 2]; }
        }
        const q2 = (1 - z) * (1 - z), rim = q2 * q2;
        // 街道瓦片保持接近原始亮度（仅极轻的边缘渐晕），NASA 影像沿用球面光照
        const light = usedSat ? (0.92 + 0.08 * Math.max(0, colDiff[x] + rowDiff + z * 0.88)) : (0.56 + 0.58 * Math.max(0, colDiff[x] + rowDiff + z * 0.88));
        d[o] = sr * light + (usedSat ? 0 : 24 * rim);
        d[o + 1] = sg * light + (usedSat ? 0 : 68 * rim);
        d[o + 2] = sb * light + (usedSat ? 0 : 138 * rim);
        d[o + 3] = 255;
      }
    }
    sphereCtx.putImageData(sphereData, 0, 0);
    ctx.save();
    ctx.shadowColor = 'rgba(48,128,214,.42)'; ctx.shadowBlur = 38;
    ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10,30,60,.3)'; ctx.fill();
    ctx.restore();
    ctx.drawImage(sphereCanvas, x0, y0, bw, bh);
  }

  let view = { cx: 0, cy: 0, radius: 0, w: 0, h: 0 };
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.clearRect(0, 0, w, h);
    if (!levelImgs[0]) return;
    const big = w > 820;
    const base = big ? Math.min(h * 0.92, w * 0.46) : Math.min(h * 0.52, w * 0.94);
    const diameter = base * zoom;
    // 文案淡出后把球心左移，让定位目标落在详情卡左侧的开阔区（平滑过渡避免动画跳变）
    const focusShift = 0.16 * clamp((zoom - 4) / 8, 0, 1);
    const cx = (big ? (0.72 - Math.min(0.18, (zoom - 1) * 0.075) - focusShift) * w : w * 0.5) + panX;
    // 移动端放大后详情卡占据下半屏，球心上移让目标落在上半屏可见区
    const cy = (big ? h * 0.5 : (0.3 - 0.1 * clamp((zoom - 4) / 8, 0, 1)) * h) + panY;
    const radius = diameter / 2;
    view = { cx, cy, radius, w, h };
    // 深度放大时淡出首页文案，把视野让给卫星影像
    stage?.classList.toggle('earth-zoomed', zoom >= 4);
    renderSphere(cx, cy, radius, w, h);

    // 经纬网格提示（极简，不绘制任何行政边界）
    ctx.save();
    ctx.strokeStyle = 'rgba(140,190,235,.10)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(cx, cy, radius, radius * Math.abs(Math.sin(lat0)) * 0.35, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    hovered = null;
    for (const c of clusters) {
      const p = project(c.lead || c.members[0], cx, cy, radius);
      if (p.z <= 0.09) continue;
      const r = ((c.kind === 's' ? 4.2 : 5.2) + Math.min(7, Math.sqrt(c.count) * 1.35) + Math.min(4, (zoom - 1) * 1.5)) * (big ? 1 : .8);
      const alpha = Math.min(1, (p.z - 0.09) * 6);
      const on = selected?.k === c.k;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.shadowBlur = on ? 28 : 16;
      ctx.shadowColor = c.kind === 's' ? 'rgba(255,86,91,.95)' : 'rgba(255,174,72,.9)';
      ctx.fillStyle = c.kind === 's' ? '#ff5a5f' : '#ffae48';
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = on ? 2.5 : 1.6;
      ctx.strokeStyle = on ? '#fff' : (c.kind === 's' ? 'rgba(255,255,255,.72)' : 'rgba(255,255,255,.62)');
      ctx.beginPath(); ctx.arc(p.x, p.y, r + (on ? 5 : 3), 0, Math.PI * 2); ctx.stroke();
      if (c.count > 1) {
        ctx.fillStyle = '#1a1008'; ctx.font = `700 ${big ? 10 : 9}px system-ui,sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(c.count).length > 2 ? '99+' : String(c.count), p.x, p.y + .5);
      }
      ctx.restore();
      c._x = p.x; c._y = p.y; c._r = r; c._z = p.z;
    }

    const lng = (((lon0 * R2D) % 360) + 540) % 360 - 180;
    if (coordBox) coordBox.textContent = `${T('中心', 'CENTRE')} ${coordText(lat0 * R2D, lng)} · ${zoom.toFixed(1)}×`;
  }

  function hitTest(x, y) {
    let best = null, bd = Infinity;
    for (const c of clusters) {
      if (c._z == null || c._z <= 0.09) continue;
      const d = Math.hypot(c._x - x, c._y - y);
      if (d < Math.max(16, c._r + 10) && d < bd) { bd = d; best = c; }
    }
    return best;
  }
  function localPoint(e) {
    const b = stage.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }

  /* ---------- 详情卡 ---------- */
  function previewSpan() { return zoom > 8 ? .25 : zoom > 4 ? 1.2 : zoom > 2 ? 5 : 14; }
  function bestImage() {
    for (let i = LEVELS.length - 1; i >= 0; i--) if (levelImgs[i]) return levelImgs[i];
    return null;
  }
  function previewCanvas(g) {
    const img = bestImage();
    if (!img?.naturalWidth) return '';
    return `<div class="earth-preview"><canvas id="earthPreviewCanvas" width="480" height="150"></canvas><span class="earth-cross"></span><span class="earth-preview-label">${T('卫星影像 · 位置预览', 'Satellite imagery · location preview')}</span></div>`;
  }
  function drawPreview(g) {
    const pc = document.getElementById('earthPreviewCanvas'), img = bestImage();
    if (!pc) return;
    const c = pc.getContext('2d');
    // 中国境内：用高德街道级瓦片画预览，与主图清晰度一致
    if (!outOfChina(g.lat, g.lng)) {
      wgs2gcj(g.lat, g.lng, gcjPair);
      const z = 15, f = tileXY(gcjPair[0], gcjPair[1], z), n = 2 ** z;
      const tx = Math.floor(f[0]), ty = Math.floor(f[1]);
      const sub = 1 + ((tx + ty) % 4);
      const url = `https://webst0${sub}.is.autonavi.com/appmaptile?style=6&x=${tx}&y=${ty}&z=${z}`;
      const im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = () => {
        if (!document.getElementById('earthPreviewCanvas')) return;
        const cxp = (f[0] - tx) * TS, cyp = (f[1] - ty) * TS;
        const sh = Math.min(96, TS), sw = Math.min(256, TS);
        const srcX = clamp(cxp - sw / 2, 0, TS - sw), srcY = clamp(cyp - sh / 2, 0, TS - sh);
        c.clearRect(0, 0, pc.width, pc.height);
        c.drawImage(im, srcX, srcY, sw, sh, 0, 0, pc.width, pc.height);
      };
      im.onerror = () => { if (img?.naturalWidth) drawNasaPreview(c, g, img); };
      im.src = url;
      return;
    }
    if (img?.naturalWidth) drawNasaPreview(c, g, img);
  }
  function drawNasaPreview(c, g, img) {
    const pc = c.canvas;
    const span = previewSpan();
    const sw = Math.max(8, span / 360 * img.naturalWidth);
    const sh = Math.max(8, span / 180 * img.naturalHeight);
    const sx = clamp(((g.lng + 180) / 360) * img.naturalWidth - sw / 2, 0, img.naturalWidth - sw);
    const sy = clamp(((90 - g.lat) / 180) * img.naturalHeight - sh / 2, 0, img.naturalHeight - sh);
    c.drawImage(img, sx, sy, sw, sh, 0, 0, pc.width, pc.height);
  }
  function renderDetail() {
    if (!detail) return;
    stage?.classList.toggle('has-detail', !!selected);
    if (!selected) { detail.hidden = true; detail.innerHTML = ''; return; }
    const lead = selected.lead || selected.members[0];
    const members = selected.members.slice(0, 8);
    const precision = lead.t === 's' ? T('名店精确坐标', 'Exact shop coordinate') : T('小吃区域中心坐标', 'Snack area centre');
    const rows = members.map(g => `<div class="earth-detail-group">
      <div class="earth-detail-ghead"><span class="earth-kind ${g.t === 's' ? 'shop' : 'area'}">${g.t === 's' ? T('名店', 'Shop') : T('区域', 'Area')}</span><strong>${esc(nameOf(g.n))}</strong><small>${esc(nameOf(g.r))} · ${coordText(g.lat, g.lng)}</small></div>
      <ul>${g.items.slice(0, 6).map(it => `<li><a href="${esc(hrefOf(it))}" target="_blank" rel="noopener"><span>${esc(nameOf(it.n))}</span><small>${esc(ZH ? it.ty || it.a?.zh : it.tyEn || it.a?.en || it.ty)}</small><b aria-hidden="true">↗</b></a></li>`).join('')}</ul>
      ${g.c > g.items.length ? `<p class="earth-more">${T(`此处共 ${g.c} 条，显示前 ${g.items.length} 条`, `${g.c} entries here · showing ${g.items.length}`)}</p>` : ''}
    </div>`).join('');
    detail.innerHTML = `<div class="earth-detail-head">
        <div><span class="earth-detail-kicker">${precision}</span><h2>${esc(nameOf(lead.n))}</h2><p>${esc(nameOf(lead.r))} · ${coordText(lead.lat, lead.lng)}</p></div>
        <button type="button" class="earth-close" aria-label="${T('关闭', 'Close')}" data-earth="close">×</button>
      </div>
      ${previewCanvas(lead)}
      <div class="earth-detail-body">${rows}</div>
      <div class="earth-detail-foot">
        <button type="button" class="earth-zoomhere" data-earth="zoomhere">${T('放大到此处', 'Zoom to this point')}</button>
        <a href="${esc(hrefOf(lead.items[0] || {}))}" target="_blank" rel="noopener">${lead.t === 's' ? T('打开名店', 'Open shop') : T('打开小吃', 'Open snack')} ↗</a>
      </div>`;
    detail.hidden = false;
    drawPreview(lead);
  }
  function selectCluster(c) {
    selected = c;
    renderDetail();
    if (window.innerWidth < 820) detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ---------- 搜索 ---------- */
  function renderResults() {
    if (!resultsBox) return;
    const q = query.trim().toLowerCase();
    if (!q) { resultsBox.hidden = true; resultsBox.innerHTML = ''; return; }
    const list = filteredGroups().slice(0, 9);
    resultsBox.innerHTML = list.length
      ? list.map(g => `<button type="button" class="sug-item" data-id="${esc(g.k)}"><span class="sug-name">${esc(nameOf(g.n))}</span><span class="sug-en">${esc(nameOf(g.r))}</span><span class="sug-tag">${g.t === 's' ? T('名店', 'Shop') : T('区域', 'Area')}</span></button>`).join('')
      : `<p class="sug-empty">${T('没有找到匹配的位置', 'No matching location')}</p>`;
    resultsBox.hidden = false;
    resultActive = -1;
  }
  function focusGroup(g) {
    if (!g) return;
    query = ''; if (searchInput) searchInput.value = '';
    if (resultsBox) { resultsBox.hidden = true; resultsBox.innerHTML = ''; resultActive = -1; }
    if (kind !== 'all' && kind !== g.t) setKind(g.t);
    else kindControls().forEach(btn => {
      const on = btn.dataset.kind === kind;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    rebuildClusters();
    flyTo(g.lat, g.lng, 14);
    selected = { k: g.k, lead: g, members: [g], count: g.c };
    renderDetail();
  }
  resultsBox?.addEventListener('click', e => {
    const b = e.target.closest('button[data-id]'); if (!b) return;
    focusGroup(groups.find(x => x.k === b.dataset.id));
  });
  searchInput?.addEventListener('input', () => {
    query = searchInput.value || '';
    rebuildClusters();
    renderResults();
    dirty = true;
  });
  searchInput?.addEventListener('focus', renderResults);
  searchInput?.addEventListener('keydown', e => {
    const items = resultsBox ? [...resultsBox.querySelectorAll('.sug-item')] : [];
    if (!resultsBox?.hidden && items.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      resultActive = e.key === 'ArrowDown'
        ? (resultActive + 1) % items.length
        : (resultActive <= 0 ? items.length - 1 : resultActive - 1);
      items.forEach((el, i) => el.classList.toggle('is-active', i === resultActive));
      items[resultActive].scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (resultActive >= 0 && items[resultActive]) items[resultActive].click();
      else focusGroup(filteredGroups()[0]);
    }
    if (e.key === 'Escape' && resultsBox) { resultsBox.hidden = true; resultsBox.innerHTML = ''; resultActive = -1; }
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('.search-box') && resultsBox) resultsBox.hidden = true;
  });
  document.addEventListener('click', e => {
    const b = e.target.closest('#earthHome [data-kind], #earthExplorebar [data-kind]'); if (!b) return;
    setKind(b.dataset.kind);
  });

  /* ---------- 交互 ---------- */
  const pointers = new Map();
  let down = null, pinch = null;
  canvas.addEventListener('pointerdown', e => {
    if (failed) return;
    interacting = true; lastInput = performance.now(); anim = null;
    canvas.setPointerCapture(e.pointerId);
    const p = localPoint(e);
    pointers.set(e.pointerId, p);
    down = { x: p.x, y: p.y, lon: lon0, lat: lat0, px: panX, py: panY, moved: 0, shift: e.shiftKey || e.button === 2 };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom };
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (failed) return;
    const p = localPoint(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (pointers.size >= 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setZoom(pinch.z * (d / Math.max(12, pinch.d)));
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (pinch.mx != null) { panX += mx - pinch.mx; panY += my - pinch.my; }
      pinch.mx = mx; pinch.my = my;
      lastInput = performance.now();
      return;
    }
    if (down) {
      const dx = p.x - down.x, dy = p.y - down.y;
      down.moved = Math.max(down.moved, Math.hypot(dx, dy));
      if (down.shift || e.pointerType === 'mouse' && e.buttons === 2) {
        panX = down.px + dx; panY = down.py + dy;
      } else {
        const k = 0.0042 / Math.sqrt(zoom);
        lon0 = down.lon - dx * k;
        lat0 = clamp(down.lat + dy * k, -75 * D2R, 75 * D2R);
      }
      lastInput = performance.now(); dirty = true;
      if (tip) tip.hidden = true;
      return;
    }
    const c = hitTest(p.x, p.y);
    if (c !== hovered) {
      hovered = c;
      if (c && tip) {
        const g = c.lead || c.members[0];
        tip.innerHTML = `<strong>${esc(nameOf(g.n))}</strong><span>${esc(nameOf(g.r))} · ${T('点击定位', 'Tap to locate')}</span>`;
        tip.style.left = clamp(c._x + 14, 8, view.w - 210) + 'px';
        tip.style.top = clamp(c._y - 44, 8, view.h - 60) + 'px';
        tip.hidden = false;
      } else if (tip) tip.hidden = true;
      canvas.style.cursor = c ? 'pointer' : 'grab';
    }
  });
  const endPointer = e => {
    if (!pointers.has(e.pointerId)) return;
    const p = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (down && pointers.size === 0) {
      if (down.moved < 7) {
        const c = hitTest(p.x, p.y);
        if (c) selectCluster(c); else { selected = null; renderDetail(); }
      }
      down = null;
    }
    interacting = false; lastInput = performance.now(); dirty = true;
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => { if (tip) tip.hidden = true; hovered = null; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => {
    if (failed) return;
    e.preventDefault();
    setZoom(zoom * Math.exp(-e.deltaY * 0.0014));
    lastInput = performance.now();
  }, { passive: false });
  canvas.addEventListener('keydown', e => {
    if (failed) return;
    const k = 6 * D2R / Math.sqrt(zoom);
    if (e.key === 'ArrowLeft') lon0 += k;
    else if (e.key === 'ArrowRight') lon0 -= k;
    else if (e.key === 'ArrowUp') lat0 = clamp(lat0 + k, -75 * D2R, 75 * D2R);
    else if (e.key === 'ArrowDown') lat0 = clamp(lat0 - k, -75 * D2R, 75 * D2R);
    else if (e.key === '+' || e.key === '=') setZoom(zoom * 1.5);
    else if (e.key === '-') setZoom(zoom / 1.5);
    else if (e.key === 'Escape') { selected = null; renderDetail(); }
    else return;
    e.preventDefault(); interacting = true; lastInput = performance.now(); dirty = true;
  });

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-earth]'); if (!b) return;
    const act = b.dataset.earth;
    if (act === 'in') setZoom(zoom * 1.5);
    else if (act === 'out') setZoom(zoom / 1.5);
    else if (act === 'reset') resetView();
    else if (act === 'pause') {
      paused = !paused;
      b.textContent = paused ? '▶' : 'Ⅱ';
      b.title = paused ? T('继续自转', 'Resume rotation') : T('暂停自转', 'Pause rotation');
    } else if (act === 'close') { selected = null; renderDetail(); }
    else if (act === 'zoomhere' && selected) {
      const g = selected.lead || selected.members[0];
      flyTo(g.lat, g.lng, Math.max(220, zoom));
    }
    interacting = false; lastInput = performance.now(); dirty = true;
  });

  /* ---------- 主循环 ---------- */
  let last = performance.now(), lastDraw = 0;
  function frame(now) {
    const dt = Math.min(now - last, 90); last = now;
    if (anim) {
      const t = clamp((now - anim.t0) / anim.ms, 0, 1);
      const e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      lon0 = anim.from[0] + (anim.to[0] - anim.from[0]) * e;
      lat0 = anim.from[1] + (anim.to[1] - anim.from[1]) * e;
      zoom = anim.from[2] + (anim.to[2] - anim.from[2]) * e;
      panX = anim.from[3] + (anim.to[3] - anim.from[3]) * e;
      panY = anim.from[4] + (anim.to[4] - anim.from[4]) * e;
      dirty = true;
      if (t >= 1) anim = null;
    } else if (!paused && !interacting && zoom < 1.6 && now - lastInput > 9000) {
      lon0 -= dt * (Math.PI * 2 / 110000);
      dirty = true;
    }
    if (dirty && now - lastDraw > 34) { draw(); lastDraw = now; dirty = false; }
    requestAnimationFrame(frame);
  }
  if (!failed) requestAnimationFrame(frame);
}
