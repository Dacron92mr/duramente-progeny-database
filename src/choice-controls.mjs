// Keep a single form value for URL restoration, native submission and existing
// chart listeners. Short choices display as radios; long lists retain typeahead.

const groups = new WeakMap();

export function syncChoice(select) {
  const group = groups.get(select);
  if (!group) return;
  group.value = select.value;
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
    button.textContent = option.label;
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
