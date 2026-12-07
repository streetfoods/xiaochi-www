// 首页可交互卫星地球：本地 NASA Blue Marble 影像 + Canvas 2D 球面渲染
// 支持拖拽旋转、滚轮/双指缩放、平移、点位聚合、点击定位与内容直达。零 Key、零第三方瓦片。
import { net } from './net.js';

const root = document.getElementById('earthHome');
if (root) {
  const ZH = !/^en\b/i.test(document.documentElement.lang || '');
  const T = (zh, en) => (ZH ? zh : en);
  const stage = document.getElementById('earthStage');
  const canvas = document.getElementById('earthCanvas');
  const fallback = document.getElementById('earthFallback');
  const mapBox = document.getElementById('earthMap');
  const pauseBtn = document.getElementById('earthPause');
  const tip = document.getElementById('earthTip');
  const detail = document.getElementById('earthDetail');
  const coordBox = document.getElementById('earthCoord');
  const searchInput = document.getElementById('earthSearch');
  const resultsBox = document.getElementById('earthResults');
  const filterBar = document.getElementById('earthExplorebar');
  const TEX_URL = new URL('../img/earth-blue-marble.webp', import.meta.url).href;
  const DATA_URL = new URL('../../data/globe.json', import.meta.url).href;
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nameOf = o => (ZH ? o?.zh || o?.en : o?.en || o?.zh) || '';
  const hrefOf = it => (ZH ? it.z : it.e) || it.z;

  let groups = [], clusters = [], query = '', kind = 'all', selected = null, hovered = null;
  let dataReady = false, failed = false;
  const ctx = canvas?.getContext('2d');
  if (!ctx) failed = true;

  function useFallback() {
    failed = true;
    if (mapBox) mapBox.style.display = 'none';
    if (fallback) fallback.hidden = false;
    if (pauseBtn) pauseBtn.hidden = true;
    if (filterBar) filterBar.style.display = 'none';
  }

  /* ---------- 卫星贴图 ---------- */
  const img = new Image();
  img.decoding = 'async';
  let tex = null, tw = 2048, th = 1024;
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = tw; c.height = th;
      const tc = c.getContext('2d', { willReadFrequently: true });
      tc.drawImage(img, 0, 0, tw, th);
      tex = tc.getImageData(0, 0, tw, th).data;
      dirty = true;
    } catch { useFallback(); }
  };
  img.onerror = useFallback;
  img.src = TEX_URL;

  /* ---------- 视角状态：中心经度 / 中心纬度 / 缩放 / 平移 ---------- */
  let lon0 = 105 * D2R, lat0 = 22 * D2R, zoom = 1, panX = 0, panY = 0;
  let paused = false, interacting = false, lastInput = 0, dirty = true;
  let anim = null;

  function setZoom(v) {
    zoom = clamp(v, 1, 4.2);
    if (zoom <= 1.001) { panX = 0; panY = 0; }
    rebuildClusters();
    dirty = true;
  }
  function resetView() {
    anim = { from: [lon0, lat0, zoom, panX, panY], to: [105 * D2R, 22 * D2R, 1, 0, 0], t0: performance.now(), ms: 620 };
    selected = null; renderDetail();
    dirty = true;
  }
  function flyTo(lat, lng, z = 3.1) {
    let d = lng * D2R - lon0;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    anim = { from: [lon0, lat0, zoom, panX, panY], to: [lon0 + d, lat * D2R, clamp(z, 1, 4.2), 0, 0], t0: performance.now(), ms: 760 };
    lastInput = performance.now();
    dirty = true;
  }
  function coordText(lat, lng) {
    const ns = lat >= 0 ? T('N', 'N') : T('S', 'S'), ew = lng >= 0 ? T('E', 'E') : T('W', 'W');
    return `${Math.abs(lat).toFixed(3)}°${ns} · ${Math.abs(lng).toFixed(3)}°${ew}`;
  }

  /* ---------- 数据与聚合 ---------- */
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
    const step = zoom < 1.5 ? 4 : zoom < 2.2 ? 1.5 : zoom < 3 ? 0.45 : 0.08;
    const q = query.trim().toLowerCase();
    const map = new Map();
    for (const g of groups) {
      if (kind !== 'all' && g.t !== kind) continue;
      if (q && !g._low.includes(q)) continue;
      const k = Math.round(g.lat / step) + '|' + Math.round(g.lng / step);
      let c = map.get(k);
      if (!c) {
        c = { k, lat: 0, lng: 0, members: [], count: 0, heat: 0, kind: g.t };
        map.set(k, c);
      }
      c.members.push(g);
      c.count += g.c;
      if (g.heat > c.heat) {
        c.heat = g.heat;
        c.lat = g.lat; c.lng = g.lng;
        c.lead = g;
        c.kind = g.t;
      }
    }
    clusters = [...map.values()];
    if (selected && !clusters.some(c => c.members.includes(selected.members?.[0]))) { selected = null; renderDetail(); }
  }

  function filteredGroups() {
    const q = query.trim().toLowerCase();
    return groups.filter(g => (kind === 'all' || g.t === kind) && (!q || g._low.includes(q)));
  }

  /* ---------- 球面渲染 ---------- */
  const off = document.createElement('canvas');
  const octx = off.getContext('2d');
  let oimg = null, obuf = null, SPH = 0, R = 0, sxArr = null, syArr = null;

  function prepareSphere(size) {
    if (size === SPH) return;
    SPH = size; R = SPH / 2 - 1;
    off.width = SPH; off.height = SPH;
    oimg = octx.createImageData(SPH, SPH);
    obuf = oimg.data;
    sxArr = new Float32Array(SPH); syArr = new Float32Array(SPH);
    for (let i = 0; i < SPH; i++) { sxArr[i] = (i - R) / R; syArr[i] = (R - i) / R; }
  }

  function renderSphere() {
    const d = obuf, cosL = Math.cos(lon0), sinL = Math.sin(lon0), cosB = Math.cos(lat0), sinB = Math.sin(lat0);
    for (let y = 0; y < SPH; y++) {
      const yy = syArr[y], yy2 = yy * yy;
      for (let x = 0; x < SPH; x++) {
        const i = (y * SPH + x) * 4;
        const xx = sxArr[x], r2 = xx * xx + yy2;
        if (r2 > 1) { d[i + 3] = 0; continue; }
        const z = Math.sqrt(1 - r2);
        const rz = -yy * sinB + z * cosB;
        const wy = yy * cosB + z * sinB;
        const wx = xx * cosL + rz * sinL;
        const wz = -xx * sinL + rz * cosL;
        const lat = Math.asin(clamp(wy, -1, 1)) * R2D;
        const lng = Math.atan2(wx, wz) * R2D;
        let u = Math.floor((lng + 180) / 360 * tw) % tw; if (u < 0) u += tw;
        let v = Math.floor((90 - lat) / 180 * th); v = clamp(v, 0, th - 1);
        const ti = (v * tw + u) * 4;
        const diff = Math.max(0, xx * -0.35 + yy * 0.32 + z * 0.88);
        const light = 0.56 + 0.58 * diff;
        const rim = Math.pow(1 - z, 4);
        d[i] = Math.min(255, tex[ti] * light + 24 * rim);
        d[i + 1] = Math.min(255, tex[ti + 1] * light + 68 * rim);
        d[i + 2] = Math.min(255, tex[ti + 2] * light + 138 * rim);
        d[i + 3] = 255;
      }
    }
    octx.putImageData(oimg, 0, 0);
  }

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

  let view = { cx: 0, cy: 0, radius: 0, w: 0, h: 0 };
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.clearRect(0, 0, w, h);
    if (!tex) return;
    const big = w > 820;
    const base = big ? Math.min(h * 0.92, w * 0.46) : Math.min(h * 0.44, w * 0.86);
    const diameter = base * zoom;
    const cx = (big ? (0.72 - Math.min(0.18, (zoom - 1) * 0.075)) * w : w * 0.5) + panX;
    const cy = (big ? h * 0.5 : h * 0.27) + panY;
    const radius = diameter / 2;
    view = { cx, cy, radius, w, h };

    prepareSphere(clamp(Math.round(base * Math.min(zoom, 3) * 0.95), 340, 760));
    renderSphere();
    ctx.save();
    ctx.shadowColor = 'rgba(48,128,214,.42)'; ctx.shadowBlur = 38;
    ctx.drawImage(off, cx - radius, cy - radius, diameter, diameter);
    ctx.restore();

    // 经纬网格提示（极简，不绘制任何行政边界）
    ctx.save();
    ctx.strokeStyle = 'rgba(140,190,235,.10)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(cx, cy, radius, radius * Math.abs(Math.sin(lat0)) * 0.35, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    hovered = null;
    for (const c of clusters) {
      const p = project(c.lead || c.members[0], cx, cy, radius);
      if (p.z <= 0.09) continue;
      const r = (c.kind === 's' ? 4.2 : 5.2) + Math.min(7, Math.sqrt(c.count) * 1.35) + Math.min(4, (zoom - 1) * 1.5);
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
        ctx.fillStyle = '#1a1008'; ctx.font = '700 10px system-ui,sans-serif';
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
  function previewCanvas(g) {
    if (!img?.complete || !img.naturalWidth) return '';
    const span = zoom > 2.4 ? 1.6 : zoom > 1.6 ? 5 : 14;
    const sx = ((g.lng + 180) / 360) * img.naturalWidth;
    const sy = ((90 - g.lat) / 180) * img.naturalHeight;
    const sw = Math.max(8, span / 360 * img.naturalWidth);
    const sh = Math.max(8, span / 180 * img.naturalHeight);
    const left = clamp(sx - sw / 2, 0, img.naturalWidth - sw);
    const top = clamp(sy - sh / 2, 0, img.naturalHeight - sh);
    return `<div class="earth-preview"><canvas id="earthPreviewCanvas" width="480" height="150"></canvas><span class="earth-cross"></span><span class="earth-preview-label">${T('卫星影像 · 位置预览', 'Satellite imagery · location preview')}</span></div>`;
  }
  function drawPreview(g) {
    const pc = document.getElementById('earthPreviewCanvas');
    if (!pc || !img?.naturalWidth) return;
    const c = pc.getContext('2d');
    const span = zoom > 2.4 ? 1.6 : zoom > 1.6 ? 5 : 14;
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
        ${lead.t === 's'
          ? `<a href="${esc(hrefOf(lead.items[0] || {}))}" target="_blank" rel="noopener">${T('打开名店', 'Open shop')} ↗</a>`
          : `<a href="${esc(hrefOf(lead.items[0] || {}))}" target="_blank" rel="noopener">${T('打开小吃', 'Open snack')} ↗</a>`}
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
      ? list.map(g => `<button type="button" data-id="${esc(g.k)}"><span class="earth-kind ${g.t === 's' ? 'shop' : 'area'}">${g.t === 's' ? T('店', 'Shop') : T('区', 'Area')}</span><span>${esc(nameOf(g.n))}</span><small>${esc(nameOf(g.r))}</small></button>`).join('')
      : `<p>${T('没有找到匹配的位置', 'No matching location')}</p>`;
    resultsBox.hidden = false;
  }
  resultsBox?.addEventListener('click', e => {
    const b = e.target.closest('button[data-id]'); if (!b) return;
    const g = groups.find(x => x.k === b.dataset.id); if (!g) return;
    query = ''; if (searchInput) searchInput.value = '';
    resultsBox.hidden = true;
    kind = 'all';
    filterBar?.querySelectorAll('[data-kind]').forEach(btn => btn.classList.toggle('on', btn.dataset.kind === 'all'));
    rebuildClusters();
    flyTo(g.lat, g.lng, 3.2);
    selected = { k: g.k, lead: g, members: [g], count: g.c };
    renderDetail();
  });
  searchInput?.addEventListener('input', () => {
    query = searchInput.value || '';
    rebuildClusters();
    renderResults();
    dirty = true;
  });
  searchInput?.addEventListener('focus', renderResults);
  document.addEventListener('click', e => {
    if (!e.target.closest('.earth-searchbox') && resultsBox) resultsBox.hidden = true;
  });

  filterBar?.addEventListener('click', e => {
    const b = e.target.closest('[data-kind]'); if (!b) return;
    kind = b.dataset.kind;
    filterBar.querySelectorAll('[data-kind]').forEach(x => x.classList.toggle('on', x === b));
    selected = null; renderDetail();
    rebuildClusters(); dirty = true;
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
      if (down.shift || zoom > 1.02 && e.pointerType === 'mouse' && e.buttons === 2) {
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
    interacting = false; lastInput = performance.now();
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => { if (tip) tip.hidden = true; hovered = null; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => {
    if (failed) return;
    e.preventDefault();
    setZoom(zoom * Math.exp(-e.deltaY * 0.0011));
    lastInput = performance.now();
  }, { passive: false });
  canvas.addEventListener('keydown', e => {
    if (failed) return;
    const k = 6 * D2R;
    if (e.key === 'ArrowLeft') lon0 += k;
    else if (e.key === 'ArrowRight') lon0 -= k;
    else if (e.key === 'ArrowUp') lat0 = clamp(lat0 + k, -75 * D2R, 75 * D2R);
    else if (e.key === 'ArrowDown') lat0 = clamp(lat0 - k, -75 * D2R, 75 * D2R);
    else if (e.key === '+' || e.key === '=') setZoom(zoom * 1.25);
    else if (e.key === '-') setZoom(zoom / 1.25);
    else if (e.key === 'Escape') { selected = null; renderDetail(); }
    else return;
    e.preventDefault(); interacting = true; lastInput = performance.now(); dirty = true;
  });

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-earth]'); if (!b) return;
    const act = b.dataset.earth;
    if (act === 'in') setZoom(zoom * 1.35);
    else if (act === 'out') setZoom(zoom / 1.35);
    else if (act === 'reset') resetView();
    else if (act === 'pause') {
      paused = !paused;
      b.textContent = paused ? '▶' : 'Ⅱ';
      b.title = paused ? T('继续自转', 'Resume rotation') : T('暂停自转', 'Pause rotation');
    } else if (act === 'close') { selected = null; renderDetail(); }
    else if (act === 'zoomhere' && selected) {
      const g = selected.lead || selected.members[0];
      flyTo(g.lat, g.lng, Math.max(3.2, zoom));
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
