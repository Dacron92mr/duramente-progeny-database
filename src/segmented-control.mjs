import { escapeHtml } from './format.mjs';
import { icon } from './icons.mjs';

export function choiceField(id, label, choices, selected = choices[0][0]) {
  const buttons = choices.map(([value, text, symbol]) => {
    const checked = String(value) === String(selected);
    const name = escapeHtml(text);
    return `<button type="button" role="radio" value="${escapeHtml(value)}" aria-checked="${checked}" tabindex="${checked ? 0 : -1}"${symbol ? ` aria-label="${name}" title="${name}"` : ''}>${symbol ? icon(symbol) : name}</button>`;
  }).join('');
  return `<library-segments class="choice-control" id="${escapeHtml(id)}" role="radiogroup" aria-label="${escapeHtml(label)}">${buttons}</library-segments>`;
}

// Selection and keyboard navigation belong to each control. The shared thumb
// follows that selection, including URL restoration and programmatic changes.
export function defineLibrarySegments() {
  if (customElements.get('library-segments')) return;
  customElements.define('library-segments', class extends HTMLElement {
    get value() {
      return this.querySelector(':scope > [aria-checked="true"]')?.value ?? '';
    }

    set value(value) {
      for (const button of this.querySelectorAll(':scope > [role="radio"]')) {
        const checked = button.value === String(value);
        button.setAttribute('aria-checked', String(checked));
        button.tabIndex = checked ? 0 : -1;
      }
    }

    connectedCallback() {
      if (this.matches('.choice-control[role="radiogroup"]')) {
        this.onclick = event => {
          const button = event.target.closest('button');
          if (!button || button.disabled || this.value === button.value) return;
          this.value = button.value;
          const select = this.previousElementSibling;
          const model = select?.matches('select[data-choice-model]') ? select : this;
          if (model !== this) model.value = button.value;
          model.dispatchEvent(new Event('input', {bubbles:true}));
          model.dispatchEvent(new Event('change', {bubbles:true}));
        };
        this.onkeydown = event => {
          const buttons = [...this.querySelectorAll('button:enabled')];
          const index = buttons.indexOf(event.target);
          const delta = {ArrowLeft:-1, ArrowUp:-1, ArrowRight:1, ArrowDown:1}[event.key];
          const next = event.key === 'Home' ? buttons[0] : event.key === 'End' ? buttons.at(-1)
            : delta && buttons[(index + delta + buttons.length) % buttons.length];
          if (!next || index < 0) return;
          event.preventDefault();
          next.focus();
          next.click();
        };
      }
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
