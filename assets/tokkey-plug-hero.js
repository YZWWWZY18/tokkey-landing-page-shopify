/**
 * Plug hero ("Plug in. Run bigger AI."), ported from the prototype homepage Hero 10.
 * Layered device renders sit at different depths on a 1920×1080 stage inside a sticky pin.
 * The first time the hero is mostly in view the whole sequence plays on a timer: the layers fly in,
 * the fanned copies unfold, the headline words rise, "AI" flicks through typefaces and the three
 * Tokkey keys light one after another. Nothing is tied to scroll position.
 * The animation loop only runs while the hero is on screen.
 */
class TokkeyPlugHero extends HTMLElement {
  /** Perspective in px and vertical perspective origin (share of 1080); must match `.x-view` */
  static PERSPECTIVE = 1600;
  static ORIGIN_Y = 0.45;

  /** Intro fly-in length in ms */
  static INTRO = 1800;

  /** When the first key lights after the intro starts, and the gap between keys, in ms */
  static KEYS_ON = 2000;
  static KEYS_STAGGER = 350;

  /** Share of the hero that must be visible before the sequence starts */
  static START_THRESHOLD = 0.5;

  /** Depth the headline is pulled to so it sits in front of the devices */
  static HEADLINE_Z = 470;

  /** Background dot grid: spacing, and the Mac mini key the light ring spreads from (layer px) */
  static DOTS = { gap: 18, width: 2112, height: 1188, keyX: 307, keyY: 852 };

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

    this.stage = this.querySelector('.x-stage');
    this.cam = this.querySelector('.x-cam');
    this.headline = this.querySelector('.x-hl');
    this.cta = this.querySelector('.x-dep');
    this.pin = this.querySelector('.x-pin');
    this.ai = this.querySelector('.x-ai');
    if (!this.stage || !this.cam || !this.headline || !this.pin) return;

    this.layers = [...this.querySelectorAll('.x-ly')].map((el) => ({ el, z: +el.dataset.z, k: el.dataset.k }));
    this.copies = [...this.querySelectorAll('.x-ly .x-cp')].map((el) => ({
      el,
      phi: +el.dataset.phi,
      cx: +el.dataset.cx,
      cy: +el.dataset.cy,
      ml: el.parentElement.dataset.ml,
      dy: +(el.parentElement.dataset.dy || 0),
    }));
    this.keys = ['far', 'laptop', 'front'].map((k) => ({
      k,
      level: 0,
      glow: [...this.querySelectorAll(`.x-kg[data-key="${k}"]`)],
      dim: [...this.querySelectorAll(`.x-kd[data-key="${k}"]`)],
    }));

    this.scale = 1;
    this.shiftX = 0;
    this.mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    this.t0 = 0;
    this.lastT = 0;
    this.unfoldDone = false;
    this.started = false;
    this.visible = false;
    this.rafId = 0;

    // Start fetching the flicker fonts now; browsers otherwise wait until a face is first used
    this.fontsReady = this.loadFlickerFonts();

    this.setupDots();
    this.unfold(0);
    this.fit();
    window.addEventListener('resize', () => this.fit(), { signal });

    // Pointer parallax on desktop only
    if (matchMedia('(hover: hover)').matches && !this.reducedMotion) {
      window.addEventListener(
        'pointermove',
        (e) => {
          this.mouse.tx = (e.clientX / innerWidth - 0.5) * 2;
          this.mouse.ty = (e.clientY / innerHeight - 0.5) * 2;
        },
        { passive: true, signal }
      );
    }

    this.observeVisibility();
  }

  disconnectedCallback() {
    this.abort?.abort();
    this.observer?.disconnect();
    cancelAnimationFrame(this.rafId);
    clearTimeout(this.flickerTimer);
  }

  /** Cover-fit the 1920×1080 frame; phones are height-fitted and shifted onto the fanned Mac minis */
  fit() {
    const w = innerWidth;
    const h = innerHeight;
    this.scale = Math.max(w / 1920, h / 1080);
    this.shiftX = 0;
    // Phones hide the layer stack (it exhausts iOS GPU memory) and show a pre-rendered still instead
    this.phone = w < 768;
    let fx = 0;
    if (w < 768) {
      this.scale = (h / 1080) * 1.02;
      this.shiftX = 400;
      fx = this.shiftX * this.scale;
    }
    this.stage.style.transform = `translate(calc(-50% + ${fx}px), -50%) scale(${this.scale})`;
  }

  /** Runs the loop only while on screen; the intro starts on first view once images have loaded */
  observeVisibility() {
    this.observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      this.visible = entry.isIntersecting;
      if (!this.visible) return;
      // Wait until the hero is mostly on screen so the intro isn't spent while it is still scrolling in
      if (!this.started && entry.intersectionRatio >= TokkeyPlugHero.START_THRESHOLD) {
        this.started = true;
        this.whenImagesLoaded().then(() => this.start());
      } else if (this.t0) {
        this.requestFrame();
      }
    }, { threshold: [0, TokkeyPlugHero.START_THRESHOLD] });
    this.observer.observe(this);
  }

  /** @returns {Promise<void>} resolves once every hero image has loaded or failed */
  whenImagesLoaded() {
    const pending = [...this.querySelectorAll('img')]
      .filter((img) => !img.complete)
      .map((img) => new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      }));
    return Promise.all(pending).then(() => {});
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

  /**
   * Places every fanned copy: each one turns about its own pivot by `phi * u` degrees.
   * @param {number} u - Unfold progress, 0 (stacked) to 1 (fanned)
   */
  unfold(u) {
    for (const c of this.copies) {
      c.el.style.transform =
        (c.dy ? `translate(0, ${c.dy}px) ` : '') +
        (c.phi ? `translate(${c.cx}px, ${c.cy}px) rotate(${c.phi * u}deg) translate(${-c.cx}px, ${-c.cy}px) ` : '') +
        `matrix(${c.ml})`;
    }
  }

  setupDots() {
    const { gap, width, height } = TokkeyPlugHero.DOTS;
    this.dotsCtx = this.querySelector('.x-dots')?.getContext('2d');
    this.cols = Math.ceil(width / gap);
    this.rows = Math.ceil(height / gap);
    this.seed = new Float32Array(this.cols * this.rows).map(() => Math.random() * 6.283);
    this.lastDraw = 0;
  }

  /**
   * Background dot grid breathes in slow waves; a soft ring spreads from the Mac mini key while it is lit.
   * @param {number} t - Time in seconds
   * @param {number} lit - Brightest key level, 0–1
   */
  drawDots(t, lit) {
    const ctx = this.dotsCtx;
    if (!ctx || (this.reducedMotion && this.lastDraw)) return;
    if (t - this.lastDraw < 1 / 30) return; // 30 fps is plenty for ambient motion
    this.lastDraw = t;

    const { gap, width, height, keyX, keyY } = TokkeyPlugHero.DOTS;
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
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const P = TokkeyPlugHero.PERSPECTIVE;
    // Vanishing point height in stage px (the perspective origin)
    const oy = 1080 * TokkeyPlugHero.ORIGIN_Y;

    const elapsed = now - this.t0;
    if (!this.phone) this.animateScene(now, elapsed);

    // Headline: pulled in front of the devices and scaled back to its design size
    const Z = TokkeyPlugHero.HEADLINE_Z;
    const mag = P / (P - Z);
    const centreY = this.headline.offsetTop + this.headline.offsetHeight / 2;
    const hy = (centreY - oy) * (1 / mag - 1);
    if (this.phone) {
      // Phones are flat: the same projection reduces to a shift and scale about the vanishing point
      const f = P / (P - Z * this.scale);
      const ty = oy + (centreY + hy - oy) * f - centreY;
      this.headline.style.transform = `translate(${-this.shiftX}px, ${ty}px) scale(${f / mag})`;
    } else {
      this.headline.style.transform = `translate3d(${-this.shiftX}px, ${hy}px, ${Z}px) scale(${1 / mag})`;
    }

    // CTA sits under the headline's bottom edge and fades in after the words land
    if (this.cta) {
      const pinRect = this.pin.getBoundingClientRect();
      const hlRect = this.headline.getBoundingClientRect();
      const o = this.reducedMotion ? 1 : clamp((elapsed - 1300) / 700, 0, 1);
      this.cta.style.top = `${hlRect.bottom - pinRect.top + 28}px`;
      this.cta.style.opacity = o.toFixed(3);
      this.cta.style.pointerEvents = o > 0.5 ? 'auto' : 'none';
    }

    if (this.visible) this.requestFrame();
  }

  /**
   * Layer fly-in, copy unfold, pointer tilt, key lights and dots; desktop only
   * @param {number} now - rAF timestamp
   * @param {number} elapsed - ms since the intro started
   */
  animateScene(now, elapsed) {
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const P = TokkeyPlugHero.PERSPECTIVE;

    const intro = this.reducedMotion ? 1 : clamp((now - this.t0) / TokkeyPlugHero.INTRO, 0, 1);
    const introEased = ease(intro);
    if (!this.unfoldDone) {
      const u = this.reducedMotion ? 1 : easeInOut(clamp((now - this.t0 - 400) / 1800, 0, 1));
      this.unfold(u);
      if (u >= 1) this.unfoldDone = true;
    }

    // Camera holds still; only a slight tilt with the pointer
    this.mouse.x = lerp(this.mouse.x, this.mouse.tx, 0.06);
    this.mouse.y = lerp(this.mouse.y, this.mouse.ty, 0.06);
    this.cam.style.transform = `rotateY(${this.mouse.x * 2.2}deg) rotateX(${-this.mouse.y * 1.6}deg)`;

    for (const { el, z, k } of this.layers) {
      // Compensate scale so every layer matches the design frame at rest; near layers start further back
      const comp = (P - z) / P;
      const zi = z - (1 - introEased) * (z > 0 ? 520 : 180);
      let x = 0;
      let y = 0;
      let opacity = 1;
      let blur = 0;
      if (k === 'front') {
        x = -(1 - introEased) * 180;
        y = (1 - introEased) * 120;
      }
      if (k === 'laptop') {
        x = (1 - introEased) * 220;
        y = -(1 - introEased) * 60;
      }
      if (k === 'far') {
        opacity = clamp(intro * 1.6, 0, 1);
        blur = 4;
      }
      if (k === 'bg' || k === 'dots') opacity = lerp(0.4, 1, introEased);
      el.style.transform = `translate3d(${x}px, ${y}px, ${zi}px) scale(${comp})`;
      el.style.opacity = opacity;
      el.style.filter = blur ? `blur(${blur}px)` : 'none';
    }

    // Key lights: the three Tokkeys power on one after another once the intro lands, smoothed over time
    const dt = this.lastT ? Math.min(0.1, (now - this.lastT) / 1000) : 0.016;
    this.lastT = now;
    this.keys.forEach((key, i) => {
      const on = this.reducedMotion || elapsed >= TokkeyPlugHero.KEYS_ON + i * TokkeyPlugHero.KEYS_STAGGER;
      const target = on ? 1 : 0;
      key.level += (target - key.level) * (1 - Math.exp(-dt * 5));
      const glow = (key.level * (key.k === 'far' ? 0.6 : 1)).toFixed(3);
      const dim = (1 - key.level).toFixed(3);
      for (const e of key.glow) e.style.opacity = glow;
      for (const e of key.dim) e.style.opacity = dim;
    });
    this.drawDots(now / 1000, Math.max(...this.keys.map((key) => key.level)));
  }

  /** "AI" flicks through the flicker faces after the headline lands, then settles on the headline face */
  /** @returns {Promise<void>} resolves once every flicker face has loaded or failed */
  loadFlickerFonts() {
    if (!this.ai || this.reducedMotion || !document.fonts) return Promise.resolve();
    const faces = TokkeyPlugHero.FLICKER_FACES;
    return Promise.all(faces.map((f) => document.fonts.load(`${f[1]} ${f[2]} 112px ${f[0]}`).catch(() => {}))).then(() => {});
  }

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
