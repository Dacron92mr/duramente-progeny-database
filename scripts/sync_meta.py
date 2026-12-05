"""Keep the last accepted catalogue sync and the most recent attempt distinct."""
import argparse
import json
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
    meta = {
        **previous, 'last_attempt_at': finished, 'run_url': run_url, 'sources': sources,
        'last_attempt_status': 'skipped' if report.get('skipped') else 'success' if accepted else 'failed',
    }
    if accepted and not report.get('skipped'):
        meta.update(last_success_at=finished, checked_horses=report['checked_horses'],
                    updated_horses=len(set(report['changed_horses'])), last_success_url=run_url)
    return meta


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=Path('data/sync_meta.json'))
    parser.add_argument('--run-url', required=True)
    args = parser.parse_args()
    old = json.loads(args.output.read_text()) if args.output.exists() else {}
    meta = summarize(json.loads(args.report.read_text()), old, args.run_url)
    args.output.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + '\n')
