import test from 'node:test';
import assert from 'node:assert/strict';
import { references, researchTopics, evidenceTypes } from '../src/research-references.mjs';
import { renderResearchSection } from '../src/research-rendering.mjs';

test('each topic offers primary reading links and precisely its own peer-reviewed papers', () => {
  const used = new Set();
  for (const [id, topic] of Object.entries(researchTopics)) {
    assert(topic.context.length < 150 && topic.method,id);
    assert(topic.sources.length >= 1 && topic.sources.length <= 2,id);
    const markup = renderResearchSection(id);
    for (const [label,url] of topic.sources) {
      assert.equal(new URL(url).protocol,'https:');
      assert(markup.includes(label) && markup.includes(url),label);
    }
    const papers = topic.refs.map(key => references[key]).filter(ref => ref.type === evidenceTypes.peerReviewed);
    assert.equal((markup.match(/data-reference-id=/g)||[]).length, papers.length,id);
    assert.equal(markup.includes('查看论文文献 ('+papers.length+')'),papers.length>0,id);
    assert.doesNotMatch(markup,/<details[^>]* open/);
    for (const key of topic.refs) {
      used.add(key);
      const ref = references[key];
      for (const field of ['authors','title','publisher','type','summary','limitations','verifiedAt']) assert(ref[field],key+': '+field);
    }
    for (const ref of papers) {
      assert(markup.includes(ref.title) && markup.includes(ref.summary) && markup.includes(ref.limitations));
      assert(markup.includes('https://doi.org/'+ref.doi));
    }
  }
  assert.equal(used.size,Object.keys(references).length);
  assert.throws(()=>renderResearchSection('unknown'),/Unknown research topic/);
});
test('conflicting maternal evidence and distinct outcomes stay explicit',()=>{
 assert.deepEqual(researchTopics.maternalAge.refs,['inoue2022','sharman2022']);
 assert.match(references.inoue2022.summary,/减弱/);assert.match(references.sharman2022.summary,/下降/);
 assert.match(references.jairs2017.limitations,/非同行评审/);
 assert.match(references.jairs2017.summary,/日后/);
 assert.match(references.onoda2014.limitations,/不是胜率/);
 assert.match(researchTopics.awd.method,/不能.*基因型/);
 assert.match(researchTopics.nicking.method,/不计算 TrueNicks/);
});
