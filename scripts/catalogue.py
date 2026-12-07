"""The public list contains browsing, search, export and analysis fields only."""
import json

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


def write_catalogue(target, horses):
    rows = [json.dumps({k: v for k, v in horse.items() if k not in DETAIL_FIELDS},
                       ensure_ascii=False, separators=(',', ':')) for horse in horses]
    temporary = target.with_suffix('.json.tmp')
    temporary.write_text('[\n' + ',\n'.join(rows) + '\n]\n', encoding='utf-8')
    temporary.replace(target)
