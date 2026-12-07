import { icon } from './icons.mjs';
import { escapeHtml as html } from './format.mjs';
import { evidenceTypes, references, researchTopics } from './research-references.mjs';

function outbound(label, url, className) {
  return `<a class="${className}" data-link-purpose="research" href="${html(url)}" target="_blank" rel="noopener noreferrer">${html(label)} ${icon('external')}<span class="sr-only">（新窗口）</span></a>`;
}

function paper(reference) {
  const doi = reference.doi
    ? outbound('DOI ' + reference.doi, 'https://doi.org/' + reference.doi, 'reference-doi')
    : '';
  return `<li data-reference-id="${html(reference.id)}">
    <span class="reference-byline">${html(reference.authors)} · ${reference.year} · ${html(reference.publisher)}</span>
    ${outbound(reference.title, reference.url, 'research-citation')}
    <p>${html(reference.summary)}</p><p class="reference-limit">${html(reference.limitations)}</p>${doi}
  </li>`;
}

export function renderResearchSection(topicId, {title, context} = {}) {
  const topic = researchTopics[topicId];
  if (!topic) throw new Error(`Unknown research topic: ${topicId}`);
  const papers = topic.refs.map(id => references[id]).filter(ref => ref.type === evidenceTypes.peerReviewed);
  const links = topic.sources.map(([label,url]) => outbound(label,url,'topic-source')).join('');
  return `${title ? `<h2 class="topic-heading">${html(title)}</h2>` : ''}
    <div class="research-context" data-research-topic="${html(topic.id)}">
      <p>${html(context || topic.context)}</p>
      <span class="research-links"><span>出处</span>${links}</span>
      ${papers.length ? `<details class="research-disclosure">
        <summary>查看论文文献 (${papers.length}) ${icon('chevron-down')}</summary>
        <ol class="reference-list">${papers.map(paper).join('')}</ol>
      </details>` : ''}
    </div>`;
}
