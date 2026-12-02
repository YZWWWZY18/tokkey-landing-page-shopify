/**
 * Plug hero ("Plug in. Run bigger AI."), ported from the prototype homepage.
 * A 35-frame lid-open film is drawn on one canvas while the page scrolls through a sticky pin:
 * the lid opens, the view pushes in 2x on the Tokkey key, then the key lights up. The headline
 * words rise on first view and "AI" flicks through typefaces; the headline lifts and fades with the scroll.
 * Phones play the same film from a lighter set: 12 frames cropped to the laptop (data-frames-m), fitted by width.
 * The loop only runs while the hero is on screen.
 */
class TokkeyPlugHero extends HTMLElement {
  /** Phones below this width get no film */
  static PHONE_MAX = 767;

  /** Share of the pin that must be visible before the intro starts */
  static START_THRESHOLD = 0.5;

  /** Use every Nth film frame (2 = every other one); the canvas cross-fades between them */
  static FRAME_STRIDE = 2;

  /** Frame downloads in flight at once; low enough to leave bandwidth and the main thread free */
  static FRAME_CONCURRENCY = 2;

  /** Phones: the laptop spans this multiple of the viewport width (1 = frame width fits the screen) */
  static PHONE_FILM_FIT = 1.3;

  /** Phone frames are cropped to this box of the 2560×1440 original: [x, y, width, height] in px */
  static PHONE_CROP = [336, 264, 1808, 776];

  /** Background dot grid: spacing and layer size in px */
  static DOTS = { gap: 18, width: 2112, height: 1188 };

  /** Film: laptop centre and key centre as fractions of the frame, key size, extra zoom (1 = +100%) */
  static FILM = { laptopU: 0.45, laptopV: 0.64, keyU: 0.329, keyV: 0.658, zoom: 1 };

  /** Typefaces "AI" flicks through after the headline lands: [family, style, weight, letter-spacing] */
  static FLICKER_FACES = [
    ["'HV Playfair', serif", 'italic', 400, '-0.01em'],
    ["'HV Cormorant', serif", 'normal', 300, '0.03em'],
    ["'HV EBG', serif", 'italic', 400, '0.01em'],
    ["'HV Bodoni', serif", 'normal', 400, '-0.02em'],
    ["'HV DMSerif', serif", 'italic', 400, '0'],
    ["'HV Josefin', serif", 'normal', 300, '0.06em'],
    ["'HV Grotesk', sans-serif", 'normal', 300, '0.01em'],
    ["'HV Bebas', sans-serif", 'normal', 400, '0.06em'],
    ["'HV Courier', monospace", 'normal', 400, '0'],
    ["'HV Playfair', serif", 'normal', 400, '-0.015em'],
  ];
  static FLICKER_DURATIONS = [110, 100, 95, 95, 105, 120, 150, 190, 250, 340];

  connectedCallback() {
    this.abort = new AbortController();
    const { signal } = this.abort;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.pin = this.querySelector('.x-pin');
    this.copy = this.querySelector('.x-copy');
    this.film = this.querySelector('.x-film');
    this.ai = this.querySelector('.x-ai');
    if (!this.pin || !this.copy) return;

    this.started = false;
    this.visible = false;
    this.rafId = 0;
    this.t0 = 0;
    this.lastDraw = 0;
    this.smooth = null;
    this.prevTime = 0;
    this.lastKey = '';
    this.key = { x: 0, y: 0, lit: 0 };

    // Start fetching the flicker fonts now; browsers otherwise wait until a face is first used
    this.fontsReady = this.loadFlickerFonts();

    this.setupDots();
    this.fit();
    window.addEventListener('resize', () => this.fit(), { signal });
    this.observeVisibility();
  }

  disconnectedCallback() {
    this.abort?.abort();
    this.observer?.disconnect();
    cancelAnimationFrame(this.rafId);
    clearTimeout(this.flickerTimer);
  }

  /** Cover-fit the 1920×1080 design frame, and size the film canvas to the viewport */
  fit() {
    this.w = innerWidth;
    this.h = innerHeight;
    this.phone = this.w <= TokkeyPlugHero.PHONE_MAX;
    this.scale = Math.max(this.w / 1920, this.h / 1080);
    // The film fits a phone by width (the laptop is wide), a desktop by cover
    this.filmScale = this.phone ? (this.w / 1920) * TokkeyPlugHero.PHONE_FILM_FIT : this.scale;
    // Phones use fixed CSS sizes; desktop sizes the copy from this scale
    this.style.setProperty('--x-s', this.phone ? 1 : this.scale.toFixed(4));

    this.loadFrames();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.px = Math.min(3840, Math.round(this.w * dpr));
    this.film.width = this.px;
    this.film.height = Math.round(this.h * (this.px / this.w));
    this.lastKey = '';
  }

  /**
   * Sets up the frame list once, on the first fit. Desktop uses every FRAME_STRIDE-th frame (the canvas
   * cross-fades between neighbours); phones use their own short, cropped list. Downloading starts when idle.
   */
  loadFrames() {
    if (this.frames) return;
    this.framesPhone = this.phone;
    const urls = (this.dataset[this.phone ? 'framesM' : 'frames'] || '').split(',').filter(Boolean);
    this.frameUrls = this.phone ? urls : urls.filter((_, i) => i % TokkeyPlugHero.FRAME_STRIDE === 0);
    // Where the frame sits inside the full 1920×1080 design frame, as fractions
    const [cx, cy, cw, ch] = this.phone ? TokkeyPlugHero.PHONE_CROP : [0, 0, 2560, 1440];
    this.crop = { x: cx / 2560, y: cy / 1440, w: cw / 2560, h: ch / 1440 };
    this.frames = new Array(this.frameUrls.length).fill(null); // ImageBitmap once loaded
    this.loaded = 0;

    const begin = () => this.downloadFrames();
    const whenIdle = () => ('requestIdleCallback' in window ? requestIdleCallback(begin, { timeout: 1500 }) : setTimeout(begin, 200));
    if (document.readyState === 'complete') whenIdle();
    else window.addEventListener('load', whenIdle, { once: true, signal: this.abort.signal });
  }

  /** Downloads frames in scroll order with a few in flight; playback uses whatever has arrived */
  async downloadFrames() {
    let next = 0;
    const worker = async () => {
      while (next < this.frameUrls.length && !this.abort.signal.aborted) {
        const i = next++;
        try {
          const res = await fetch(this.frameUrls[i], { signal: this.abort.signal });
          // createImageBitmap decodes off the main thread, so drawing later never stalls on decode
          this.frames[i] = await createImageBitmap(await res.blob());
          this.loaded++;
          if (this.loaded === 1) this.film.classList.add('x-on');
        } catch (e) {
          // A failed frame stays null; playback falls back to the nearest loaded frame
        }
      }
    };
    await Promise.all(Array.from({ length: TokkeyPlugHero.FRAME_CONCURRENCY }, worker));
  }

  /**
   * Nearest loaded frame at or before index i, so playback never waits for a download
   * @param {number} i
   * @returns {ImageBitmap|null}
   */
  frameAtOrBefore(i) {
    for (let j = i; j >= 0; j--) if (this.frames[j]) return this.frames[j];
    return null;
  }

  /** Runs the loop only while on screen; the intro starts once the pin is mostly in view */
  observeVisibility() {
    this.observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      this.visible = entry.isIntersecting;
      if (!this.visible) return;
      if (!this.started && entry.intersectionRatio >= TokkeyPlugHero.START_THRESHOLD) {
        this.started = true;
        this.start();
      } else if (this.t0) {
        this.requestFrame();
      }
    }, { threshold: [0, TokkeyPlugHero.START_THRESHOLD] });
    this.observer.observe(this.pin);
  }

  start() {
    if (this.abort.signal.aborted) return;
    this.t0 = performance.now();
    this.classList.add('x-ready');
    this.startFlicker();
    this.requestFrame();
  }

  requestFrame() {
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame((now) => this.frame(now));
  }

  setupDots() {
    const { gap, width, height } = TokkeyPlugHero.DOTS;
    this.dotsCtx = this.querySelector('.x-dots')?.getContext('2d');
    this.cols = Math.ceil(width / gap);
    this.rows = Math.ceil(height / gap);
    this.seed = new Float32Array(this.cols * this.rows).map(() => Math.random() * 6.283);
  }

  /**
   * Background dot grid breathes in slow waves; a soft ring spreads from the Tokkey key once it is lit.
   * @param {number} t - Time in seconds
   */
  drawDots(t) {
    const ctx = this.dotsCtx;
    if (!ctx || this.phone || (this.reducedMotion && this.lastDraw)) return;
    if (t - this.lastDraw < 1 / 24) return; // ambient motion doesn't need more
    this.lastDraw = t;

    const { gap, width, height } = TokkeyPlugHero.DOTS;
    const { x: keyX, y: keyY, lit } = this.key;
    ctx.clearRect(0, 0, width, height);
    for (let r = 0; r < this.rows; r++) {
      const y = r * gap + gap / 2;
      for (let c = 0; c < this.cols; c++) {
        const x = c * gap + gap / 2;
        // Two slow travelling swells plus a per-dot twinkle
        let a =
          0.05 +
          0.07 * (Math.sin(x * 0.006 + y * 0.004 - t * 0.55) * 0.5 + 0.5) * (Math.sin(y * 0.009 - x * 0.002 + t * 0.38) * 0.5 + 0.5) +
          0.035 * (Math.sin(t * 1.3 + this.seed[r * this.cols + c]) * 0.5 + 0.5);
        if (lit > 0.02) {
          const d = Math.hypot(x - keyX, y - keyY);
          const w = d - ((t * 260) % 1400);
          a += lit * 0.22 * Math.exp((-w * w) / 5200) * Math.max(0, 1 - d / 1400);
        }
        // Keep the headline area quiet
        a *= Math.min(1, 0.35 + y / 700);
        if (a < 0.02) continue;
        ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }
  }

  /** @param {number} now - rAF timestamp */
  frame(now) {
    const rect = this.getBoundingClientRect();
    const span = Math.max(1, this.offsetHeight - this.h);
    const raw = Math.min(1, Math.max(0, -rect.top / span));

    // The film glides after the scroll instead of stepping with it
    const dt = this.prevTime ? Math.min(0.1, (now - this.prevTime) / 1000) : 0.016;
    this.prevTime = now;
    this.smooth = this.smooth === null || this.reducedMotion ? raw : this.smooth + (raw - this.smooth) * (1 - Math.exp(-dt * 7));
    if (Math.abs(raw - this.smooth) < 0.0004) this.smooth = raw;

    this.drawFilm(now, this.smooth);
    this.updateCopy(raw);
    this.drawDots(now / 1000);
    if (this.visible) this.requestFrame();
  }

  /** Headline and button hold, then lift and fade as the film pushes in */
  updateCopy(p) {
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const lift = clamp((p - 0.18) / 0.5, 0, 1);
    const opacity = 1 - clamp((p - 0.42) / 0.28, 0, 1);
    this.copy.style.transform = `translateY(${(-lift * (this.phone ? 54 : 90 * this.scale)).toFixed(1)}px) scale(${(1 + lift * 0.08).toFixed(4)})`;
    this.copy.style.opacity = opacity.toFixed(3);
    this.copy.style.pointerEvents = opacity > 0.5 ? 'auto' : 'none';
  }

  /**
   * Draws the two film frames around the scroll position, then fades the canvas out at the end.
   * @param {number} now - rAF timestamp
   * @param {number} p - Smoothed scroll progress through the hero, 0–1
   */
  drawFilm(now, p) {
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const rm = this.reducedMotion;
    const { laptopU, laptopV, keyU, keyV, zoom } = TokkeyPlugHero.FILM;
    const n = this.frames.length;

    const lid = rm ? (p > 0.05 ? 1 : 0) : ease(clamp(p / 0.42, 0, 1)); // 0–42%: lid opens
    const z = rm ? (p > 0.4 ? 1 : 0) : easeInOut(clamp((p - 0.36) / 0.44, 0, 1)); // 36–80%: push in on the key
    const lit = rm ? (p > 0.75 ? 1 : 0) : ease(clamp((p - 0.74) / 0.18, 0, 1)); // 74–92%: key lights up
    this.key.lit = lit;

    // Last 12%: the laptop dissolves into the page before the next section
    const fade = (1 - easeInOut(clamp((p - 0.88) / 0.12, 0, 1))).toFixed(3);
    if (this.film.style.opacity !== fade) this.film.style.opacity = fade;

    const s = this.filmScale * (1 + zoom * z);
    const fu = lerp(laptopU, keyU, z);
    const fv = lerp(laptopV, keyV, z);
    const cx = this.w / 2;
    const cy = lerp(0.66, 0.68, z) * this.h + 50;
    const left = cx - fu * 1920 * s;
    const top = cy - fv * 1080 * s;

    const pos = lid * (n - 1);
    const i = Math.floor(pos);
    const frac = pos - i;
    const sig = [left, top, s, i, frac.toFixed(3), this.w, this.h, this.loaded].map((v) => (typeof v === 'number' ? v.toFixed(1) : v)).join();
    if (sig === this.lastKey) return;
    this.lastKey = sig;

    // Key centre in dots-layer px, so the light ring spreads from the key
    this.key.x = (left + keyU * 1920 * s - this.w / 2) / this.scale + 960 + 96;
    this.key.y = (top + keyV * 1080 * s - this.h / 2) / this.scale + 540 + 54;

    const k = this.px / this.w;
    const ctx = this.film.getContext('2d');
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.film.width, this.film.height);
    const a = this.frameAtOrBefore(i);
    const b = this.frames[Math.min(n - 1, i + 1)];
    // Frames may be cropped, so place them inside the full design frame
    const { x: cropX, y: cropY, w: cropW, h: cropH } = this.crop;
    const dx = (left + cropX * 1920 * s) * k;
    const dy = (top + cropY * 1080 * s) * k;
    const dw = cropW * 1920 * s * k;
    const dh = cropH * 1080 * s * k;
    if (a) ctx.drawImage(a, dx, dy, dw, dh);
    if (frac > 0.01 && b) {
      ctx.globalAlpha = frac;
      ctx.drawImage(b, dx, dy, dw, dh);
    }
  }

  /** @returns {Promise<void>} resolves once every flicker face has loaded or failed */
  loadFlickerFonts() {
    if (!this.ai || this.reducedMotion || !document.fonts) return Promise.resolve();
    const faces = TokkeyPlugHero.FLICKER_FACES;
    return Promise.all(faces.map((f) => document.fonts.load(`${f[1]} ${f[2]} 112px ${f[0]}`).catch(() => {}))).then(() => {});
  }

  /** "AI" flicks through the flicker faces after the headline lands, then settles on the headline face */
  async startFlicker() {
    if (!this.ai || this.reducedMotion) return;
    const faces = TokkeyPlugHero.FLICKER_FACES;
    await this.fontsReady;
    let i = 0;
    const step = () => {
      const style = this.ai.style;
      if (i >= faces.length) {
        style.fontFamily = style.fontStyle = style.fontWeight = style.letterSpacing = '';
        return;
      }
      const [family, fontStyle, weight, spacing] = faces[i];
      style.fontFamily = family;
      style.fontStyle = fontStyle;
      style.fontWeight = weight;
      style.letterSpacing = spacing;
      this.flickerTimer = setTimeout(step, TokkeyPlugHero.FLICKER_DURATIONS[i++]);
    };
    this.flickerTimer = setTimeout(step, 1700);
  }
}

if (!customElements.get('tokkey-plug-hero')) {
  customElements.define('tokkey-plug-hero', TokkeyPlugHero);
}
