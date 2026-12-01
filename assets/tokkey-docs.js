/**
 * Docs page behaviour (prototype devdoc.html): <tokkey-docs> copies the doc text ("Copy page as Markdown") and
 * the first terminal command, marks the step in view in the "On this page" rail, and swaps the "Was this page
 * helpful?" row for a thank-you. Markup: sections/tokkey-docs.liquid.
 */
class TokkeyDocs extends HTMLElement {
  /** How long a "Copied" label stays before the Copy button resets */
  static COPIED_MS = 1500;

  /** @type {AbortController | null} */
  #abort = null;
  /** @type {IntersectionObserver | null} */
  #observer = null;
  /** @type {number | undefined} */
  #copiedTimer;

  connectedCallback() {
    this.disconnectedCallback();
    this.#abort = new AbortController();
    this.addEventListener('click', (event) => this.#onClick(event), { signal: this.#abort.signal });
    this.#observeSteps();
  }

  disconnectedCallback() {
    this.#abort?.abort();
    this.#abort = null;
    this.#observer?.disconnect();
    this.#observer = null;
    clearTimeout(this.#copiedTimer);
  }

  /** @param {MouseEvent} event */
  #onClick(event) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button');
    if (!(button instanceof HTMLButtonElement)) return;

    if (button.matches('[data-copy-page]')) {
      const doc = this.querySelector('.dk-doc');
      if (doc instanceof HTMLElement) this.#copy(doc.innerText);
      button.textContent = 'Copied';
    } else if (button.matches('[data-copy-code]')) {
      // Copy only the command: the first line without its "$ " prompt
      const pre = button.closest('.dk-code')?.querySelector('pre');
      if (pre) this.#copy(pre.innerText.split('\n')[0].replace(/^\$ /, ''));
      button.textContent = 'Copied';
      clearTimeout(this.#copiedTimer);
      this.#copiedTimer = setTimeout(() => (button.textContent = 'Copy'), TokkeyDocs.COPIED_MS);
    } else if (button.dataset.helpful) {
      const row = button.closest('.dk-help');
      if (row) row.textContent = button.dataset.helpful;
    }
  }

  /** @param {string} text */
  #copy(text) {
    navigator.clipboard?.writeText(text).catch(() => {});
  }

  /** Marks the rail link of the step crossing the upper part of the viewport */
  #observeSteps() {
    const links = [...this.querySelectorAll('.dk-otp__links a[href^="#"]')];
    if (!links.length) return;

    this.#observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        for (const link of links) {
          if (link.getAttribute('href') === `#${entry.target.id}`) link.setAttribute('aria-current', 'location');
          else link.removeAttribute('aria-current');
        }
      }
    }, { rootMargin: '-20% 0px -70% 0px' });

    for (const link of links) {
      const step = this.querySelector(link.getAttribute('href') ?? '');
      if (step) this.#observer.observe(step);
    }
  }
}

if (!customElements.get('tokkey-docs')) {
  customElements.define('tokkey-docs', TokkeyDocs);
}
