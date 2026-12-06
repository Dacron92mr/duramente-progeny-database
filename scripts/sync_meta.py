"""Keep the last accepted catalogue sync and the most recent attempt distinct."""
import argparse
import json
from datetime import date
from pathlib import Path


def summarize(report, previous, run_url):
    finished = report['finished_at']
    if previous.get('last_attempt_at', '') > finished:
        return previous
    accepted = report['batch_acceptable']
    checks = report.get('horse_checks', [])
    errors = report.get('errors', [])
    batch = report.get('jbis_batch', {})
    net_ids = {str(check['horse_id']) for check in checks}
    net_ok = report.get('netkeiba_ok', 0)
    sources = []
    for name, attempted, ok in [
        ('netkeiba', len(net_ids), net_ok),
        ('JBIS', batch.get('attempted', 0), batch.get('succeeded', 0)),
    ]:
        status = 'skipped' if not attempted else 'ok' if ok == attempted else 'partial' if ok else 'failed'
        detail = f'{attempted} 匹中核对成功 {ok} 匹' if attempted else '本轮未查询'
        sources.append({'name': name, 'status': status, 'detail': detail})
    if 'official_wins_checked' in report:
        jra = ('ok', f"核对了 {len(report['official_wins_checked'])} 条官方胜鞍")
    elif any(e.get('source') == 'JRA freshness check' for e in errors):
        jra = ('failed', '官方赛果复核未完成')
    else:
        jra = ('skipped', '本轮未核对官方赛果')
    sources.append({'name': 'JRA', 'status': jra[0], 'detail': jra[1]})
    for name in ('JRA results', 'NAR results'):
        items = [r for r in report.get('discovery_sources', []) if r['name'] == name]
        if not items: continue
        statuses = {r['status'] for r in items}
        status = 'ok' if statuses == {'ok'} else 'failed' if statuses == {'failed'} else 'partial'
        matches = sum(r.get('matches', sum(d.get('matches', 0) for d in r.get('documents', []))) for r in items)
        detail = f'官方成绩目录匹配 {matches} 条出赛记录' if status == 'ok' else '官方目录未完全取得，保留轮转复核'
        sources.append({'name': name, 'status': status, 'detail': detail})
    meta = {
        **previous, 'last_attempt_at': finished, 'run_url': run_url, 'sources': sources,
        'last_attempt_status': 'skipped' if report.get('skipped') else 'success' if accepted else 'failed',
    }
    if 'plan' in report:
        plan = report['plan']
        if accepted and report.get('deferred_official_results'):
            meta['last_attempt_status'] = 'partial'
        meta['race_review'] = {'mode':plan['mode'], 'hot':plan['hot'], 'cold':plan['cold'],
                               'selected':len(plan['selected']), 'deferred': len(report.get('deferred_official_results', []))}
        meta['race_review']['unlinked'] = len(plan.get('unlinked_ids', []))
        reviews = dict(previous.get('race_reviews') or {})
        reviews[plan['mode']] = {**meta['race_review'], 'at':finished, 'status':meta['last_attempt_status'],
                                 'checked':report.get('checked_horses',0),
                                 'updated':len(set(report.get('changed_horses',[]))) if accepted else 0}
        meta['race_reviews'] = reviews
    if accepted and not report.get('skipped'):
        meta.update(last_success_at=finished, checked_horses=report['checked_horses'],
                    updated_horses=len(set(report['changed_horses'])), last_success_url=run_url)
    return meta


def current_race_scope(root, day):
    from sync_plan import cold_evidence, load_ledger, pending_results, select
    horses = json.loads((root/'data/horses.json').read_text())
    ledger = load_ledger(root/'.github/sync/race_refresh.json')
    _, plan = select(horses, cold_evidence(root,horses), ledger, pending_results(ledger,[]), day, 'monthly', 1)
    return {'as_of':day.isoformat(), 'hot':plan['hot'], 'cold':plan['cold'], 'unlinked':len(plan['unlinked_ids']),
            'monthly_completed':plan['cold']-plan['remaining_monthly'], 'monthly_remaining':plan['remaining_monthly']}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=Path('data/sync_meta.json'))
    parser.add_argument('--run-url', required=True)
    args = parser.parse_args()
    old = json.loads(args.output.read_text()) if args.output.exists() else {}
    report = json.loads(args.report.read_text())
    meta = summarize(report, old, args.run_url)
    if report.get('plan') and meta.get('last_attempt_at') == report['finished_at']:
        meta['race_scope'] = current_race_scope(args.output.resolve().parent.parent, date.fromisoformat(report['plan']['as_of']))
    args.output.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + '\n')
