"""Combine sourced domestic and Part I records with the same-dam census."""
import json
from pathlib import Path
from sibling_internationals import evidence_order, local_result, merge_result, runner_id


def build(root):
    data = root/'data'
    horses = json.loads((data/'horses.json').read_text())
    source = data/'verified_siblings.json'
    verified = json.loads(source.read_text()) if source.exists() else {}
    dams = {}
    for h in horses:
        if not h.get('dam_netkeiba_id'):
            continue
        records = json.loads((data/'horses'/f"{h['id']}.json").read_text())['races']
        evidence = [item for race in records if (item := local_result(race))]
        if evidence:
            dams.setdefault(h['dam_netkeiba_id'], []).append({
                'name': h['name'], 'netkeiba_id': h['netkeiba_id'], 'localId': h['id'], 'evidence': evidence})
    # Independently checked JRA result and JBIS maternal identity.
    dams.setdefault('000a012f78', []).append({
        'name':'ルージュスティリア','netkeiba_id':'2019104982','jbis_id':'0001312182',
        'identity_source':'https://www.jbis.or.jp/horse/0001312182/broodmare/info/',
        'evidence':[{'date':'2023/07/23','race':'中京記念','grade':'G3','finish':3,
                     'source_url':'https://jra.jp/datafile/seiseki/replay/2023/064.html'}]})
    for dam, entries in verified.get('dams', {}).items():
        target = dams.setdefault(dam, [])
        known = {runner_id(r):r for r in target}
        for entry in entries:
            row = known.get(runner_id(entry))
            if row is None:
                target.append(entry)
                continue
            row['identity_source'] = entry['identity_source']
            for event in entry['evidence']:
                merge_result(row, event)
    for rows in dams.values():
        for row in rows:
            row['evidence'].sort(key=evidence_order)
        # Order the siblings themselves by their best win or placing, too.
        rows.sort(key=lambda row: evidence_order(row['evidence'][0])[:3])
    out = {'coverage':verified.get('coverage', {}), 'checked_at':verified.get('checked_at'),
           'international_checked_at':verified.get('international_checked_at'),
           'scope':'Sourced JRA flat Group/Listed and international Part I top-three results, with dated catalogue decisions. Coverage is source-bounded.',
           'definition_source':'https://www.tjcis.com/pdf/icsc24/FrontMaterial2024.pdf', 'dams':dams}
    (data/'black_type_siblings.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
    return out


if __name__=='__main__':
    build(Path(__file__).resolve().parents[1])
