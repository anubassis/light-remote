/*
 * House preview: a night-time house with the string lights along the roof/eaves/door and the curtain in the front window.
 * app.js feeds it the same frames it sends to the lights (or would send, when nothing is connected).
 * Built-in patterns that run inside the lights (string "On the lights", curtain scenes, curtain scrolling words) cannot be read back,
 * so they are simulated here and flagged as approximate.
 */
(function (g) {
  'use strict';
  const VW = 400, VH = 260;
  const WIN = { x: 118, y: 152, w: 68, h: 64 };
  const PATHS = {
    roof: [[72, 140], [200, 62], [328, 140]],
    eaves: [[72, 140], [200, 62], [328, 140], [72, 140]],
    door: [[241, 225], [241, 166], [289, 166], [289, 225]]
  };
  const mod = (a, m) => ((a % m) + m) % m;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function hsv(h, s, v) { const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5) * 255, f(3) * 255, f(1) * 255]; }
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const rgb = (c, f = 1) => `rgb(${Math.round(clamp(c[0] * f, 0, 255))},${Math.round(clamp(c[1] * f, 0, 255))},${Math.round(clamp(c[2] * f, 0, 255))})`;

  // The string lights' own patterns are unknown, so this is a stand-in: five looks, chosen by pattern number.
  function simString(sim, n, sec) {
    const pal = sim.pal && sim.pal.length ? sim.pal : [[255, 0, 0], [0, 255, 0]], m = pal.length;
    const period = 5 * Math.pow(0.04, (clamp(sim.speed, 1, 100) - 1) / 99), step = sec / period, dir = sim.reverse ? -1 : 1, out = new Array(n);
    switch (mod(sim.id | 0, 5)) {
      case 0: { const c = pal[mod(Math.floor(step), m)]; for (let i = 0; i < n; i++) out[i] = c; break; }
      case 1: { const a = pal[mod(Math.floor(step), m)], b = pal[mod(Math.floor(step) + 1, m)], c = mix(a, b, step - Math.floor(step)); for (let i = 0; i < n; i++) out[i] = c; break; }
      case 2: for (let i = 0; i < n; i++) out[i] = pal[mod(i + Math.floor(step), m)]; break;
      case 3: for (let i = 0; i < n; i++) out[i] = pal[mod(Math.floor(mod(i - dir * step * 6, n) / 3), m)]; break;
      default: for (let i = 0; i < n; i++) { const k = Math.floor(step * 2 + ((i * 2654435761) >>> 0) % 7); out[i] = pal[mod(k + ((i * 40503) >>> 0), m)]; }
    }
    return out;
  }

  function HousePreview(canvas, hooks = {}) {
    const ctx = canvas.getContext('2d');
    const P = { str: null, cur: null, toStr: true, toCur: false, power: false, bri: 80, curDim: 1, count: 50, layout: 'roof', live: false };
    let dirty = true, raf = 0, visible = true, last = 0, minGap = 50, ema = 4, stat = { draws: 0, ms: 0 }, full = false;
    let stat_ = null, scale = 1, ox = 0, oy = 0, cw = 0, ch = 0, dpr = 1;
    let posKey = '', pos = [], radius = 1.5;
    const small = document.createElement('canvas'), sctx = small.getContext('2d');
    let smallImg = null, grid = { c: null, key: '' };
    let textCache = { src: null, on: null };

    function dotPositions() {
      const key = P.layout + ':' + P.count; if (key === posKey) return pos;
      const path = PATHS[P.layout] || PATHS.roof, seg = [], n = Math.max(1, P.count);
      let L = 0; for (let i = 1; i < path.length; i++) { const d = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]); seg.push(d); L += d; }
      pos = new Array(n);
      for (let k = 0; k < n; k++) {
        let d = (k + 0.5) / n * L, i = 0; while (i < seg.length - 1 && d > seg[i]) { d -= seg[i]; i++; }
        const t = d / seg[i], a = path[i], b = path[i + 1]; pos[k] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      }
      radius = clamp(L / n * 0.42, 0.9, 2.7); posKey = key; return pos;
    }

    /* ----- static scenery ----- */
    let bg = null;
    function buildStatic() {
      bg = document.createElement('canvas'); bg.width = cw; bg.height = ch; const b = bg.getContext('2d');
      b.setTransform(scale, 0, 0, scale, ox, oy);
      const top = -oy / scale, bottom = (ch - oy) / scale, left = -ox / scale, right = (cw - ox) / scale;
      const sky = b.createLinearGradient(0, top, 0, 225); sky.addColorStop(0, '#05070f'); sky.addColorStop(1, '#16213a');
      b.fillStyle = sky; b.fillRect(left, top, right - left, 225 - top);
      let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
      b.fillStyle = '#fff'; for (let i = 0; i < 70; i++) { b.globalAlpha = 0.25 + rnd() * 0.6; const x = left + rnd() * (right - left), y = top + rnd() * (200 - top); b.fillRect(x, y, 1, 1); }
      b.globalAlpha = 1; b.fillStyle = '#e9edf5'; b.beginPath(); b.arc(342, 40, 11, 0, 7); b.fill(); b.fillStyle = '#05070f'; b.beginPath(); b.arc(347, 37, 10, 0, 7); b.fill();
      b.fillStyle = '#0b1410'; b.fillRect(left, 225, right - left, bottom - 225);          // lawn
      b.fillStyle = '#101c16'; b.fillRect(left, 225, right - left, 3);
      // trees
      b.fillStyle = '#08100d'; [[40, 225, 24, 58], [362, 225, 20, 48]].forEach(([x, y, w, h]) => { b.beginPath(); b.moveTo(x - w, y); b.lineTo(x, y - h); b.lineTo(x + w, y); b.fill(); });
      // house
      b.fillStyle = '#1b2230'; b.fillRect(90, 140, 220, 85);
      b.fillStyle = '#272f40'; b.fillRect(90, 140, 220, 3);
      b.fillStyle = '#10151f'; b.beginPath(); b.moveTo(66, 142); b.lineTo(200, 58); b.lineTo(334, 142); b.closePath(); b.fill();
      b.strokeStyle = '#2a3347'; b.lineWidth = 1.2; b.stroke();
      b.fillStyle = '#10151f'; b.fillRect(262, 72, 16, 40);
      // door + window
      b.fillStyle = '#2c2216'; b.fillRect(245, 170, 40, 55); b.fillStyle = '#c9a24a'; b.beginPath(); b.arc(279, 199, 1.6, 0, 7); b.fill();
      b.fillStyle = '#0b0f18'; b.fillRect(WIN.x - 4, WIN.y - 4, WIN.w + 8, WIN.h + 8);
      b.fillStyle = '#2a3347'; b.fillRect(WIN.x - 5, WIN.y + WIN.h + 4, WIN.w + 10, 3);
    }

    function resize() {
      const r = canvas.getBoundingClientRect(); if (!r.width || !r.height) return;
      dpr = Math.min(window.devicePixelRatio || 1, full ? 2 : 2);
      cw = Math.round(r.width * dpr); ch = Math.round(r.height * dpr);
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
      scale = Math.min(cw / VW, ch / VH); ox = (cw - VW * scale) / 2; oy = full ? Math.max(0, (ch - VH * scale) * 0.42) : (ch - VH * scale) / 2;
      buildStatic(); grid.key = ''; dirty = true; kick();
    }

    /* ----- per-frame ----- */
    const dark = [14, 18, 28];
    function curColors(W, H, t) { // returns Uint8ClampedArray RGBA W*H
      const d = smallImg.data, f = clamp(P.bri / 100 * P.curDim, 0, 1), c = P.cur, sec = t / 1000;
      const put = (i, col, k = 1) => { d[i * 4] = col[0] * f * k; d[i * 4 + 1] = col[1] * f * k; d[i * 4 + 2] = col[2] * f * k; d[i * 4 + 3] = 255; };
      const N = W * H;
      if (!c || !P.toCur || !P.power) { for (let i = 0; i < N; i++) { d[i * 4] = 12; d[i * 4 + 1] = 15; d[i * 4 + 2] = 24; d[i * 4 + 3] = 255; } return; }
      if (c.solid) { for (let i = 0; i < N; i++) put(i, c.solid); }
      else if (c.frame) {
        const fw = c.frame.W, fh = c.frame.H, px = c.frame.px;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = px[Math.min(fh - 1, Math.floor(y * fh / H)) * fw + Math.min(fw - 1, Math.floor(x * fw / W))]; put(y * W + x, p || dark); }
      } else if (c.cycle) {
        const cols = c.cycle.colors, m = cols.length, ms = Math.max(120, c.cycle.ms || 800), s = sec * 1000 / ms, a = cols[mod(Math.floor(s), m)];
        const col = c.cycle.mode === 4 ? mix(a, cols[mod(Math.floor(s) + 1, m)], s - Math.floor(s)) : a; for (let i = 0; i < N; i++) put(i, col);
      } else if (c.text) {
        const T = c.text; if (textCache.src !== T) { const per = Math.ceil(T.height / 8), on = new Uint8Array(T.width * T.height); for (let x = 0; x < T.width; x++) for (let y = 0; y < T.height; y++) if (T.bitmap[x * per + (y >> 3)] & (128 >> (y & 7))) on[y * T.width + x] = 1; textCache = { src: T, on }; }
        const cps = [6, 10, 16][clamp((T.speed || 2) - 1, 0, 2)], shift = Math.floor(W - (sec * cps) % (T.width + W)), top = Math.floor((H - T.height) / 2), fg = T.colors && T.colors.length ? T.colors : [[255, 255, 255]], bgc = T.bg || [0, 0, 0];
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const tx = x - shift, ty = y - top; let col = bgc;
          if (tx >= 0 && tx < T.width && ty >= 0 && ty < T.height && textCache.on[ty * T.width + tx]) col = fg[Math.floor(tx / 8) % fg.length];
          put(y * W + x, col);
        }
      } else if (c.scene) {
        const k = (c.scene.idx | 0) * 47;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = 0.55 + 0.45 * Math.sin(sec * 2 + x * 0.5 + y * 0.35); put(y * W + x, hsv(mod(x * 7 + y * 5 + sec * 50 + k, 360), 0.85, 1), v); }
      }
    }
    function stringColors(t) {
      const n = pos.length, s = P.str, out = new Array(n);
      if (!s || !P.toStr || !P.power) return null;
      const f = clamp((s.bri == null ? P.bri : s.bri) / 100, 0, 1);
      if (s.solid) for (let i = 0; i < n; i++) out[i] = s.solid;
      else if (s.list) { const L = s.list.length; for (let i = 0; i < n; i++) out[i] = s.list[L === n ? i : Math.min(L - 1, Math.floor(i * L / n))]; }
      else if (s.sim) { const l = simString(s.sim, n, t / 1000); for (let i = 0; i < n; i++) out[i] = l[i]; }
      return { cols: out, f };
    }
    function animating() {
      const c = P.cur, s = P.str;
      return !!((P.power && P.toCur && c && (c.text || c.scene || c.cycle)) || (P.power && P.toStr && s && s.sim));
    }

    function draw(now) {
      if (!bg) return;
      const t0 = performance.now();
      dotPositions();
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      ctx.drawImage(bg, 0, 0);
      ctx.setTransform(scale, 0, 0, scale, ox, oy);
      // curtain
      const C = P.cur && P.cur.frame ? { W: P.cur.frame.W, H: P.cur.frame.H } : { W: P.gridW || 30, H: P.gridH || 30 };
      if (small.width !== C.W || small.height !== C.H) { small.width = C.W; small.height = C.H; smallImg = sctx.createImageData(C.W, C.H); grid.key = ''; }
      if (!smallImg) smallImg = sctx.createImageData(C.W, C.H);
      curColors(C.W, C.H, now); sctx.putImageData(smallImg, 0, 0);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(small, WIN.x, WIN.y, WIN.w, WIN.h);
      // cell gaps
      const gk = [C.W, C.H, Math.round(WIN.w * scale), Math.round(WIN.h * scale)].join();
      if (grid.key !== gk) {
        const gw = Math.max(1, Math.round(WIN.w * scale)), gh = Math.max(1, Math.round(WIN.h * scale)); const gc = grid.c || (grid.c = document.createElement('canvas')); gc.width = gw; gc.height = gh;
        const g2 = gc.getContext('2d'); g2.clearRect(0, 0, gw, gh); g2.strokeStyle = 'rgba(8,11,18,.78)'; g2.lineWidth = Math.max(0.6, gw / C.W * 0.28);
        g2.beginPath(); for (let i = 0; i <= C.W; i++) { const x = Math.round(i * gw / C.W) + 0.5; g2.moveTo(x, 0); g2.lineTo(x, gh); } for (let j = 0; j <= C.H; j++) { const y = Math.round(j * gh / C.H) + 0.5; g2.moveTo(0, y); g2.lineTo(gw, y); } g2.stroke(); grid.key = gk;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(grid.c, Math.round(ox + WIN.x * scale), Math.round(oy + WIN.y * scale));
      ctx.setTransform(scale, 0, 0, scale, ox, oy);
      if (P.cur && P.toCur && P.power) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.34; ctx.imageSmoothingEnabled = true; ctx.drawImage(small, WIN.x - 7, WIN.y - 7, WIN.w + 14, WIN.h + 14); ctx.restore(); }
      // string lights
      const sc = stringColors(now), n = pos.length, r = radius;
      ctx.fillStyle = '#2a3140';
      if (!sc) { for (let i = 0; i < n; i++) { ctx.beginPath(); ctx.arc(pos[i][0], pos[i][1], r * 0.8, 0, 7); ctx.fill(); } }
      else {
        const cols = sc.cols, f = sc.f; ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < n; i++) {
          const c = cols[i], m = Math.max(c[0], c[1], c[2]) * f; if (m < 6) { ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = '#2a3140'; ctx.beginPath(); ctx.arc(pos[i][0], pos[i][1], r * 0.8, 0, 7); ctx.fill(); ctx.globalCompositeOperation = 'lighter'; continue; }
          ctx.globalAlpha = 0.22 * Math.min(1, m / 120); ctx.fillStyle = rgb(c, f * 1); ctx.beginPath(); ctx.arc(pos[i][0], pos[i][1], r * 3.1, 0, 7); ctx.fill();
          ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(pos[i][0], pos[i][1], r, 0, 7); ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      }
      const ms = performance.now() - t0; ema = ema * 0.8 + ms * 0.2; stat.draws++; stat.ms = ema;
      minGap = ema > 14 ? 100 : ema > 8 ? 66 : full ? 33 : 50; // slow phones get fewer repaints
    }

    function loop(now) {
      raf = 0;
      if (!visible || document.hidden || !canvas.isConnected || (!full && canvas.offsetParent === null)) return;
      const need = dirty || animating();
      if (need && now - last >= minGap) { last = now; dirty = false; draw(now); }
      if (need || dirty) kick(); else raf = 0;
    }
    function kick() { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(loop); }
    function setDirty() { dirty = true; kick(); labelUpdate(); }

    function label() {
      if (P.power && P.toStr && P.str && P.str.sim) return 'built-in pattern';
      const c = P.cur;
      if (P.power && P.toCur && c) { if (c.scene) return 'curtain scene' + (c.scene.title ? ': ' + c.scene.title : ''); if (c.text) return 'scrolling words speed'; if (c.cycle) return 'curtain color cycle'; }
      return '';
    }
    let lastLabel = null;
    function labelUpdate() { const l = label(); if (l !== lastLabel) { lastLabel = l; hooks.onLabel && hooks.onLabel(l); } }

    if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((e) => { visible = e[0].isIntersecting; if (visible) { dirty = true; kick(); } }).observe(canvas);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => resize()).observe(canvas); else window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { dirty = true; kick(); } });

    return {
      string(s) { P.str = s; setDirty(); },
      curtain(c) { P.cur = c; setDirty(); },
      targets(s, c) { P.toStr = s; P.toCur = c; setDirty(); },
      power(on) { P.power = !!on; setDirty(); },
      bri(v) { P.bri = v; setDirty(); },
      curDim(f) { P.curDim = f; setDirty(); },
      count(n) { P.count = Math.max(1, Math.round(n) || 1); setDirty(); },
      layout(l) { if (PATHS[l]) { P.layout = l; setDirty(); } },
      grid(w, h) { P.gridW = w; P.gridH = h; setDirty(); },
      setFull(f) { full = !!f; minGap = f ? 33 : 50; requestAnimationFrame(() => resize()); },
      refresh() { resize(); },
      state: P, dotPositions, stats: () => stat, label,
      renderNow() { resize(); dirty = true; draw(performance.now()); }
    };
  }
  g.HousePreview = HousePreview;
})(typeof window !== 'undefined' ? window : globalThis);
