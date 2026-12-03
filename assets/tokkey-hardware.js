/**
 * Behaviour for the hardware blocks on the homepage (snippets/tokkey-hw-*.liquid):
 * - reveals tall blocks as soon as they enter the viewport (the page-wide motion layer waits for 12%);
 * - grows the benchmark bars the first time the benchmark block is seen;
 * - switches the memory-budget panel between the two measured runs (full and half budget).
 * Headline word entrances and count-ups come from assets/tokkey-motion.js.
 */
(() => {
  const blocks = document.querySelectorAll('.hw');
  if (!blocks.length) return;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canObserve = 'IntersectionObserver' in window;

  const onceVisible = (els, fn, options) => {
    if (reduced || !canObserve) return els.forEach(fn);
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        fn(entry.target);
        io.unobserve(entry.target);
      }
    }, options);
    els.forEach((el) => io.observe(el));
  };

  onceVisible(
    document.querySelectorAll('.hw [data-tk-reveal]'),
    (el) => el.classList.add('tk-in'),
    { threshold: 0.01, rootMargin: '0px 0px -4% 0px' }
  );

  onceVisible(
    document.querySelectorAll('.hw-bench'),
    (el) => el.classList.add('is-in'),
    { threshold: 0.18, rootMargin: '0px 0px -8% 0px' }
  );

  /* Two measured runs, not an interpolated slider */
  const STATES = {
    1: {
      prefill: '2,828',
      decode: '114.0',
      kept: '100',
      prefillSub: 'full budget',
      decodeSub: 'full budget',
      keptSub: 'baseline',
      bar: 100,
      note: 'Full budget: every expert the run touched fits in memory. Apple M5 Pro, 48 GB, Qwen3.6-35B-A3B, 4-bit.',
    },
    0.5: {
      prefill: '2,717',
      decode: '82.2',
      kept: '96.1',
      prefillSub: '2,828 → 2,717',
      decodeSub: '114.0 → 82.2 · 72.1% kept',
      keptSub: 'of full-budget prefill',
      bar: 96.1,
      note: 'Half the memory: prefill barely moves and decode keeps 72%. The model slows gradually instead of stalling.',
    },
  };

  document.querySelectorAll('.hw-budget').forEach((panel) => {
    const buttons = [...panel.querySelectorAll('[data-rge]')];
    const field = (name) => panel.querySelector(`[data-rge-${name}]`);
    const fields = {
      prefill: field('prefill'),
      decode: field('decode'),
      kept: field('kept'),
      prefillSub: field('prefill-sub'),
      decodeSub: field('decode-sub'),
      keptSub: field('kept-sub'),
      bar: field('bar'),
      note: field('note'),
    };

    const apply = (key) => {
      const state = STATES[key];
      if (!state) return;
      for (const name of ['prefill', 'decode', 'kept', 'prefillSub', 'decodeSub', 'keptSub', 'note']) {
        if (fields[name]) fields[name].textContent = state[name];
      }
      if (fields.bar) fields.bar.style.width = `${state.bar}%`;
      buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rge === String(key))));
    };

    buttons.forEach((button) => button.addEventListener('click', () => apply(button.dataset.rge)));
  });
})();
