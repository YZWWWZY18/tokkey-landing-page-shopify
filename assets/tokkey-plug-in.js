/**
 * "Local AI. Just plug in." (snippets/tokkey-plug-in.liquid).
 * Without Tokkey: a canvas draws setup requests as dots that travel the pipeline (runtime → packages →
 * settings → choose a model). They bunch up and jam at "Choose a model", where failure chips flash and most
 * dots bounce back to retry; only a few ever trickle through to workflow and tools. Errors pop on the nodes,
 * the install bar stalls and the setup clock keeps counting.
 * With Tokkey: the four steps light in order, the checks ping, then the cable glows. Loops while visible.
 */
class TokkeyPlugIn extends HTMLElement {
  connectedCallback() {
    this.wo = this.querySelector('.pi-wo');
    this.wi = this.querySelector('.pi-wi');
    this.canvas = this.querySelector('.pi-jam');
    this.ctx = this.canvas.getContext('2d');
    this.nodes = [...this.wo.querySelectorAll('[data-node]')];
    this.pick = this.wo.querySelector('[data-jam]');
    this.fails = [...this.wo.querySelectorAll('[data-fail]')];
    this.qn = this.wo.querySelector('.pi-qn');
    this.clock = this.wo.querySelector('.pi-clock b');
    this.bar = this.wo.querySelector('.pi-bar');
    this.steps = [...this.wi.querySelectorAll('.pi-step')];
    this.checks = [...this.wi.querySelectorAll('.pi-check')];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.dots = [];
    this.visible = false;
    this.t = 0;
    this.minutes = 0;

    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.wo);
    this.wo.addEventListener('transitionend', () => this.layout());
    this.io = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible) this.start();
    }, { threshold: 0.15 });
    this.io.observe(this);

    if (this.reduced) this.still();
  }

  disconnectedCallback() {
    this.ro?.disconnect();
    this.io?.disconnect();
    cancelAnimationFrame(this.raf);
    clearTimeout(this.withTimer);
  }

  /** Node centres in canvas pixels, plus the pipeline path through them */
  layout() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const box = this.wo.getBoundingClientRect();
    // The panel may still be mid lift-in (scaled); measure in its untransformed size
    const k = box.width / this.wo.offsetWidth || 1;
    this.w = this.wo.offsetWidth;
    this.h = this.wo.offsetHeight;
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = (el) => {
      const r = el.getBoundingClientRect();
      return { x: (r.left - box.left + r.width / 2) / k, y: (r.top - box.top + r.height / 2) / k, w: r.width / k, h: r.height / k, el };
    };
    this.pts = this.nodes.map(c);
    this.failPts = this.fails.map(c);
    // Path: three top nodes, down into "Choose a model"
    const [a, b, d, pick] = this.pts;
    this.route = [
      { x: a.x - a.w / 2 - 20, y: a.y },
      { x: a.x, y: a.y },
      { x: b.x, y: b.y },
      { x: d.x, y: d.y },
      { x: d.x + d.w / 2 + 8, y: d.y },
      { x: d.x + d.w / 2 + 8, y: (d.y + pick.y) / 2 },
      { x: pick.x, y: (d.y + pick.y) / 2 },
      { x: pick.x, y: pick.y - pick.h / 2 - 4 },
    ];
    this.jamAt = { x: pick.x, y: pick.y - pick.h / 2 - 8 };
    // Open on a jam already forming, so the bottleneck reads at first glance
    if (!this.seeded && !this.reduced) {
      this.seeded = true;
      for (let i = 0; i < 16; i++) {
        this.dots.push({ s: 9999, v: 0, mode: 'jam', x: this.jamAt.x, y: this.jamAt.y, vx: 0, vy: 0, life: 0, hue: Math.random(), jx: (Math.random() - 0.5) * pick.w * 0.9, jy: -Math.random() * 26 });
      }
    }
  }

  start() {
    if (this.reduced || this.running) return;
    this.running = true;
    this.last = performance.now();
    const frame = (now) => {
      if (!this.visible) {
        this.running = false;
        return;
      }
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.step(dt);
      this.draw();
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
    this.runWith();
  }

  /** Point at distance s along the route */
  along(s) {
    let rest = s;
    for (let i = 1; i < this.route.length; i++) {
      const p = this.route[i - 1];
      const q = this.route[i];
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (rest <= len) return { x: p.x + ((q.x - p.x) * rest) / len, y: p.y + ((q.y - p.y) * rest) / len, done: false };
      rest -= len;
    }
    const end = this.route[this.route.length - 1];
    return { x: end.x, y: end.y, done: true };
  }

  step(dt) {
    if (!this.route) return;
    this.t += dt;

    // A steady stream of setup requests enters on the left
    this.spawn = (this.spawn || 0) + dt;
    if (this.spawn > 0.16 && this.dots.length < 90) {
      this.spawn = 0;
      this.dots.push({ s: 0, v: 170 + Math.random() * 90, mode: 'flow', x: 0, y: 0, vx: 0, vy: 0, life: 0, hue: Math.random() });
    }

    let queued = 0;
    for (const d of this.dots) {
      d.life += dt;
      if (d.mode === 'flow') {
        // Slow down near each node: every layer takes its time
        d.s += d.v * dt * (0.55 + 0.45 * Math.abs(Math.sin(d.s / 40)));
        const p = this.along(d.s);
        d.x = p.x;
        d.y = p.y;
        if (p.done) {
          d.mode = 'jam';
          d.jx = (Math.random() - 0.5) * this.pts[3].w * 0.9;
          d.jy = -Math.random() * 26;
        }
      } else if (d.mode === 'jam') {
        queued++;
        // Crowd jitters against the bottleneck
        const tx = this.jamAt.x + d.jx + Math.sin(this.t * 9 + d.hue * 20) * 2.5;
        const ty = this.jamAt.y + d.jy + Math.cos(this.t * 7 + d.hue * 20) * 2;
        d.x += (tx - d.x) * Math.min(1, dt * 8);
        d.y += (ty - d.y) * Math.min(1, dt * 8);
      } else if (d.mode === 'fail') {
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.vy += 260 * dt;
        d.fade -= dt * 1.6;
      } else if (d.mode === 'pass') {
        d.x += (d.tx - d.x) * Math.min(1, dt * 2.4);
        d.y += (d.ty - d.y) * Math.min(1, dt * 2.4);
        d.fade -= dt * 0.7;
      }
    }

    // Every ~0.9s the gate tries a model: usually a failure, rarely a pass
    this.gate = (this.gate || 0) + dt;
    // The gate rejects a few at a time; the queue grows until the panel looks clogged, then partly clears
    if (this.gate > 1.1 && queued > 10) {
      this.gate = 0;
      const jammed = this.dots.filter((d) => d.mode === 'jam');
      const pass = Math.random() < 0.14;
      const burst = queued > 34;
      const pickN = Math.min(jammed.length, pass ? 1 : burst ? 12 : 1 + Math.floor(Math.random() * 2));
      const fi = Math.floor(Math.random() * this.failPts.length);
      const f = this.failPts[fi];
      for (let i = 0; i < pickN; i++) {
        const d = jammed[i];
        if (pass) {
          const end = this.pts[4 + Math.floor(Math.random() * 2)];
          Object.assign(d, { mode: 'pass', tx: end.x, ty: end.y, fade: 1 });
        } else {
          Object.assign(d, { mode: 'fail', vx: (f.x - d.x) * 1.4 + (Math.random() - 0.5) * 60, vy: -120 - Math.random() * 80, fade: 1 });
        }
      }
      if (!pass) this.flashFail(fi);
    }

    this.dots = this.dots.filter((d) => !(d.fade !== undefined && d.fade <= 0) && d.y < this.h + 20);

    // DOM feedback: queue count, jam glow, red heat, errors, stalled bar, clock
    this.qn.textContent = String(queued);
    this.pick.classList.toggle('is-jam', queued > 12);
    this.wo.style.setProperty('--pi-heat', Math.min(1, queued / 32).toFixed(2));
    this.tickNodes(dt);
    this.minutes += dt * 11;
    const m = Math.floor(this.minutes);
    this.clock.textContent = `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }

  flashFail(i) {
    const el = this.fails[i];
    el.classList.add('is-on');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('is-on'), 700);
  }

  /** Install bar crawls and stalls; package and settings nodes throw errors in turn */
  tickNodes(dt) {
    this.barP = ((this.barP ?? 0) + dt * (Math.sin(this.t * 1.3) > 0.2 ? 14 : 0.5)) % 100;
    this.bar.style.setProperty('--pi-p', `${this.barP.toFixed(1)}%`);
    this.errT = (this.errT || 0) + dt;
    if (this.errT > 2.2) {
      this.errT = 0;
      const n = this.nodes[1 + (this.errN = ((this.errN || 0) + 1) % 2)];
      n.classList.remove('is-bad');
      void n.offsetWidth;
      n.classList.add('is-bad');
      setTimeout(() => n.classList.remove('is-bad'), 1400);
    }
    this.nodes[0].classList.toggle('is-busy', Math.sin(this.t * 1.3) > 0.2);
  }

  draw() {
    const g = this.ctx;
    g.clearRect(0, 0, this.w, this.h);
    if (!this.route) return;
    // Faint pipeline track
    g.strokeStyle = 'rgba(255,255,255,0.07)';
    g.lineWidth = 1;
    g.setLineDash([4, 5]);
    g.beginPath();
    this.route.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.stroke();
    g.setLineDash([]);

    for (const d of this.dots) {
      const a = d.fade !== undefined ? Math.max(0, d.fade) : 1;
      let col;
      if (d.mode === 'jam' || d.mode === 'fail') col = `rgba(255,${90 + Math.round(d.hue * 40)},80,${0.9 * a})`;
      else if (d.mode === 'pass') col = `rgba(170,170,170,${0.8 * a})`;
      else col = `rgba(242,${150 + Math.round(d.hue * 50)},90,${0.85 * a})`;
      g.fillStyle = col;
      g.shadowColor = col;
      g.shadowBlur = d.mode === 'jam' ? 10 : 6;
      g.beginPath();
      g.arc(d.x, d.y, d.mode === 'jam' ? 2.6 : 2.2, 0, Math.PI * 2);
      g.fill();
    }
    g.shadowBlur = 0;
  }

  /** With Tokkey: steps light in sequence, checks ping, cable goes live; holds, then repeats */
  runWith() {
    if (this.withOn) return;
    this.withOn = true;
    const seq = async () => {
      const wait = (ms) => new Promise((r) => (this.withTimer = setTimeout(r, ms)));
      while (this.visible && this.isConnected) {
        this.wi.classList.remove('is-live');
        this.steps.forEach((s) => s.classList.remove('is-on', 'is-past'));
        this.checks.forEach((c) => c.classList.remove('is-on'));
        await wait(500);
        for (const [i, s] of this.steps.entries()) {
          s.classList.add('is-on');
          if (i) this.steps[i - 1].classList.replace('is-on', 'is-past');
          await wait(520);
        }
        for (const c of this.checks) {
          c.classList.add('is-on');
          await wait(260);
        }
        this.wi.classList.add('is-live');
        await wait(5200);
      }
      this.withOn = false;
    };
    seq();
  }

  /** Reduced motion: a single frozen jam frame and the finished With state */
  still() {
    requestAnimationFrame(() => {
      this.layout();
      this.pick.classList.add('is-jam');
      this.qn.textContent = '27';
      this.clock.textContent = '6h 40m';
      this.wo.style.setProperty('--pi-heat', '0.8');
      this.steps.at(-1)?.classList.add('is-on');
      this.checks.forEach((c) => c.classList.add('is-on'));
      this.wi.classList.add('is-live');
    });
  }
}

if (!customElements.get('tokkey-plug-in')) customElements.define('tokkey-plug-in', TokkeyPlugIn);
