// Selection and keyboard navigation belong to each control. The shared thumb
// follows that selection, including URL restoration and programmatic changes.
export function defineLibrarySegments() {
  if (customElements.get('library-segments')) return;
  customElements.define('library-segments', class extends HTMLElement {
    connectedCallback() {
      this.sizes = new ResizeObserver(() => this.positionThumb());
      this.observeButtons();
      this.selection = new MutationObserver(changes => {
        if (changes.some(change => change.type === 'childList')) this.observeButtons();
        this.positionThumb();
      });
      this.selection.observe(this, { subtree: true, childList: true, attributes: true,
        attributeFilter: ['class', 'hidden', 'aria-selected', 'aria-pressed', 'aria-checked'] });
      this.positionThumb();
    }

    disconnectedCallback() {
      this.sizes.disconnect();
      this.selection.disconnect();
    }

    observeButtons() {
      this.sizes.disconnect();
      this.sizes.observe(this);
      for (const button of this.querySelectorAll(':scope > button')) this.sizes.observe(button);
    }

    positionThumb() {
      const selected = this.querySelector(':scope > :is([aria-checked="true"], [aria-pressed="true"], [aria-selected="true"], .active)');
      if (!selected?.offsetWidth) {
        this.removeAttribute('data-thumb');
        return;
      }
      const values = { x: selected.offsetLeft, y: selected.offsetTop, w: selected.offsetWidth, h: selected.offsetHeight };
      for (const [key, pixels] of Object.entries(values)) {
        this.style.setProperty('--thumb-' + key, pixels + 'px');
      }
      this.setAttribute('data-thumb', '');
    }
  });
}
