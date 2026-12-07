// Keep a single form value for URL restoration, native submission and existing
// chart listeners. Short choices display as radios; long lists retain typeahead.
import { icon } from './icons.mjs';

const groups = new WeakMap();
const themeIcons = {system:'display',light:'sun',dark:'moon'};

export function syncChoice(select) {
  const group = groups.get(select);
  if (!group) return;
  for (const button of group.children) {
    const checked = button.value === select.value;
    button.setAttribute('aria-checked',String(checked));
    button.tabIndex = checked ? 0 : -1;
  }
}

function choiceLabel(select) {
  if (select.ariaLabel) return select.ariaLabel;
  const label = select.labels?.[0];
  if (!label) return select.name || select.id;
  return [...label.childNodes].filter(n=>n.nodeName!=='SELECT' && n.nodeName!=='LIBRARY-SEGMENTS')
    .map(n=>n.textContent.trim()).filter(Boolean).join(' ');
}

function makeGroup(select) {
  const group = document.createElement('library-segments');
  group.className = 'choice-control';
  group.setAttribute('role','radiogroup');
  group.setAttribute('aria-label',choiceLabel(select));
  group.onclick = event => {
    const button = event.target.closest('button');
    if (!button || button.disabled || select.value === button.value) return;
    select.value = button.value;
    syncChoice(select);
    select.dispatchEvent(new Event('input',{bubbles:true}));
    select.dispatchEvent(new Event('change',{bubbles:true}));
  };
  group.onkeydown = event => {
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...group.querySelectorAll('button:enabled')];
    const index = buttons.indexOf(event.target);
    const step = ['ArrowLeft','ArrowUp'].includes(event.key) ? -1 : 1;
    const next = event.key==='Home' ? buttons[0] : event.key==='End' ? buttons.at(-1)
      : buttons[(index+step+buttons.length)%buttons.length];
    next?.focus();
    next?.click();
  };
  select.after(group);
  groups.set(select,group);
  return group;
}

function refresh(select) {
  const options = [...select.options];
  const previous = groups.get(select);
  if (!select.isConnected) return;
  if (select.multiple || options.length < 2 || options.length > 4) {
    previous?.remove();
    groups.delete(select);
    select.removeAttribute('data-choice-model');
    return;
  }
  const hadFocus = document.activeElement === select || previous?.contains(document.activeElement);
  const group = previous || makeGroup(select);
  select.setAttribute('data-choice-model','');
  group.replaceChildren(...options.map(option => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role','radio');
    button.value = option.value;
    button.disabled = select.disabled || option.disabled;
    if (select.id === 'themeMode') {
      button.innerHTML = icon(themeIcons[option.value]);
      button.setAttribute('aria-label',option.label);
      button.title = option.label;
    } else button.textContent = option.label;
    return button;
  }));
  syncChoice(select);
  if (hadFocus) group.querySelector('[aria-checked="true"]')?.focus({preventScroll:true});
}

export function installChoiceControls(root) {
  for (const select of root.querySelectorAll('select')) refresh(select);
  root.addEventListener('change',e=>syncChoice(e.target),true);
  root.addEventListener('reset',e=>queueMicrotask(()=>e.target.querySelectorAll('select').forEach(syncChoice)));
  new MutationObserver(changes=>{
    const changed = new Set();
    for (const record of changes) {
      const field = record.target instanceof Element && record.target.closest('select');
      if (field) {changed.add(field);continue;}
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.tagName==='SELECT') changed.add(node);
        else if (node.childElementCount) node.querySelectorAll('select').forEach(s=>changed.add(s));
      }
    }
    changed.forEach(refresh);
  }).observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','label','selected']});
}
