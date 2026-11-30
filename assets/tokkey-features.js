/**
 * "Chat, code, automate. AI on your Mac." features section, ported from the polished prototype (.fx-sec).
 * Desktop: a glass tab rail beside an app screenshot; each tab swaps the screenshot and replays its
 * CSS motion overlay (.fx-mo). Tabs auto-advance while the section is visible and pause while the
 * pointer is over the rail. Phones: a swipeable card track with chips and dots kept in sync.
 */
class TokkeyFeatures extends HTMLElement {
  /** How long each tab stays selected while auto-advancing, in ms; matches each overlay's timeline */
  static DURATIONS = [8000, 6000, 8500, 6000, 6000];

  /** Design widths the section and the motion overlays are drawn at */
  static DESIGN_WIDTH = 1920;
  static STAGE_WIDTH = 1320;

  connectedCallback() {
    this.abort = new AbortController();
    const { signal } = this.abort;
    this.section = this.querySelector('.fx-sec');
    this.stage = this.querySelector('.fx-stage');
    this.rail = this.querySelector('.fx-rail');
    this.tabs = [...this.querySelectorAll('.fx-sw')];
    this.shots = [...this.querySelectorAll('.fx-scr')];
    this.motions = [...this.querySelectorAll('.fx-mo')];
    this.boxes = [...this.querySelectorAll('.rr-box')];
    if (!this.section || !this.rail || this.tabs.length === 0) return;

    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.current = 0;
    this.visible = false;
    this.hold = false;

    this.tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => this.select(i), { signal });
      tab.addEventListener('keydown', (event) => this.onKeydown(event), { signal });
    });

    // Hovering the rail pauses auto-advance; leaving replays the current tab
    this.rail.addEventListener(
      'pointerenter',
      () => {
        this.hold = true;
        clearTimeout(this.timer);
        for (const tab of this.tabs) tab.classList.remove('run');
      },
      { signal }
    );
    this.rail.addEventListener(
      'pointerleave',
      () => {
        this.hold = false;
        this.select(this.current);
      },
      { signal }
    );

    window.addEventListener('resize', () => this.fit(), { signal });
    this.fit();
    if (this.stage) {
      this.resizeObserver = new ResizeObserver(() => this.fitBoxes());
      this.resizeObserver.observe(this.stage);
    }

    this.observer = new IntersectionObserver(
      (entries) => {
        this.visible = entries[0].isIntersecting;
        if (this.visible) {
          // Fetch every screenshot once the section is near so tab switches don't wait on the network
          for (const shot of this.shots) shot.loading = 'eager';
          this.select(this.current);
        } else {
          clearTimeout(this.timer);
        }
      },
      { threshold: 0.3 }
    );
    this.observer.observe(this.section);

    this.show(0);
    this.setupMobile();
  }

  disconnectedCallback() {
    this.abort?.abort();
    this.observer?.disconnect();
    this.resizeObserver?.disconnect();
    clearTimeout(this.timer);
  }

  /** Scale the 1920px design frame down to the viewport */
  fit() {
    const z = Math.min(1, document.documentElement.clientWidth / TokkeyFeatures.DESIGN_WIDTH);
    this.section.style.setProperty('--z', z);
  }

  /** Scale the 1320px motion overlays to the rendered screenshot width */
  fitBoxes() {
    const w = this.stage.clientWidth;
    if (!w) return;
    for (const box of this.boxes) box.style.transform = `scale(${w / TokkeyFeatures.STAGE_WIDTH})`;
  }

  /** Arrow keys move between tabs */
  onKeydown(event) {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (this.current + step + this.tabs.length) % this.tabs.length;
    this.select(next);
    this.tabs[next].focus();
  }

  /** Show tab i and restart the auto-advance timer */
  select(i) {
    this.show(i);
    this.arm();
  }

  /** @returns {boolean} whether tabs should animate and auto-advance right now */
  get playing() {
    return !this.reducedMotion && this.visible && !this.hold;
  }

  /** Select tab i: swap the screenshot, replay its motion overlay and the tab's progress bar */
  show(i) {
    this.current = i;
    this.tabs.forEach((tab, j) => {
      const on = j === i;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    });
    this.shots.forEach((shot, j) => {
      shot.classList.toggle('on', j === i);
      if (j === i) shot.loading = 'eager';
    });
    for (const motion of this.motions) {
      const active = Number(motion.dataset.i) === i;
      motion.classList.remove('run');
      motion.classList.toggle('on', active);
      if (active && this.playing) {
        void motion.offsetWidth; // restart the CSS timeline
        motion.classList.add('run');
      }
    }
    this.section.style.setProperty('--dur', `${TokkeyFeatures.DURATIONS[i]}ms`);
    const tab = this.tabs[i];
    tab.classList.remove('run');
    void tab.offsetWidth;
    if (this.playing) tab.classList.add('run');
  }

  /** Schedule the next auto-advance */
  arm() {
    clearTimeout(this.timer);
    if (!this.playing) return;
    this.timer = setTimeout(() => this.select((this.current + 1) % this.tabs.length), TokkeyFeatures.DURATIONS[this.current]);
  }

  /** Phones: chips scroll the card track; swiping the track updates chips and dots */
  setupMobile() {
    const { signal } = this.abort;
    const track = this.querySelector('.fxm-track');
    if (!track) return;
    const chips = [...this.querySelectorAll('.fxm-chip')];
    const dots = [...this.querySelectorAll('.fxm-dots i')];
    const cards = [...track.children];
    let active = 0;

    const mark = (i) => {
      chips.forEach((chip, k) => {
        chip.classList.toggle('on', k === i);
        chip.setAttribute('aria-pressed', String(k === i));
      });
      dots.forEach((dot, k) => dot.classList.toggle('on', k === i));
      const chip = chips[i];
      chip?.parentElement.scrollTo({ left: chip.offsetLeft - 24, behavior: 'smooth' });
    };

    chips.forEach((chip, i) =>
      chip.addEventListener('click', () => track.scrollTo({ left: cards[i].offsetLeft - 24, behavior: 'smooth' }), { signal })
    );
    track.addEventListener(
      'scroll',
      () => {
        // Card pitch from the layout, so it follows the CSS gap
        const pitch = cards.length > 1 ? cards[1].offsetLeft - cards[0].offsetLeft : track.clientWidth;
        const i = Math.round(track.scrollLeft / pitch);
        if (i !== active) {
          active = i;
          mark(i);
        }
      },
      { passive: true, signal }
    );
  }
}

if (!customElements.get('tokkey-features')) {
  customElements.define('tokkey-features', TokkeyFeatures);
}
