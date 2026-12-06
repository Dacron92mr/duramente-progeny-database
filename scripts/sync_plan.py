"""Plan bounded race refreshes from evidence and the last successful review."""
from collections import defaultdict
from datetime import date, timedelta
import json
import re

HOT_LIMIT = 48
COLD_LIMIT = 24
CONFIRMED_EXITS = {'death', 'retirement', 'retirement_decision', 'retirement_announcement',
                   'covering', 'foaling', 'stud_arrival', 'first_stud_season',
                   'stallion_covering_season', 'riding_roster_observation', 'equestrian_result',
                   'leading_debut', 'therapy_horse_update', 'riding_club_arrival', 'broodmare_arrival_report'}


def cold_evidence(root, horses):
    identities = {h['id']: h for h in horses}
    evidence = {}
    broodmare_announcements = set()
    def add(hid, row, kind):
        stamp = row.get('event_date') or row.get('date') or ''
        url = row.get('source_url') or ''
        if re.fullmatch(r'\d{4}-\d{2}(?:-\d{2})?', stamp) and url.startswith('https://'):
            if stamp >= evidence.get(hid, {}).get('date', ''):
                evidence[hid] = {'kind': kind, 'date': stamp, 'source_url': url}
    data = root / 'data'
    for row in json.loads((data/'horse_news.json').read_text())['events']:
        hid, kind = row['horse_id'], row.get('event_kind')
        h = identities.get(hid)
        if not h or not h.get('netkeiba_id') or row.get('netkeiba_id') != h['netkeiba_id']:
            continue
        if row.get('scheduled_for') or row.get('date_kind') in ('scheduled','scheduled_for'): continue
        if kind in CONFIRMED_EXITS: add(hid, row, kind)
        if kind in {'broodmare_placement_announced', 'retirement_broodmare_plan'}:
            broodmare_announcements.add(hid)
    for key, entry in json.loads((data/'post_racing_careers.json').read_text())['horses'].items():
        hid = int(key)
        if not identities.get(hid, {}).get('netkeiba_id') or entry['netkeiba_id'] != identities[hid]['netkeiba_id']:
            continue
        for row in entry['events']:
            if row['status'] == 'confirmed' and row['role'] in {'riding', 'leading', 'equestrian', 'stallion_transition'}:
                add(hid, row, row['role'])
    for hid, h in identities.items():
        if not h.get('netkeiba_id') or (not h.get('has_breeding') and hid not in evidence):
            continue
        detail = json.loads((data/'horses'/f'{hid}.json').read_text())
        if detail.get('horse', {}).get('netkeiba_id') != h['netkeiba_id']: continue
        for book in detail.get('stud', []):
            if book.get('role') != 'broodmare': continue
            registration = book.get('registration') or {}
            if registration.get('status') == 'registered' and registration.get('role') == 'broodmare':
                add(hid, {**registration, 'date':registration['observed_at']}, 'registered_broodmare')
            for covering in book.get('coverings', []):
                stamp = re.fullmatch(r'(\d{4})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})', str(covering.get('cover_date','')).strip())
                if stamp and covering.get('stallion_name') and covering.get('source_url'):
                    add(hid, {**covering, 'date':date(*map(int,stamp.groups())).isoformat()}, 'documented_covering')
            # A plan on its own is insufficient. The farm's subsequent firsthand
            # report of the mare's expected foal corroborates the retirement notice.
            if hid in broodmare_announcements:
                for note in book.get('news', []):
                    if note.get('event_kind') == 'broodmare_expectation':
                        add(hid, {**note, 'source_url':note.get('url')}, 'confirmed_broodmare_transition')
        if hid not in evidence: continue
        if any((r.get('race_date') or '').replace('/', '-') > evidence[hid]['date']
               and (r.get('finish') is not None or r.get('finish_note') in ('中', '中止', '失', '失格'))
               for r in detail.get('races', [])):
            del evidence[hid]
    return evidence


def load_ledger(path):
    if not path.exists():
        return {}
    data = json.loads(path.read_text())
    if data.get('version') != 1 or not isinstance(data.get('horses'), dict):
        raise ValueError('Invalid race review ledger; existing progress retained')
    for key, row in data['horses'].items():
        if not key.isdecimal() or not isinstance(row, dict):
            raise ValueError('Invalid horse in race review ledger')
        for field in ('checked', 'attempted', 'result_date', 'cold_checked', 'failed_at'):
            if field in row:
                date.fromisoformat(row[field])
    return data['horses']


def select(horses, evidence, ledger, signals, today, mode, limit):
    """Reserve rotation capacity even on busy race days. Failures get a later retry."""
    by_id = {h['id']: h for h in horses if str(h.get('netkeiba_id') or '').isdecimal()}
    fresh = defaultdict(list)
    for signal in signals:
        if signal['horse_id'] in by_id:
            fresh[signal['horse_id']].append(signal)
    cold = set()
    for hid, note in evidence.items():
        if hid not in by_id:
            continue
        last_result = max((s['date'] for s in fresh[hid]), default='')
        if max(last_result, ledger.get(str(hid), {}).get('result_date', '')) <= note['date']:
            cold.add(hid)
    def row(hid):
        return ledger.get(str(hid), {})
    def priority(hid):
        # A repeatedly unavailable profile must not occupy every run ahead of untried peers.
        return (max(row(hid).get('attempted', ''), row(hid).get('checked', '')), row(hid).get('checked', ''), hid)
    def due(hid, days):
        return row(hid).get('checked', '') < (today - timedelta(days=days-1)).isoformat()
    limit = limit or (COLD_LIMIT if mode == 'monthly' else HOT_LIMIT)
    reasons = {}
    if mode == 'monthly':
        pool = [i for i in cold if row(i).get('cold_checked', '')[:7] != today.isoformat()[:7]]
        healthy = [i for i in pool if not row(i).get('failed_at')]
        # Keep an unresolved profile out of the next clean batch. If only failures
        # remain, isolate one per run so one damaged record cannot block the others.
        chosen = sorted(healthy, key=priority)[:limit] if healthy else sorted(pool, key=priority)[:1]
        reasons = {i: 'monthly' for i in chosen}
    else:
        hot = set(by_id) - cold
        # A recent final start still needs recording when retirement was announced afterwards.
        targets = {i for i in by_id if fresh[i]}
        rotation = sorted((i for i in hot if i not in targets and due(i, 7)), key=priority)
        # On a one-slot manual run keep the result priority. Normal jobs reserve at least 25%.
        reserved = min(len(rotation), limit // 4)
        picked = sorted(targets, key=priority)[:limit-reserved]
        chosen = picked + rotation[:limit-len(picked)]
        reasons = {i: ('result' if i in targets else 'rotation') for i in chosen}
    return [by_id[i] for i in chosen], {'mode': mode, 'as_of':today.isoformat(), 'hot':len(by_id)-len(cold),
        'cold':len(cold), 'unlinked_ids':sorted(h['id'] for h in horses if h['id'] not in by_id),
        'remaining_monthly': len(pool) if mode == 'monthly' else None,
        'selected':[{'horse_id':i,'reason':reasons[i], 'signals':fresh[i]} for i in chosen]}


def write_ledger(path, ledger):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp');temp.write_text(json.dumps({'version':1, 'horses':ledger}, ensure_ascii=False, indent=2)+'\n');temp.replace(path)


def signal_key(signal):
    return (signal['source'], signal['date'], '' if signal['source'] == 'JRA' else signal.get('course', ''), signal.get('race_no', ''))


def pending_results(ledger, discovered):
    queues = {}
    for key, row in ledger.items():
        old = row.get('pending', [])
        if isinstance(old, dict): old = [old]
        if old: queues[key] = {signal_key(s):s for s in old}
    for signal in discovered:
        key = str(signal['horse_id'])
        row = ledger.setdefault(key, {})
        # Official corrections to an existing result enter the queue again.
        if not any(signal_key(done) == signal_key(signal) and done.get('finish') == signal.get('finish')
                   for done in row.get('observed', [])):
            queues.setdefault(key, {})[signal_key(signal)] = signal
    for key, group in queues.items():
        ledger[key]['pending'] = list(group.values())
    return [s for group in queues.values() for s in group.values()]


def record_check(ledger, hid, today, latest_race, mode, *, failed=False):
    row = ledger.setdefault(str(hid), {})
    day = today.isoformat()
    row['attempted'] = day
    if failed: row['failed_at'] = day
    else: row.pop('failed_at',None)
    if latest_race is None: return
    row['checked'] = day
    if latest_race: row['result_date'] = latest_race
    if mode == 'monthly': row['cold_checked'] = day
    previous = {signal_key(s):s for s in row.get('observed', [])}
    for signal in row.pop('pending', []): previous[signal_key(signal)] = signal
    if previous: row['observed'] = sorted(previous.values(), key=lambda s:s['date'])[-12:]


def targeted_plan(horses, evidence, ledger, pending, today, horse):
    _, plan = select(horses, evidence, ledger, pending, today, 'incremental', 1)
    plan.update(mode='targeted', selected=[{'horse_id':horse['id'], 'reason':'requested',
        'signals':[s for s in pending if s['horse_id'] == horse['id']]}])
    return plan
