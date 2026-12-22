"""Keep the last accepted catalogue sync and the most recent attempt distinct."""
import argparse
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path


ACCESS_PAUSE = '本轮遇 netkeiba 访问限制已暂停，保留上次核对数据。'
PLANNED_MODES = {'incremental', 'monthly'}


def pure_access_block(report):
    errors = report.get('errors') or []
    return (
        report.get('access_blocked') is True
        and report.get('batch_acceptable') is False
        and report.get('applied') is False
        and not report.get('skipped')
        and bool(report.get('access_block_reason'))
        and bool(errors)
        and all(error.get('source') == 'netkeiba' and error.get('kind') == 'access_blocked'
                for error in errors)
        and all(source.get('status') == 'ok' for source in report.get('discovery_sources', []))
    )


def scheduled_plan(report, event):
    return event == 'schedule' and report.get('plan', {}).get('mode') in PLANNED_MODES


def scheduled_access_warning(report, meta, run_url, event, now):
    """Only the just-recorded scheduled attempt may downgrade its own failure."""
    count = meta.get('consecutive_blocked')
    if not (scheduled_plan(report, event) and pure_access_block(report)
            and meta.get('run_url') == run_url and meta.get('last_attempt_event') == event
            and meta.get('last_attempt_at') == report['finished_at']
            and meta.get('last_attempt_status') == 'access_blocked'
            and type(count) is int and 1 <= count < 3):
        return False
    try:
        success = datetime.fromisoformat(meta['last_success_at'].replace('Z', '+00:00'))
        finished = datetime.fromisoformat(report['finished_at'].replace('Z', '+00:00'))
        return success <= finished <= now <= success + timedelta(hours=48)
    except (AttributeError, KeyError, TypeError, ValueError):
        return False


def order_timestamp(value):
    # Legacy snapshots and fixtures can have a date without a time zone.
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=timezone.utc)


def failure_detail(errors):
    # Keep raw exceptions, filesystem paths and request URLs in the private report.
    error = next(iter(errors), {})
    reason = error.get('reason', '')
    if reason.startswith('JRA results '):
        if 'pdfminer' in reason:
            return '无法加载 JRA 成绩表的 PDF 阅读组件。'
        return '未能解析 JRA 成绩表，已保留原赛绩。'
    if reason.startswith('NAR results '):
        return '未能解析地方赛成绩表，已保留原赛绩。'
    if reason.startswith('netkeiba sire '):
        return '未能核实中央赛备用出赛名单，已保留原赛绩。'
    return {
        'JRA freshness check': 'JRA 重赏胜绩复核未通过，已保留原赛绩。',
        'netkeiba': '逐马赛绩核对未通过，已保留原赛绩。',
        'dataset validation': '赛绩与汇总统计校验未通过，已保留原赛绩。',
        'publication': '未能发布本轮赛绩。',
    }.get(error.get('source'), '赛绩同步未完成，已保留上次核对数据。')


def summarize(report, previous, run_url, event=None):
    finished = report['finished_at']
    if previous.get('last_attempt_at') and order_timestamp(previous['last_attempt_at']) >= order_timestamp(finished):
        return previous
    accepted = report['batch_acceptable']
    blocked = pure_access_block(report)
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
        if name == 'netkeiba' and blocked:
            status, detail = 'access_blocked', report['access_block_reason']
        sources.append({'name': name, 'status': status, 'detail': detail})
    if 'official_wins_checked' in report:
        jra = ('ok', f"核对了 {len(report['official_wins_checked'])} 条官方胜鞍")
    elif any(e.get('source') == 'JRA freshness check' for e in errors):
        jra = ('failed', '官方赛果复核未完成')
    else:
        jra = ('skipped', '本轮未核对官方赛果')
    sources.append({'name': 'JRA', 'status': jra[0], 'detail': jra[1]})
    for name in ('JRA results', 'NAR results', 'netkeiba sire', 'netkeiba race'):
        items = [r for r in report.get('discovery_sources', []) if r['name'] == name]
        if not items: continue
        statuses = {r['status'] for r in items}
        status = 'ok' if statuses == {'ok'} else 'failed' if statuses == {'failed'} else 'partial'
        matches = sum(r.get('matches', sum(d.get('matches', 0) for d in r.get('documents', []))) for r in items)
        detail = f'官方成绩目录匹配 {matches} 条出赛记录' if status == 'ok' else '官方目录未完全取得，保留轮转复核'
        if name == 'JRA results' and 'fallback' in statuses and statuses <= {'ok', 'fallback'}:
            status = 'fallback'
            count = sum(d.get('status') == 'unreadable' for r in items for d in r.get('documents', []))
            detail = f'{count} 份成绩表文字无法识别，已按 JRA 赛程匹配备用出赛名单。'
        if name == 'netkeiba race':
            detail = f'赛场完赛页匹配 {matches} 条，逐马复核后收录。' if status == 'ok' else '部分周末完赛页尚未取得，保留后续复核。'
        if name == 'netkeiba sire':
            detail = f'产驹出赛表匹配 {matches} 条，逐马复核后才收录。' if status == 'ok' else '备用名单覆盖不全，将在下轮补查。'
            if 'fallback' in statuses and statuses <= {'ok', 'fallback'}:
                status, detail = 'fallback', '产驹出赛表尚未更新，已按赛程逐场核对。'
        sources.append({'name': name, 'status': status, 'detail': detail})
    meta = {
        **previous, 'last_attempt_at': finished, 'run_url': run_url, 'sources': sources,
        'consecutive_blocked': previous.get('consecutive_blocked', 0),
        'last_attempt_status': 'skipped' if report.get('skipped') else 'success' if accepted else 'failed',
    }
    meta.pop('last_attempt_detail', None)
    meta.pop('race_review', None)
    if not accepted and not report.get('skipped'):
        meta['last_attempt_detail'] = failure_detail(errors)
    if event:
        meta['last_attempt_event'] = event
    else:
        meta.pop('last_attempt_event', None)
    if blocked:
        meta.update(last_attempt_status='access_blocked', last_attempt_detail=ACCESS_PAUSE)
        # Local reports have no public URL. Their completion timestamp identifies a replay.
        already_counted = bool(run_url) and previous.get('run_url') == run_url and previous.get('last_attempt_status') == 'access_blocked'
        if not already_counted:
            meta['consecutive_blocked'] += 1
    if 'plan' in report:
        plan = report['plan']
        directories = report.get('discovery_sources', [])
        if accepted and plan['mode'] == 'incremental' and report.get('discovery_start') and directories:
            if all(row.get('status') in ('ok', 'fallback') for row in directories):
                meta['last_complete_race_discovery'] = plan['as_of']
                if any(row.get('status') == 'fallback' for row in directories):
                    meta['last_attempt_detail'] = 'JRA 成绩表有乱码，本轮用 netkeiba 赛果补查中央赛。'
            elif not report.get('skipped'):
                meta.update(last_attempt_status='partial', last_attempt_detail='部分出赛名单未能完整核对，下轮将从上次完整记录补查。')
        deferred = len(report.get('deferred_official_results', [])) + len(report.get('deferred_transport', []))
        if accepted and deferred:
            meta['last_attempt_detail'] = f'{deferred} 匹因连接中断或赛果更新滞后，保留上次记录，等候补查。'
            meta['last_attempt_status'] = 'partial'
        meta['race_review'] = {'mode':plan['mode'], 'hot':plan['hot'], 'cold':plan['cold'],
                               'selected':len(plan['selected']), 'deferred': deferred}
        meta['race_review']['unlinked'] = len(plan.get('unlinked_ids', []))
        reviews = dict(previous.get('race_reviews') or {})
        reviews[plan['mode']] = {**meta['race_review'], 'at':finished, 'status':meta['last_attempt_status'],
                                 'checked':report.get('checked_horses',0),
                                 'updated':len(set(report.get('changed_horses',[]))) if accepted else 0}
        meta['race_reviews'] = reviews
    if accepted and not report.get('skipped'):
        meta.update(last_success_at=finished, consecutive_blocked=0, checked_horses=report['checked_horses'],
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
    parser.add_argument('--event', help='GitHub trigger event, e.g. schedule or workflow_dispatch')
    parser.add_argument('--scheduled-access-warning', action='store_true',
                        help='Check the saved metadata and report without changing either file')
    args = parser.parse_args()
    old = json.loads(args.output.read_text()) if args.output.exists() else {}
    report = json.loads(args.report.read_text())
    if args.scheduled_access_warning:
        if scheduled_access_warning(report, old, args.run_url, args.event, datetime.now(timezone.utc)):
            print(f"{ACCESS_PAUSE} 连续受限 {old['consecutive_blocked']} 次。")
            raise SystemExit(0)
        raise SystemExit(1)
    meta = summarize(report, old, args.run_url, args.event)
    if meta is not old and report.get('plan'):
        meta['race_scope'] = current_race_scope(args.output.resolve().parent.parent, date.fromisoformat(report['plan']['as_of']))
    args.output.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + '\n')
