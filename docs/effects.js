/* Per-light effects. Each render() returns one [r,g,b] per light (or {solid,bri} for a whole-string effect).
   Pure functions: app.js paints the result with the bulk-paint command. */
(function (g) {
  'use strict';
  const mod = (a, m) => ((a % m) + m) % m;
  const mix = (a, b, t) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t);
  const scale = (c, f) => c.map(v => v * f);
  const BLACK = [0, 0, 0], WHITE = [255, 255, 255];
  function hsv(h, s, v) { const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5) * 255, f(3) * 255, f(1) * 255]; }
  const fill = (n, fn) => { const out = new Array(n); for (let i = 0; i < n; i++) out[i] = fn(i); return out; };

  const E = {
    // Groups of k lights per color, colors in order. Still = paint once, Swap = stripes trade colors, Chase = march one light at a time.
    stripes({ n, pal, t, k, motion }) {
      const m = pal.length, shift = motion === 'still' ? 0 : motion === 'chase' ? t : t * k;
      return fill(n, i => pal[Math.floor(mod(i - shift, m * k) / k)]);
    },
    // Every third light lit, marching along. Each lit light keeps its color as it moves.
    theater({ n, pal, t }) {
      const m = pal.length;
      return fill(n, i => { const d = i - t; return mod(d, 3) === 0 ? pal[mod(d / 3, m)] : BLACK; });
    },
    // Random lights flash and fade.
    sparkle({ n, pal, st }) {
      if (!st.life || st.life.length !== n) { st.life = new Array(n).fill(0); st.col = new Array(n).fill(0); }
      for (let i = 0; i < n; i++) {
        if (st.life[i] > 0) st.life[i]--;
        else if (Math.random() < 0.07) { st.life[i] = 4; st.col[i] = Math.floor(Math.random() * pal.length); }
      }
      return fill(n, i => scale(pal[st.col[i] % pal.length], st.life[i] / 4));
    },
    // Red and white diagonal stripes scrolling (always red/white).
    candycane({ n, t }) { return E.stripes({ n, pal: [[255, 0, 0], WHITE], t, k: 3, motion: 'chase' }); },
    // Rainbow scrolling along the string.
    rainbowscroll({ n, t }) { const L = Math.max(12, Math.min(n, 40)); return fill(n, i => hsv(mod(i * 360 / L - t * 10, 360), 1, 1)); },
    // Colors blend smoothly along the string and drift.
    gradient({ n, pal, t }) {
      const m = pal.length;
      return fill(n, i => { const pos = mod(i / n + t / 80, 1) * m, a = Math.floor(pos) % m, f = pos - Math.floor(pos), s = f * f * (3 - 2 * f); return mix(pal[a], pal[(a + 1) % m], s); });
    },
    // Fills the string one color, then the next.
    wipe({ n, pal, t }) {
      const STEPS = 20, HOLD = 8, cyc = STEPS + HOLD, seg = Math.floor(t / cyc), p = Math.min(STEPS, t % cyc), cnt = Math.round(p / STEPS * n), m = pal.length;
      return fill(n, i => i < cnt ? pal[mod(seg, m)] : pal[mod(seg - 1, m)]);
    },
    // Bright head with a fading tail, one pass per color.
    comet({ n, pal, t }) {
      const L = Math.max(6, Math.round(n / 6)), cyc = n + L, head = t % cyc, c = pal[Math.floor(t / cyc) % pal.length];
      return fill(n, i => { const d = head - i; if (d === 0) return mix(c, WHITE, 0.45); if (d > 0 && d <= L) return scale(c, Math.pow(1 - d / L, 1.6)); return BLACK; });
    },
    // Whole string fades in and out (one color command, works on any lights).
    breathing({ pal, t }) {
      const CYC = 28, lvl = (1 - Math.cos(2 * Math.PI * (t % CYC) / CYC)) / 2;
      return { solid: pal[Math.floor(t / CYC) % pal.length], bri: 0.06 + 0.94 * lvl };
    }
  };
  // seconds per step relative to the Speed slider's base (5 s slow .. 0.2 s fast); 0 = paint once
  const RATE = { stripes: 1, theater: 0.3, sparkle: 0.2, candycane: 0.2, rainbowscroll: 0.1, gradient: 0.12, wipe: 0.1, comet: 0.08, breathing: 0.06 };
  function stepSeconds(kind, ctx, base) {
    if (kind === 'stripes') return ctx.motion === 'still' ? 0 : base * (ctx.motion === 'chase' ? 0.2 : 1);
    return base * RATE[kind];
  }
  const INFO = {
    stripes: ['Stripes', 'Groups of lights'], theater: ['Theater chase', 'Every third light marches'], sparkle: ['Sparkle', 'Random lights twinkle'],
    candycane: ['Candy cane', 'Red & white scroll'], rainbowscroll: ['Rainbow scroll', 'Rainbow moves along'], gradient: ['Gradient', 'Colors blend along the string'],
    wipe: ['Wipe', 'Fills color by color'], comet: ['Comet', 'Bright head, fading tail'], breathing: ['Breathing', 'Fades in and out, any lights']
  };
  g.PixelFx = { kinds: Object.keys(E), INFO, stepSeconds, render(kind, ctx) { const r = E[kind](ctx); return Array.isArray(r) ? { list: r } : r; } };
})(typeof window !== 'undefined' ? window : globalThis);
