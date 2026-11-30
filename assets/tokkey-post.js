/**
 * TokenFlow MoE article ("Running large MoE models faster on Mac"), ported from the prototype post.html.
 * Owns the reading-progress bar, the contents scrollspy, "Copy link", and the five interactive figures:
 * memory pressure slider, co-design stack inspector, phase-aware kernel toggle, lookahead pipeline
 * toggle, budgeted-residency expert grid, and the Chart.js benchmark charts (Chart.js loads before this).
 */
class TokkeyPost extends HTMLElement {
  /** Segmented-control pill classes shared by every figure toggle */
  static PILL_ACTIVE = 'px-3.5 py-1 rounded-full bg-white text-[#1C1D1B] shadow-sm transition-colors';
  static PILL_IDLE = 'px-3.5 py-1 rounded-full text-[#7E7F7A] hover:text-[#1C1D1B] transition-colors';

  /** Highlighted / dimmed card classes for the phase-aware kernel figure */
  static CARD_ON = 'p-4 rounded-lg border border-[#3A8F12]/45 bg-[#EEF7E8]/50 transition-all';
  static CARD_OFF = 'p-4 rounded-lg border border-[#E6E5E0] bg-[#F8F8F6] opacity-75 transition-all';

  /** Figure 1: memory allocations (% of nominal RAM) at each context length */
  static CONTEXT_PRESETS = {
    1: { label: '1×', weights: 50, kv: 7, scratch: 10, os: 14, headroom: 19, overflow: 0, note: 'At short context (1×), all four allocations fit comfortably inside nominal unified memory.' },
    2: { label: '2×', weights: 50, kv: 14, scratch: 10, os: 14, headroom: 12, overflow: 0, note: 'Doubling context (2×) doubles the KV cache linearly, narrowing the remaining memory headroom.' },
    3: { label: '4×', weights: 48, kv: 28, scratch: 10, os: 14, headroom: 0, overflow: 2, note: 'At 4× context, linear KV growth pushes total demand past nominal RAM—forcing eviction or paging.' },
    4: { label: '6×', weights: 34, kv: 42, scratch: 10, os: 14, headroom: 0, overflow: 16, note: 'At 6× context, static full residency cannot fit; TokenFlow budgets expert residency and prefetches ahead.' },
  };

  /** Figure 2: what each layer of the co-design stack does */
  static LAYERS = {
    weight: {
      title: 'Weight Layer',
      desc: 'Organized at expert granularity into addressable, independently swappable units.',
      signal: '→ Shares expert addresses, bit-width, and exact working-set footprint with the Runtime.',
    },
    runtime: {
      title: 'Runtime',
      desc: 'Tracks inference phase, context state, and memory budget to orchestrate execution order and data movement.',
      signal: '→ Coordinates lookahead prefetching, reuse-ranked residency, and phase-specific kernel dispatch.',
    },
    kernel: {
      title: 'Kernel Ecosystem',
      desc: 'Maps sparse, low-bit workloads directly onto efficient Metal execution paths.',
      signal: '→ Adapts directly to uneven MoE expert batches and Apple Silicon GPU threadgroups.',
    },
    hardware: {
      title: 'Hardware Foundation (Apple Silicon)',
      desc: 'Executes compute over unified memory with minimal idle cycles.',
      signal: '→ Runs 100% of compute on the host Mac GPU and unified memory, kept saturated by overlap.',
    },
  };

  /** Figure 5: experts ranked by reuse; the top eight stay resident at RGE=0.5 */
  static EXPERTS = [
    { id: 'E01', rank: 96, hot: true }, { id: 'E02', rank: 92, hot: true },
    { id: 'E04', rank: 88, hot: true }, { id: 'E06', rank: 84, hot: true },
    { id: 'E08', rank: 79, hot: true }, { id: 'E09', rank: 75, hot: true },
    { id: 'E12', rank: 70, hot: true }, { id: 'E15', rank: 66, hot: true },
    { id: 'E03', rank: 38, hot: false }, { id: 'E05', rank: 34, hot: false },
    { id: 'E07', rank: 29, hot: false }, { id: 'E10', rank: 24, hot: false },
    { id: 'E11', rank: 19, hot: false }, { id: 'E13', rank: 15, hot: false },
    { id: 'E14', rank: 11, hot: false }, { id: 'E16', rank: 8, hot: false },
  ];

  /** Figure 6: benchmark series per tab */
  static BENCHMARKS = {
    runtime: {
      title: '4.1 Runtime Comparison (Full Residency)',
      labels: ['TokenFlow', 'Lily', 'mlx-vlm'],
      prefill: [2828.12, 2241.2, 2556.9],
      decode: [114.03, 108.0, 92.064],
    },
    gguf: {
      title: '4.2 GGUF Execution Path',
      labels: ['TokenFlow (GGUF)', 'Kapitsa (Converted)'],
      prefill: [2313.56, 1031.0],
      decode: [67.29, 73.8],
    },
    rge: {
      title: '4.3 Graceful Degradation Under Constrained Memory (RGE=0.5)',
      labels: ['Full Residency', 'Low Memory (RGE=0.5)'],
      prefill: [2828.12, 2716.86],
      decode: [114.03, 82.19],
    },
    profile: { title: 'Two-Phase Execution Profile (Prefill vs. Decode)' },
  };

  /** Chart colours */
  static PALETTE = {
    primary: '#3A8F12',
    secondary: '#9A9B95',
    tertiary: '#C8C8C2',
    fullBar: '#2D2E2B',
    text: '#4E4F4B',
    grid: 'rgba(28, 29, 27, 0.055)',
    ink: '#1C1D1B',
  };

  connectedCallback() {
    this.abort = new AbortController();
    this.charts = [];

    this.setupProgress();
    this.setupCopyLink();
    this.setupMemoryFigure();
    this.setupStackFigure();
    this.setupPhaseFigure();
    this.setupPipelineFigure();
    this.setupResidencyFigure();
    this.setupBenchmarks();
  }

  disconnectedCallback() {
    this.abort?.abort();
    clearTimeout(this.toastTimer);
    for (const chart of this.charts) chart.destroy();
  }

  /** @param {string} id @returns {HTMLElement | null} */
  byId(id) {
    return this.querySelector(`#${id}`);
  }

  /**
   * Adds a listener that is removed when the element disconnects.
   * @param {EventTarget | null} target
   * @param {string} type
   * @param {EventListener} handler
   * @param {AddEventListenerOptions} [options]
   */
  listen(target, type, handler, options = {}) {
    target?.addEventListener(type, handler, { ...options, signal: this.abort.signal });
  }

  /** Reading-progress bar plus contents scrollspy */
  setupProgress() {
    this.progressBar = this.byId('reading-progress');
    this.tocLinks = [...this.querySelectorAll('#toc-nav .toc-link')];
    this.tocSections = this.tocLinks.map((link) => this.byId(link.getAttribute('href').slice(1))).filter(Boolean);
    this.listen(window, 'scroll', () => this.updateScrollUI(), { passive: true });
    this.updateScrollUI();
  }

  updateScrollUI() {
    const docHeight = document.documentElement.scrollHeight - innerHeight;
    const pct = docHeight > 0 ? Math.min(100, Math.max(0, (scrollY / docHeight) * 100)) : 0;
    if (this.progressBar) this.progressBar.style.width = `${pct}%`;

    let currentId = this.tocSections[0]?.id;
    for (const section of this.tocSections) {
      if (section.getBoundingClientRect().top <= 140) currentId = section.id;
    }
    for (const link of this.tocLinks) link.classList.toggle('active', link.getAttribute('href') === `#${currentId}`);
  }

  /** "Copy link" copies the page URL and confirms with a toast */
  setupCopyLink() {
    this.toast = this.byId('toast');
    this.toastMsg = this.byId('toast-msg');
    this.listen(this.byId('copy-link-btn'), 'click', async () => {
      const url = this.dataset.shareUrl || location.href;
      try {
        await navigator.clipboard.writeText(url);
        this.showToast('Article link copied');
      } catch {
        this.showToast('Copy failed: select the address bar to copy the link');
      }
    });
  }

  /** @param {string} message */
  showToast(message) {
    if (!this.toast || !this.toastMsg) return;
    this.toastMsg.textContent = message;
    this.toast.classList.remove('opacity-0', 'translate-y-4');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.classList.add('opacity-0', 'translate-y-4'), 2600);
  }

  /** Figure 1: the context slider grows the KV cache until demand overflows RAM */
  setupMemoryFigure() {
    const slider = this.byId('context-slider');
    this.listen(slider, 'input', () => this.renderMemory(TokkeyPost.CONTEXT_PRESETS[slider.value]));
  }

  /** @param {(typeof TokkeyPost.CONTEXT_PRESETS)[1]} p */
  renderMemory(p) {
    const [label, weights, kv, scratch, os, headroom] = ['context-label', 'bar-weights', 'bar-kv', 'bar-scratch', 'bar-os', 'bar-headroom'].map((id) => this.byId(id));
    const overflowRow = this.byId('bar-overflow-row');
    const overflowFill = this.byId('bar-overflow-fill');
    const overflowTag = this.byId('overflow-tag');
    const note = this.byId('memory-pressure-note')?.querySelector('span');
    if (!label || !weights || !kv || !scratch || !os || !headroom) return;

    label.textContent = p.label;
    weights.style.width = `${p.weights}%`;
    weights.textContent = p.overflow > 0 ? 'Resident weights' : 'Expert weights';
    kv.style.width = `${p.kv}%`;
    kv.textContent = p.kv >= 12 ? 'KV cache' : 'KV';
    scratch.style.width = `${p.scratch}%`;
    os.style.width = `${p.os}%`;
    headroom.style.display = p.headroom > 0 ? 'flex' : 'none';
    if (p.headroom > 0) {
      headroom.style.width = `${p.headroom}%`;
      headroom.textContent = p.headroom >= 10 ? 'Headroom' : '';
    }
    overflowRow?.classList.toggle('hidden', p.overflow === 0);
    if (overflowFill) overflowFill.style.width = `${Math.min(100, p.overflow * 4.5)}%`;
    if (overflowTag) {
      overflowTag.textContent = p.overflow > 0 ? 'Exceeds RAM ceiling' : 'Fits in RAM';
      overflowTag.className = p.overflow > 0 ? 'text-[#B91C1C] font-medium' : 'text-[#7E7F7A]';
    }
    if (note) note.textContent = p.note;
  }

  /** Figure 2: clicking a layer of the stack fills the inspector */
  setupStackFigure() {
    const rows = [...this.querySelectorAll('#stack-layers .layer-row')];
    const title = this.byId('inspector-title');
    const desc = this.byId('inspector-desc');
    const signal = this.byId('inspector-signal');
    for (const row of rows) {
      this.listen(row, 'click', () => {
        for (const r of rows) r.classList.toggle('active', r === row);
        const d = TokkeyPost.LAYERS[row.dataset.layer];
        if (!d) return;
        if (title) title.textContent = d.title;
        if (desc) desc.textContent = d.desc;
        if (signal) signal.textContent = d.signal;
      });
    }
  }

  /** Figure 3: prefill / decode toggle highlights that phase's kernel path */
  setupPhaseFigure() {
    this.listen(this.byId('phase-btn-prefill'), 'click', () => this.setPhase('prefill'));
    this.listen(this.byId('phase-btn-decode'), 'click', () => this.setPhase('decode'));
  }

  /** @param {'prefill' | 'decode'} mode */
  setPhase(mode) {
    for (const phase of ['prefill', 'decode']) {
      const on = phase === mode;
      const button = this.byId(`phase-btn-${phase}`);
      const card = this.byId(`card-${phase}`);
      const path = this.byId(`svg-path-${phase}`);
      const arrow = this.byId(`svg-arrow-${phase}`);
      const node = this.byId(`svg-node-${phase}`);
      if (button) button.className = on ? TokkeyPost.PILL_ACTIVE : TokkeyPost.PILL_IDLE;
      if (button) button.setAttribute('aria-pressed', String(on));
      if (card) card.className = on ? TokkeyPost.CARD_ON : TokkeyPost.CARD_OFF;
      path?.setAttribute('stroke', on ? '#3A8F12' : '#D5D4CE');
      path?.setAttribute('stroke-width', on ? '2' : '1.4');
      if (on) path?.removeAttribute('stroke-dasharray');
      else path?.setAttribute('stroke-dasharray', '4 3');
      arrow?.setAttribute('fill', on ? '#3A8F12' : '#D5D4CE');
      node?.setAttribute('opacity', on ? '1' : '0.48');
    }
  }

  /** Figure 4: naive vs. TokenFlow pipeline timeline */
  setupPipelineFigure() {
    this.listen(this.byId('pipe-btn-tokenflow'), 'click', () => this.setPipeline(true));
    this.listen(this.byId('pipe-btn-naive'), 'click', () => this.setPipeline(false));
  }

  /** @param {boolean} tokenflow */
  setPipeline(tokenflow) {
    this.byId('svg-group-tokenflow')?.classList.toggle('hidden', !tokenflow);
    this.byId('svg-group-naive')?.classList.toggle('hidden', tokenflow);
    const tfButton = this.byId('pipe-btn-tokenflow');
    const naiveButton = this.byId('pipe-btn-naive');
    if (tfButton) tfButton.className = tokenflow ? TokkeyPost.PILL_ACTIVE : TokkeyPost.PILL_IDLE;
    if (naiveButton) naiveButton.className = tokenflow ? TokkeyPost.PILL_IDLE : TokkeyPost.PILL_ACTIVE;
    tfButton?.setAttribute('aria-pressed', String(tokenflow));
    naiveButton?.setAttribute('aria-pressed', String(!tokenflow));
    const caption = this.byId('pipeline-caption');
    if (caption) {
      caption.textContent = tokenflow
        ? 'Routing signals trigger asynchronous staging half a step ahead of compute, eliminating GPU idle bubbles.'
        : 'Without lookahead, missing experts trigger reactive stalls during kernel execution.';
    }
  }

  /** Figure 5: full residency vs. RGE=0.5 */
  setupResidencyFigure() {
    this.listen(this.byId('rge-btn-full'), 'click', () => this.renderResidency(true));
    this.listen(this.byId('rge-btn-half'), 'click', () => this.renderResidency(false));
    this.renderResidency(true);
  }

  /** @param {boolean} full */
  renderResidency(full) {
    const grid = this.byId('expert-grid');
    if (!grid) return;
    const fullButton = this.byId('rge-btn-full');
    const halfButton = this.byId('rge-btn-half');
    if (fullButton) fullButton.className = full ? TokkeyPost.PILL_ACTIVE : TokkeyPost.PILL_IDLE;
    if (halfButton) halfButton.className = full ? TokkeyPost.PILL_IDLE : TokkeyPost.PILL_ACTIVE;
    fullButton?.setAttribute('aria-pressed', String(full));
    halfButton?.setAttribute('aria-pressed', String(!full));

    grid.innerHTML = TokkeyPost.EXPERTS.map((e, i) => {
      const divider =
        !full && i === 8
          ? '<div class="col-span-4 flex items-center gap-2 py-0.5 text-[10.5px] text-[#7E7F7A]"><span class="h-px flex-1 bg-[#E6E5E0]"></span><span>RGE=0.5 cutoff</span><span class="h-px flex-1 bg-[#E6E5E0]"></span></div>'
          : '';
      const cell =
        full || e.hot
          ? `<div class="expert-cell p-2.5 rounded-lg bg-[#EEF7E8] border border-[#3A8F12]/25 text-[#3A8F12] text-xs font-medium tabular"><div class="mb-1.5">${e.id}</div><div class="w-full h-1 rounded-full bg-black/[0.06] overflow-hidden"><div class="h-full bg-[#3A8F12] rounded-full" style="width:${e.rank}%"></div></div></div>`
          : `<div class="expert-cell p-2.5 rounded-lg bg-[#F8F8F6] border border-dashed border-[#D7D6D0] text-[#9A9B95] text-xs tabular opacity-65"><div class="mb-1.5">${e.id}</div><div class="w-full h-1 rounded-full bg-black/[0.05] overflow-hidden"><div class="h-full bg-[#C8C8C2] rounded-full" style="width:${e.rank}%"></div></div></div>`;
      return divider + cell;
    }).join('');

    const unit = '<span class="text-xs font-normal text-[#7E7F7A]">tok/s</span>';
    const set = (id, prop, value) => {
      const el = this.byId(id);
      if (el) el[prop] = value;
    };
    set('rge-resident-count', 'textContent', full ? '16 / 16 resident' : '8 / 16 resident (top reuse)');
    set('rge-prefill-val', 'innerHTML', `${full ? '2,828.12' : '2,716.86'} ${unit}`);
    set('rge-prefill-pct', 'textContent', full ? '100.0%' : '96.1%');
    set('rge-decode-val', 'innerHTML', `${full ? '114.03' : '82.19'} ${unit}`);
    set('rge-decode-pct', 'textContent', full ? '100.0%' : '72.1%');
    const prefillBar = this.byId('rge-prefill-bar');
    const decodeBar = this.byId('rge-decode-bar');
    if (prefillBar) prefillBar.style.width = full ? '100%' : '96.1%';
    if (decodeBar) decodeBar.style.width = full ? '100%' : '72.1%';
  }

  /** Figure 6: benchmark tabs switch between bar charts and the prefill/decode scatter */
  setupBenchmarks() {
    if (!window.Chart) return;
    const tabs = [...this.querySelectorAll('.bench-tab')];
    for (const tab of tabs) {
      this.listen(tab, 'click', () => {
        for (const t of tabs) {
          const on = t === tab;
          t.className = `bench-tab ${on ? TokkeyPost.PILL_ACTIVE : TokkeyPost.PILL_IDLE}`;
          t.setAttribute('aria-pressed', String(on));
        }
        this.renderBenchmarks(tab.dataset.bench);
      });
    }
    this.renderBenchmarks('runtime');
  }

  /** @param {string} key - A key of TokkeyPost.BENCHMARKS */
  renderBenchmarks(key) {
    const d = TokkeyPost.BENCHMARKS[key];
    const pal = TokkeyPost.PALETTE;
    const title = this.byId('bench-chart-title');
    if (title) title.textContent = d.title;
    for (const chart of this.charts) chart.destroy();
    this.charts = [];

    const profile = key === 'profile';
    this.byId('bench-bar-grid')?.classList.toggle('hidden', profile);
    this.byId('bench-scatter-wrap')?.classList.toggle('hidden', !profile);
    if (profile) {
      this.charts.push(new Chart(this.byId('scatter-chart'), this.scatterConfig()));
      return;
    }

    const colors = key === 'rge' ? [pal.fullBar, pal.primary] : key === 'gguf' ? [pal.primary, pal.secondary] : [pal.primary, pal.secondary, pal.tertiary];
    this.charts.push(new Chart(this.byId('prefill-chart'), this.barConfig(d.labels, d.prefill, colors, 3250)));
    this.charts.push(new Chart(this.byId('decode-chart'), this.barConfig(d.labels, d.decode, colors, 132)));
  }

  /** Shared font and tooltip options for the charts */
  static font(size, weight) {
    return { family: 'Inter, sans-serif', size, ...(weight ? { weight } : {}) };
  }

  static tooltip(label) {
    return { backgroundColor: '#1C1D1B', titleColor: '#F8F8F6', bodyColor: '#D5D6D0', padding: 10, callbacks: { label } };
  }

  /** Draws each bar's value above it */
  static barValueLabels = {
    id: 'barValueLabels',
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      ctx.save();
      ctx.font = '600 11.5px "Inter", sans-serif';
      ctx.fillStyle = TokkeyPost.PALETTE.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      chart.data.datasets.forEach((dataset, i) => {
        chart.getDatasetMeta(i).data.forEach((bar, index) => {
          const val = dataset.data[index];
          const text = val === 92.064 ? '92.064' : val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          ctx.fillText(text, bar.x, bar.y - 6);
        });
      });
      ctx.restore();
    },
  };

  /** Draws each scatter point's label next to it */
  static scatterLabels = {
    id: 'scatterLabels',
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      ctx.save();
      ctx.font = '500 11px "Inter", sans-serif';
      ctx.fillStyle = TokkeyPost.PALETTE.ink;
      ctx.textBaseline = 'middle';
      chart.data.datasets.forEach((dataset, i) => {
        chart.getDatasetMeta(i).data.forEach((pt, idx) => {
          const item = dataset.data[idx];
          ctx.textAlign = item.align || 'left';
          ctx.fillText(item.label, pt.x + (item.dx ?? 10), pt.y + (item.dy ?? 0));
        });
      });
      ctx.restore();
    },
  };

  /**
   * @param {string[]} labels
   * @param {number[]} data
   * @param {string[]} colors
   * @param {number} max - Suggested y-axis maximum
   */
  barConfig(labels, data, colors, max) {
    const pal = TokkeyPost.PALETTE;
    return {
      type: 'bar',
      plugins: [TokkeyPost.barValueLabels],
      data: { labels, datasets: [{ data, backgroundColor: colors, borderRadius: 6, maxBarThickness: 52 }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 22 } },
        plugins: {
          legend: { display: false },
          tooltip: TokkeyPost.tooltip((ctx) => ` ${ctx.parsed.y.toLocaleString()} tok/s`),
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: pal.text, font: TokkeyPost.font(11.5) } },
          y: { beginAtZero: true, suggestedMax: max, grid: { color: pal.grid }, ticks: { color: pal.text, font: TokkeyPost.font(11) } },
        },
      },
    };
  }

  scatterConfig() {
    const pal = TokkeyPost.PALETTE;
    const point = { borderColor: '#FFFFFF', borderWidth: 2 };
    const axis = (text, min, max) => ({
      title: { display: true, text, color: pal.text, font: TokkeyPost.font(11.5) },
      min,
      max,
      grid: { color: pal.grid },
      ticks: { color: pal.text, font: TokkeyPost.font(11) },
    });
    return {
      type: 'scatter',
      plugins: [TokkeyPost.scatterLabels],
      data: {
        datasets: [
          {
            label: 'TokenFlow',
            data: [
              { x: 2828.12, y: 114.03, label: 'TokenFlow (Full)', align: 'right', dx: -10, dy: -2 },
              { x: 2716.86, y: 82.19, label: 'TokenFlow (RGE=0.5)', align: 'right', dx: -10, dy: 2 },
              { x: 2313.56, y: 67.29, label: 'TokenFlow (GGUF)', align: 'center', dx: 0, dy: 14 },
            ],
            backgroundColor: pal.primary,
            pointRadius: 6.5,
            pointHoverRadius: 8.5,
            ...point,
          },
          {
            label: 'Other runtimes',
            data: [
              { x: 2241.2, y: 108.0, label: 'Lily', align: 'right', dx: -10, dy: 0 },
              { x: 2556.9, y: 92.064, label: 'mlx-vlm', align: 'right', dx: -10, dy: 0 },
              { x: 1031.0, y: 73.8, label: 'Kapitsa (GGUF)', align: 'left', dx: 10, dy: 0 },
            ],
            backgroundColor: pal.secondary,
            pointRadius: 6,
            pointHoverRadius: 8,
            ...point,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { color: pal.text, font: TokkeyPost.font(11.5), usePointStyle: true } },
          tooltip: TokkeyPost.tooltip((ctx) => ` ${ctx.raw.label}: Prefill ${ctx.raw.x} tok/s · Decode ${ctx.raw.y} tok/s`),
        },
        scales: {
          x: axis('Prefill throughput (tok/s)', 800, 3100),
          y: axis('Decode throughput (tok/s)', 50, 126),
        },
      },
    };
  }
}

if (!customElements.get('tokkey-post')) {
  customElements.define('tokkey-post', TokkeyPost);
}
