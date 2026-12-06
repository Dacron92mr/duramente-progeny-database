import { icon } from './icons.mjs';
import { escapeHtml } from './format.mjs';
import { xPost } from './news-source.mjs';

const issueEndpoint = 'https://github.com/Dacron92mr/duramente-progeny-database/issues/new';

export function submissionButton(horse = '') {
  return `<button type="button" class="news-submit" aria-haspopup="dialog" data-submit-news="${escapeHtml(horse)}">${icon('plus')}收录 X 原帖</button>`;
}

export function bindNewsSubmission() {
  let dialog;
  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-submit-news]');
    if (!trigger) return;
    dialog ||= createDialog();
    const form = dialog.querySelector('form');
    form.reset();
    form.elements.url.setCustomValidity('');
    form.elements.horse.value = trigger.dataset.submitNews;
    trigger.focus({preventScroll:true});
    dialog.showModal();
  });
}

function createDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'news-submit-dialog';
  dialog.setAttribute('aria-labelledby', 'contributeTitle');
  dialog.setAttribute('aria-describedby', 'contributeHelp');
  dialog.innerHTML = `<form method="get" action="${issueEndpoint}" target="_blank" rel="noopener noreferrer">
    <input type="hidden" name="template" value="x-news.yml">
    <header><h2 id="contributeTitle">收录 X 原帖</h2><button type="button" class="news-dismiss" aria-label="关闭收录窗口">${icon('close')}</button></header>
    <p id="contributeHelp">贴上牧场、马主或其他关系人的消息。在 GitHub 确认提交后，编辑会核对出处与马匹。</p>
    <label for="contributeUrl">原帖链接</label><input id="contributeUrl" name="url" type="url" placeholder="https://x.com/…/status/…" required autofocus autocomplete="off" spellcheck="false">
    <label for="contributeHorse">马名或编号 <small>选填</small></label><input id="contributeHorse" name="horse" maxlength="100" autocomplete="off">
    <label for="contributeNote">备注 <small>选填</small></label><textarea id="contributeNote" name="note" maxlength="400" rows="2" placeholder="原帖里有什么值得留意？"></textarea>
    <footer><button type="submit">前往 GitHub 提交 ${icon('external')}</button></footer>
  </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  form.elements.url.addEventListener('input', () => form.elements.url.setCustomValidity(''));
  form.addEventListener('submit', event => {
    const post = xPost(form.elements.url.value.trim());
    if (post) { form.elements.url.value = post.href; return; }
    event.preventDefault();
    form.elements.url.setCustomValidity('请粘贴一条 X 或 Twitter 帖子的完整链接。');
    form.elements.url.reportValidity();
  });
  dialog.querySelector('.news-dismiss').onclick = () => dialog.close();
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') event.preventDefault();
  });
  return dialog;
}
