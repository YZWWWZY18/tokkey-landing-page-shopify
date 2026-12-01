/**
 * Blog page behaviour (prototype blog.html): <tokkey-blog> filters the server-rendered posts by category
 * (chips, side nav links and the URL hash stay in sync) and reveals them a page at a time with "Load more".
 * Markup: sections/tokkey-blog.liquid; the side nav and its drawer: snippets/tokkey-docs-nav.liquid.
 */
class TokkeyBlog extends HTMLElement {
  /** Posts revealed per page */
  static PAGE_SIZE = 4;

  /** @type {AbortController | null} */
  #abort = null;
  #category = 'all';
  #visible = TokkeyBlog.PAGE_SIZE;

  connectedCallback() {
    this.#abort?.abort();
    this.#abort = new AbortController();
    const { signal } = this.#abort;

    this.addEventListener('click', (event) => this.#onClick(event), { signal });
    window.addEventListener('hashchange', () => this.#setCategory(this.#hashCategory()), { signal });
    this.#setCategory(this.#hashCategory());
  }

  disconnectedCallback() {
    this.#abort?.abort();
    this.#abort = null;
  }

  /** Category named by the URL hash, or "all" when the hash is empty or unknown */
  #hashCategory() {
    const hash = decodeURIComponent(location.hash.slice(1));
    return this.querySelector(`.bl-chip[data-category="${CSS.escape(hash)}"]`) ? hash : 'all';
  }

  /** @param {MouseEvent} event */
  #onClick(event) {
    if (!(event.target instanceof Element)) return;

    if (event.target.closest('[data-more]')) {
      this.#visible += TokkeyBlog.PAGE_SIZE;
      this.#render();
      return;
    }

    // Chips and side nav links (desktop and drawer) both carry data-category; posts carry it too
    const filter = event.target.closest('[data-category]');
    if (!(filter instanceof HTMLElement) || filter.classList.contains('bl-post')) return;
    event.preventDefault();
    history.replaceState(null, '', `#${filter.dataset.category}`);
    this.#setCategory(filter.dataset.category ?? 'all');
  }

  /** @param {string} category */
  #setCategory(category) {
    this.#category = category;
    this.#visible = TokkeyBlog.PAGE_SIZE;
    this.#render();
  }

  /** Syncs chip and nav states, then shows the first #visible posts of the active category */
  #render() {
    for (const chip of this.querySelectorAll('.bl-chip')) {
      chip.setAttribute('aria-pressed', String(chip.dataset.category === this.#category));
    }
    for (const link of this.querySelectorAll('.tk-dnav a[data-category]')) {
      if (link.dataset.category === this.#category) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }

    let matches = 0;
    for (const post of this.querySelectorAll('.bl-post')) {
      const match = this.#category === 'all' || post.dataset.category === this.#category;
      post.hidden = !match || matches >= this.#visible;
      if (match) matches += 1;
    }

    const empty = this.querySelector('.bl-empty');
    if (empty) empty.hidden = matches > 0;
    const more = this.querySelector('.bl-more');
    if (more) more.hidden = matches <= this.#visible;
  }
}

if (!customElements.get('tokkey-blog')) {
  customElements.define('tokkey-blog', TokkeyBlog);
}
