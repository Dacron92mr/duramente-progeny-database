import {escapeHtml as h} from './format.mjs';
import {icon} from './icons.mjs';

let catalog;
const previous = new Map();

export async function mountHorsePhoto(horse, container, fetchData) {
  const id = String(horse.netkeiba_id || '');
  if (!container || !/^\d{10}$/.test(id)) return;
  const album = `https://db.netkeiba.com/photo/list.html?id=${id}`;
  const albumLink = `<a data-link-purpose="source" href="${album}" target="_blank" rel="noreferrer" aria-label="在 netkeiba 查看全部照片">相册 ${icon('external')}</a>`;
  function albumOnly() {
    if (!container.isConnected) return;
    container.hidden = false;
    container.classList.add('photo-link-only');
    container.innerHTML = `<a class="photo-empty" data-link-purpose="source" href="${album}" target="_blank" rel="noreferrer">${icon('photo')} 查看相册 ${icon('external')}</a>`;
  }
  let data;
  try {
    catalog ||= fetchData('horse_photos.json').catch(error => { catalog = undefined; throw error; });
    data = await catalog;
  } catch { albumOnly(); return; }
  if (!container.isConnected) return;
  let portrait = data.portraits?.[id];
  let images = (data.horses[id] || []).filter(value => /^\d+$/.test(value));
  if (!images.length && !portrait) return;
  container.innerHTML = `<a class="horse-photo-link" target="_blank" rel="noreferrer"><img alt="${h(horse.name)}的照片" referrerpolicy="no-referrer" decoding="async"></a>
    <figcaption><span class="photo-credit"></span>${albumLink}<button type="button">${icon('refresh')} 换一张</button></figcaption>`;
  const image = container.querySelector('img');
  const link = container.querySelector('.horse-photo-link');
  const credit = container.querySelector('.photo-credit');
  const button = container.querySelector('button');
  let timeout;
  let showingPortrait = false;
  function showPortrait() {
    clearTimeout(timeout);
    timeout = null;
    if (!portrait) { albumOnly(); return; }
    const photo = portrait;
    image.onerror = () => { portrait = null; showAlbum(); };
    // A licensed local portrait has known geometry. Reserve the photo and its credit together
    // so restoring a reading position is independent of when the cached bitmap decodes.
    container.hidden = false;
    showingPortrait = true;
    link.href = photo.source_url;
    image.alt = [horse.name, photo.caption].filter(Boolean).join(' · ');
    credit.title = photo.caption || '';
    credit.innerHTML = `<a data-link-purpose="source" href="${h(photo.source_url)}" target="_blank" rel="noreferrer">${h(photo.photographer)}</a> · <a data-link-purpose="source" href="${h(photo.license_url)}" target="_blank" rel="noreferrer">${h(photo.license)}</a>`;
    button.hidden = !images.length;
    image.onload = null;
    image.src = photo.path;
  }
  function showAlbum() {
    if (!container.isConnected) { clearTimeout(timeout); return; }
    if (!images.length) { showPortrait(); return; }
    const others = images.filter(value => value !== previous.get(id));
    const choices = others.length ? others : images;
    const selected = choices[Math.floor(Math.random() * choices.length)];
    previous.set(id, selected);
    timeout ||= setTimeout(() => { images = []; showPortrait(); },12000);
    image.onerror = () => { images = images.filter(value => value !== selected); showAlbum(); };
    image.onload = () => {
      clearTimeout(timeout);
      timeout = null;
      showingPortrait = false;
      image.alt = horse.name + '的照片';
      link.href = album;
      credit.title = '';
      credit.textContent = '';
      container.hidden = false;
      button.hidden = images.length < 2 && !portrait;
    };
    image.src = `https://db.netkeiba.com/show_photo.php?horse_id=${id}&no=${selected}&tn=no&tmp=no`;
  }
  button.addEventListener('click', () => {
    if (images.length === 1 && portrait && !showingPortrait) showPortrait();
    else showAlbum();
  });
  if (portrait) showPortrait();
  else showAlbum();
}
