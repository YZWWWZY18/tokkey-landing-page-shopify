/**
 * Phone Docs drawer of the Tokkey Blog and Docs pages (snippets/tokkey-docs-nav.liquid). The drawer is a native
 * modal <dialog> opened and closed by commandfor/command buttons; <tokkey-docs-drawer> closes it when a link is
 * followed and wires those buttons itself in browsers without Invoker Commands.
 */
class TokkeyDocsDrawer extends HTMLElement {
  /** @type {AbortController | null} */
  #abort = null;

  connectedCallback() {
    const dialog = this.querySelector('dialog');
    if (!dialog) return;

    this.#abort?.abort();
    this.#abort = new AbortController();
    const { signal } = this.#abort;

    // Following a link (often an anchor on the same page) should reveal the page behind the drawer
    dialog.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('a')) dialog.close();
    }, { signal });

    if ('command' in HTMLButtonElement.prototype) return;
    document.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest(`button[commandfor="${CSS.escape(dialog.id)}"]`);
      if (!button) return;
      if (button.getAttribute('command') === 'show-modal') dialog.showModal();
      else dialog.close();
    }, { signal });
  }

  disconnectedCallback() {
    this.#abort?.abort();
    this.#abort = null;
  }
}

if (!customElements.get('tokkey-docs-drawer')) {
  customElements.define('tokkey-docs-drawer', TokkeyDocsDrawer);
}
