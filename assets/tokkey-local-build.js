/**
 * "One prompt. A whole game." (snippets/tokkey-local-build.liquid). When the workbench scrolls into view it
 * types the prompt, ticks off the build steps and streams the real game source ([data-lb-source]) with live line
 * and token counters, then loads the playable game (data-game, an iframe document) into the right pane.
 * "Watch it build" replays the sequence; "Play full screen" opens the game over the viewport.
 * On narrow screens the game unloads while the workbench is off screen and reloads on return, keeping memory low.
 */
class TokkeyLocalBuild extends HTMLElement {
  /** Length of the code stream in ms */
  static STREAM_MS = 9000;
  /** Code lines kept on screen while streaming */
  static VISIBLE_LINES = 26;
  /** Rough characters per token for source code, used for the token counter */
  static CHARS_PER_TOKEN = 3.6;
  static KEYWORDS = /\b(const|let|var|function|return|if|else|for|while|new|class|this|true|false|null|of|in|typeof|break|continue)\b/g;

  connectedCallback() {
    this.win = this.querySelector('.lb-win');
    this.typed = this.querySelector('.lb-typed');
    this.prompt = this.querySelector('.lb-prompt');
    this.code = this.querySelector('.lb-pre code');
    this.lines = this.querySelector('.lb-lines');
    this.tokens = this.querySelector('.lb-tokens');
    this.prog = this.querySelector('.lb-prog i');
    this.bpText = this.querySelector('.lb-bp-text');
    this.steps = [...this.querySelectorAll('.lb-steps li')];
    this.wrap = this.querySelector('.lb-game-wrap');
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    /** Desktop keeps the game loaded; phones only while the workbench is near the viewport */
    this.inline = matchMedia('(min-width: 1024px)');
    this.source = Promise.resolve(this.querySelector('[data-lb-source]')?.textContent.trim() ?? '');

    this.controller = new AbortController();
    const { signal } = this.controller;
    this.querySelector('[data-lb-replay]')?.addEventListener('click', () => this.run(true), { signal });
    this.querySelector('[data-lb-full]')?.addEventListener('click', () => this.openGame(), { signal });
    this.querySelector('[data-lb-close]')?.addEventListener('click', () => this.closeGame(), { signal });
    this.querySelector('.lb-blueprint')?.addEventListener('click', () => this.win.dataset.state === 'done' && this.openGame(), { signal });
    document.addEventListener('keydown', (e) => e.key === 'Escape' && this.closeGame(), { signal });
    document.addEventListener('fullscreenchange', () => !document.fullscreenElement && this.closeGame(), { signal });

    this.io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        this.io.disconnect();
        this.run(false);
      },
      { threshold: 0.35 }
    );
    this.io.observe(this.win);

    this.visibility = new IntersectionObserver(([entry]) => this.toggleGame(entry.isIntersecting), {
      rootMargin: '200px 0px',
    });
    this.visibility.observe(this.win);
  }

  /** Phones: frees the game's memory off screen and brings it back once the build is done and in view */
  toggleGame(visible) {
    if (this.inline.matches || this.wrap.classList.contains('is-full')) return;
    if (!visible) this.wrap.querySelector('iframe')?.remove();
    else if (this.win.dataset.state === 'done') this.loadGame();
  }

  disconnectedCallback() {
    this.controller?.abort();
    this.io?.disconnect();
    this.visibility?.disconnect();
    cancelAnimationFrame(this.raf);
  }

  setState(state) {
    this.win.dataset.state = state;
  }

  /** Full sequence: type prompt → stream code → load game */
  async run(replay) {
    const token = (this.runId = (this.runId || 0) + 1);
    const alive = () => token === this.runId;
    cancelAnimationFrame(this.raf);
    this.unloadGame();
    this.steps.forEach((li) => li.classList.remove('on', 'done'));
    this.code.textContent = '';
    this.lines.textContent = '0';
    this.tokens.textContent = '0';
    this.prog.style.transform = 'scaleX(0)';

    const text = this.prompt.dataset.text;
    const src = await this.source;
    if (!alive()) return;

    if (this.reduced || !src) {
      this.typed.textContent = text;
      this.steps.forEach((li) => li.classList.add('done'));
      this.showCode(src, src.length);
      return this.finish();
    }

    this.setState('typing');
    this.bpText.textContent = 'Reading prompt';
    this.typed.textContent = '';
    const typeMs = replay ? 900 : 1800;
    await this.animate(typeMs, (p) => (this.typed.textContent = text.slice(0, Math.round(text.length * p))), alive);
    if (!alive()) return;

    this.setState('building');
    this.bpText.textContent = 'Writing lantern-rise.html';
    await this.animate(
      TokkeyLocalBuild.STREAM_MS,
      (p) => {
        // Ease in and out so the stream starts deliberately and lands softly
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        this.showCode(src, Math.round(src.length * e));
        this.prog.style.transform = `scaleX(${e})`;
        this.steps.forEach((li, i) => {
          const at = parseFloat(li.dataset.at);
          const next = parseFloat(this.steps[i + 1]?.dataset.at ?? '1');
          li.classList.toggle('on', e >= at && e < next);
          li.classList.toggle('done', e >= next);
        });
      },
      alive
    );
    if (!alive()) return;
    this.finish();
  }

  /** Calls draw(progress 0..1) every frame for ms milliseconds */
  animate(ms, draw, alive) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const frame = (now) => {
        if (!alive()) return resolve();
        const p = Math.min(1, (now - t0) / ms);
        draw(p);
        if (p < 1) this.raf = requestAnimationFrame(frame);
        else resolve();
      };
      this.raf = requestAnimationFrame(frame);
    });
  }

  /** Shows the last lines of src up to `upto` characters, lightly highlighted */
  showCode(src, upto) {
    const part = src.slice(0, upto);
    const all = part.split('\n');
    // A trailing newline starts no new line of code
    const count = all.at(-1) === '' ? all.length - 1 : all.length;
    this.lines.textContent = count.toLocaleString('en-US');
    this.tokens.textContent = Math.round(upto / TokkeyLocalBuild.CHARS_PER_TOKEN).toLocaleString('en-US');
    const start = Math.max(0, all.length - TokkeyLocalBuild.VISIBLE_LINES);
    this.code.innerHTML = all
      .slice(start)
      .map((line, i) => `<span class="lb-ln">${start + i + 1}</span>${this.highlight(line)}`)
      .join('\n');
  }

  highlight(line) {
    const esc = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const comment = esc.indexOf('//');
    if (comment > -1 && !/['"`][^'"`]*\/\//.test(esc.slice(0, comment + 2))) {
      return this.highlightCode(esc.slice(0, comment)) + `<i class="lb-cm">${esc.slice(comment)}</i>`;
    }
    return this.highlightCode(esc);
  }

  highlightCode(s) {
    return s
      .split(/('[^']*'|"[^"]*"|`[^`]*`)/)
      .map((chunk, i) =>
        i % 2
          ? `<i class="lb-st">${chunk}</i>`
          : chunk
              .replace(TokkeyLocalBuild.KEYWORDS, '<i class="lb-kw">$1</i>')
              .replace(/\b(\d+(?:\.\d+)?)\b/g, '<i class="lb-nu">$1</i>')
      )
      .join('');
  }

  finish() {
    this.steps.forEach((li) => {
      li.classList.remove('on');
      li.classList.add('done');
    });
    this.prog.style.transform = 'scaleX(1)';
    this.bpText.textContent = 'Launching build';
    this.loadGame();
    this.setState('done');
  }

  async loadGame() {
    if (this.wrap.querySelector('iframe')) return;
    const frame = document.createElement('iframe');
    frame.className = 'lb-game';
    frame.title = 'Lantern Rise, a playable mini-game written by a local model';
    // The game runs from the same source that was streamed
    frame.srcdoc = this.dataset.game.replace('</body>', `<script>${await this.source}</script></body>`);
    this.wrap.prepend(frame);
  }

  unloadGame() {
    this.closeGame();
    this.wrap.querySelector('iframe')?.remove();
  }

  async openGame() {
    if (this.win.dataset.state !== 'done') {
      this.runId++;
      cancelAnimationFrame(this.raf);
      this.typed.textContent = this.prompt.dataset.text;
      this.showCode(await this.source, (await this.source).length);
      this.finish();
    }
    if (this.wrap.classList.contains('is-full')) return;
    await this.loadGame();
    this.wrap.classList.add('is-full');
    this.wrap.querySelector('iframe')?.focus();
    const request = this.wrap.requestFullscreen || this.wrap.webkitRequestFullscreen;
    try {
      await request?.call(this.wrap);
    } catch {
      // Native full screen refused: the fixed overlay already covers the viewport
    }
  }

  closeGame() {
    if (!this.wrap?.classList.contains('is-full')) return;
    this.wrap.classList.remove('is-full');
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
    }
    this.querySelector('[data-lb-full]')?.focus();
  }
}

if (!customElements.get('tokkey-local-build')) customElements.define('tokkey-local-build', TokkeyLocalBuild);
