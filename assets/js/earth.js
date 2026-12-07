// 首页地球：本地托管公有领域卫星影像（NASA Blue Marble）+ Canvas 2D 球面渲染 + 经纬度内容点位
// 无第三方地图服务、无 Key、无国界标注；点位仅为内容入口。兼容所有设备，无 WebGL 依赖。
const root = document.getElementById('earthHome');
if (root) {
  const canvas = document.getElementById('earthCanvas');
  const layer = document.getElementById('earthLayer');
  const fallback = document.getElementById('earthFallback');
  const mapBox = document.getElementById('earthMap');
  const pauseBtn = document.getElementById('earthPause');
  const TEX = '/assets/img/earth-blue-marble.webp';
  let payload = {};
  try { payload = JSON.parse(document.getElementById('earthData')?.textContent || '{}'); } catch { payload = {}; }
  const allPoints = Array.isArray(payload.points) ? payload.points : [];

  function pickPoints(list, maxPerRegion, total) {
    const counts = new Map(), out = [];
    for (const p of list.slice().sort((a, b) => (b.heat || 0) - (a.heat || 0))) {
      const k = p.regionKey || 'other';
      if ((counts.get(k) || 0) >= maxPerRegion) continue;
      out.push(p); counts.set(k, (counts.get(k) || 0) + 1);
      if (out.length >= total) break;
    }
    return out;
  }
  const points = pickPoints(allPoints, 3, 70);

  const useFallback = () => {
    if (mapBox) mapBox.style.display = 'none';
    if (fallback) fallback.hidden = false;
    if (pauseBtn) pauseBtn.hidden = true;
    if (layer) layer.style.display = 'none';
  };

  const ctx = canvas.getContext('2d');
  if (!ctx) { useFallback(); }
  else {
    const D2R = Math.PI / 180;
    // 经纬度 → 球面单位向量（贴图 u=(lng+180)/360, v=(90-lat)/180）
    function latLngVec(lat, lng) {
      const phi = (90 - lat) * D2R, theta = (lng + 180) * D2R;
      return [Math.sin(phi) * Math.cos(theta), Math.cos(phi), -Math.sin(phi) * Math.sin(theta)];
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    let tex = null, tw = 0, th = 0, tdata = null;
    img.onload = () => {
      const c = document.createElement('canvas');
      tw = 1024; th = 512;
      c.width = tw; c.height = th;
      const tc = c.getContext('2d', { willReadFrequently: true });
      tc.drawImage(img, 0, 0, tw, th);
      try { tdata = tc.getImageData(0, 0, tw, th).data; tex = true; }
      catch { useFallback(); }
    };
    img.onerror = useFallback;
    img.src = TEX;

    // 点位 DOM：仅热度靠前少数显示名称，避免堆叠
    const named = new Set(points.slice(0, 12).map(p => p.id));
    const marks = points.map(p => {
      const a = document.createElement('a');
      a.className = 'earth-mark ' + (p.kind === 'shop' ? 'shop' : 'snack');
      a.href = p.href;
      a.title = p.name + (p.region ? ' · ' + p.region : '');
      a.setAttribute('aria-label', p.name);
      a.innerHTML = '<i></i>' + (named.has(p.id) ? '<span>' + (p.name || '').replace(/[<>&]/g, '') + '</span>' : '');
      layer.appendChild(a);
      return { el: a, vec: latLngVec(p.lat, p.lng) };
    });

    let rot = 0, paused = false, last = performance.now();
    const SPEED = Math.PI * 2 / 72000;
    pauseBtn?.addEventListener('click', () => {
      paused = !paused;
      pauseBtn.textContent = paused ? (document.documentElement.lang === 'en' ? 'Resume' : '继续') : (document.documentElement.lang === 'en' ? 'Pause' : '暂停');
    });

    // 球面 CPU 渲染：离屏低分辨率球 + 放大，控制开销
    const SPH = 380; // 球体渲染分辨率（正方形）
    const off = document.createElement('canvas'); off.width = SPH; off.height = SPH;
    const octx = off.getContext('2d');
    const oimg = octx.createImageData(SPH, SPH);
    const obuf = oimg.data;
    const R = SPH / 2 - 1;
    // 预计算球面每个像素的 phi/余弦/可见性（球体正对相机，绕 Y 自转只影响 u）
    const sy = new Float32Array(SPH), sx = new Float32Array(SPH);
    for (let y = 0; y < SPH; y++) sy[y] = (R - y) / R;
    for (let x = 0; x < SPH; x++) sx[x] = (x - R) / R;

    function renderSphere() {
      const d = obuf;
      for (let y = 0; y < SPH; y++) {
        const yy = sy[y], yy2 = yy * yy;
        for (let x = 0; x < SPH; x++) {
          const idx = (y * SPH + x) * 4;
          const xx = sx[x], r2 = xx * xx + yy2;
          if (r2 > 1) { d[idx + 3] = 0; continue; }
          const z = Math.sqrt(1 - r2);
          // 球面法线 (xx, yy, z)；绕 Y 旋转 rot 取纹理经度
          const rx = xx * Math.cos(rot) + z * Math.sin(rot);
          const rz = -xx * Math.sin(rot) + z * Math.cos(rot);
          const lat = Math.asin(Math.max(-1, Math.min(1, yy))) / D2R;
          const lng = Math.atan2(rx, rz) / D2R - 180;
          let u = Math.floor((lng + 180) / 360 * tw) % tw; if (u < 0) u += tw;
          let v = Math.floor((90 - lat) / 180 * th); v = Math.max(0, Math.min(th - 1, v));
          const ti = (v * tw + u) * 4;
          // 光照：法线与光源方向点积 + 边缘大气
          const light = 0.66 + 0.5 * Math.max(0, xx * -0.35 + yy * 0.3 + z * 0.88);
          const rim = Math.pow(1 - z, 4);
          d[idx]     = Math.min(255, tdata[ti]     * light + 30 * rim);
          d[idx + 1] = Math.min(255, tdata[ti + 1] * light + 78 * rim);
          d[idx + 2] = Math.min(255, tdata[ti + 2] * light + 150 * rim);
          d[idx + 3] = 255;
        }
      }
      octx.putImageData(oimg, 0, 0);
    }

    function frame(now) {
      const dt = Math.min(now - last, 100); last = now;
      if (!paused) rot += dt * SPEED;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.clearRect(0, 0, w, h);
      if (tex) {
        renderSphere();
        const big = w > 820;
        // 桌面偏右大球；移动端顶部居中稍小，文案在下方
        const diameter = big ? Math.min(h * 0.92, w * 0.44) : Math.min(h * 0.42, w * 0.78);
        const cx = big ? w * 0.72 : w * 0.5;
        const cy = big ? h * 0.5 : h * 0.27;
        ctx.drawImage(off, cx - diameter / 2, cy - diameter / 2, diameter, diameter);
        // 点位：正对相机的半球（球面 z>0），投影到屏幕
        for (const m of marks) {
          const v = m.vec;
          // 旋转后的 z（朝向相机分量）
          const rz = -v[0] * Math.sin(rot) + v[2] * Math.cos(rot);
          if (rz <= 0.12) { m.el.style.opacity = '0'; m.el.style.pointerEvents = 'none'; continue; }
          const rx = v[0] * Math.cos(rot) + v[2] * Math.sin(rot);
          const py = v[1];
          const px = cx + rx * diameter / 2;
          const y = cy - py * diameter / 2;
          m.el.style.opacity = String(Math.min(1, (rz - 0.12) * 5));
          m.el.style.pointerEvents = 'auto';
          m.el.style.transform = `translate(${px.toFixed(1)}px,${y.toFixed(1)}px)`;
        }
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }
}
