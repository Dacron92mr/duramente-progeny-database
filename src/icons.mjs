// All controls share the same 18-unit monochrome symbol sheet.
export function icon(name) {
  return `<svg class="ui-icon" viewBox="0 0 18 18" aria-hidden="true" focusable="false"><use href="./icons.svg#${name}"></use></svg>`;
}
