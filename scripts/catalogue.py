"""The public list contains browsing, search, export and analysis fields only."""
import json
from pathlib import Path

# These fields live in the individual dossiers. Keep the IDs and statistics
# used by the list, the CSV exporter and the analytics refresh.
DETAIL_FIELDS = frozenset({
    'dam_birth_date', 'dam_career_summary', 'dam_covering_sequence', 'dam_earnings',
    'dam_known_foals', 'dam_known_graded_winners', 'dam_known_winners', 'dam_major_win',
    'dam_metadata_source', 'dam_metadata_status', 'dam_other_sire_foals_json',
    'dam_parity_basis', 'dam_siblings_json', 'dosage_chef_version', 'dosage_source_url',
    'imported_foundation_mare', 'parity_confidence', 'parity_source_name', 'parity_source_url',
    'major_win_evidence',
})


# Maintainer-supplied search words only, keyed by the registered Japanese name.
SEARCH_ALIASES = json.loads(Path(__file__).with_name('search_aliases.json').read_text(encoding='utf-8'))

# Search-only keys. Some foal names lead to a dam's archive. They are never
# identity evidence for an import. Keys refer to verified originals, not feeds.
SOURCE_TERMS = {
    (8, '2133494713139483065'): 'アイコンT',
    (675, '2123657600302711056'): 'コンセちゃん',
    (617, '1527801473144197121'): 'ドゥラ子',
    (617, '1787075539666440347'): 'サリー',
    (617, '1904822917520908440'): 'マイちゃん',
    (305, '1760137267320893491'): 'ソクちゃま',
    (689, '2106179589680906593'): 'ルージュお嬢様',
    (24, '2018490160560918869'): 'ティアちゃん',
    (170, '2133540190996324570'): 'ミッキー',
    (292, '2114851609176097180'): 'すしこ',
    (292, '2032416527463637352'): 'かりん',
    (442, '2032293445466014145'): 'らんぼ',
    (392, '1914998511495758098'): 'コマ太郎',
    (392, '2105496508586144062'): 'コマ次郎',
}


def catalogue_aliases(data, horses):
    """Rebuild from the named fields and verified, identity-bound evidence only."""
    from news_names import brief_name
    from urllib.parse import urlsplit

    roster = {h['id']: h for h in horses}
    terms = {hid: [h.get('name_en'), h.get('hkjc_name_zh'), brief_name(h) if h.get('hkjc_name_zh') else None]
             for hid, h in roster.items()}

    for hid, h in roster.items():
        terms[hid].extend(SEARCH_ALIASES.get(h.get('name'), ()))

    def add(hid, row, value):
        horse = roster.get(hid)
        if not (horse and value and row.get('verified_at') and row.get('source_url')):
            return
        if horse.get('netkeiba_id') and horse['netkeiba_id'] == row.get('netkeiba_id'):
            terms[hid].append(value)

    career = data / 'post_racing_careers.json'
    if career.is_file():
        for hid, entry in json.loads(career.read_text())['horses'].items():
            for event in entry.get('events', []):
                if event.get('status') == 'confirmed':
                    add(int(hid), dict(event, netkeiba_id=entry.get('netkeiba_id')), event.get('competition_name'))
    archive = data / 'horse_news.json'
    if archive.is_file():
        for event in json.loads(archive.read_text())['events']:
            hid = event['horse_id']
            add(hid, event, event.get('riding_name'))
            url = urlsplit(event.get('source_url', ''))
            if url.hostname in ('x.com', 'twitter.com') and '/status/' in url.path:
                key = url.path.split('/status/')[1].split('/')[0]
                add(hid, event, SOURCE_TERMS.get((hid, key)))
    return {hid: ' '.join(dict.fromkeys(filter(None, values))) for hid, values in terms.items()}


def write_catalogue(target, horses):
    aliases = catalogue_aliases(target.parent, horses)
    horses = (dict(h, search_aliases=aliases[h['id']]) for h in horses)
    rows = [json.dumps({k: v for k, v in horse.items() if k not in DETAIL_FIELDS},
                       ensure_ascii=False, separators=(',', ':')) for horse in horses]
    temporary = target.with_suffix('.json.tmp')
    temporary.write_text('[\n' + ',\n'.join(rows) + '\n]\n', encoding='utf-8')
    temporary.replace(target)
