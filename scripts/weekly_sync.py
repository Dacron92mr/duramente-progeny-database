"""Weekly, rate-limited data refresh; stage, validate, then apply. Standard library only."""
from __future__ import annotations
import argparse
import copy
import json
import hashlib
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
import re
import shutil
import tempfile
import time
from datetime import datetime, timezone, timedelta
from race_signals import discover, discovery_window
from sync_plan import cold_evidence, load_ledger, pending_results, record_check, select, targeted_plan, write_ledger
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from urllib.robotparser import RobotFileParser
from urllib.parse import urlsplit
from sync_sources import CareerCountMismatch, SourceAccessChallenge, check_access_challenge, parse_profile, parse_races, parse_dynamic_races, reconcile_race_sources, parse_jra_winners, verify_known_winners
from rebuild_synced_analytics import rebuild, read, write
from build_major_win_grades import build as build_win_catalogue, win_evidence
from jbis_queue import (
    commit_state_after_publication,
    cycle_for_day,
    jbis_batch_acceptable,
    jbis_status,
    load_state_safely,
    next_jbis_candidates,
    prepare_jbis_state,
    record_jbis_results,
    write_github_summary,
)
from build_summary import summary_mismatches

ROOT=Path(__file__).resolve().parents[1]
AGENT='DuramenteDatabaseSync/1.0 (+https://github.com/Dacron92mr/duramente-progeny-database)'
ACCESS_BLOCKED_EXIT = 75  # Temporary failure; the caller also verifies the persisted report.

class SourceUnavailable(RuntimeError): pass
class TransientSourceUnavailable(SourceUnavailable): pass
class NetkeibaAccessBlocked(SourceUnavailable):
    """The database host explicitly refused access, independently of horse identity."""

class PendingOfficialResult(ValueError):
    """Official starter/result is available before its matching horse history."""

def is_domestic_race(race):
    """netkeiba uses 12-digit IDs for Japanese JRA/NAR races."""
    return bool(re.fullmatch(r'\d{12}', str(race.get('race_id') or '')))

def prize_coverage(root):
    total=with_prize=0
    for path in (root/'data/horses').glob('*.json'):
        for race in read(path).get('races',[]):
            if race.get('source')!='netkeiba' or not is_domestic_race(race): continue
            total+=1
            if race.get('prize') is not None: with_prize+=1
    return {'domestic_races':total,'domestic_prize_rows':with_prize}

def jbis_cycle(day):
    return day.strftime('%Y-%m')

class Client:
    def __init__(self, min_interval=4, opener=None):
        self.rules = {}
        self.next_request = {}
        self.blocked = set()
        self.min_interval = max(1, min_interval)
        self.opener = opener
    def stop_http_access(self, host, error):
        if error.code in (401, 403, 429):
            self.blocked.add(host)
            if host == 'db.netkeiba.com' and urlsplit(error.geturl()).hostname == host:
                raise NetkeibaAccessBlocked(f'{host}: HTTP {error.code} at {urlsplit(error.geturl()).path}') from error

    def get_bytes(self,url):
        return self.get(url, binary=True)

    def get(self,url,binary=False):
        host=urlsplit(url).netloc
        if host in self.blocked: raise SourceUnavailable('source stopped after access restriction')
        first_request = host not in self.rules
        if first_request:
            rules=RobotFileParser();rules.set_url(f'https://{host}/robots.txt')
            try:
                response=(self.opener or urlopen)(Request(rules.url,headers={'User-Agent':AGENT}),timeout=30)
                if host == 'db.netkeiba.com' and urlsplit(response.url).hostname != host:
                    self.blocked.add(host)
                    raise SourceUnavailable('robots redirected to an unexpected host; skipped source')
                robots = response.read().decode('utf-8')
                if host == 'db.netkeiba.com' and not re.search(r'^\s*User-agent:', robots, re.M | re.I):
                    try:
                        check_access_challenge(robots)
                    except SourceAccessChallenge as exc:
                        self.blocked.add(host)
                        raise NetkeibaAccessBlocked(f'{host}/robots.txt: {exc}') from exc
                    if robots.lstrip().startswith('<'):
                        self.blocked.add(host)
                        raise SourceUnavailable('unexpected HTML in robots.txt; skipped source')
                rules.parse(robots.splitlines())
            except HTTPError as exc:
                self.stop_http_access(host, exc)
                if exc.code==404: rules.parse(['User-agent: *','Disallow:'])
                else:
                    self.blocked.add(host)
                    raise SourceUnavailable(f'robots unavailable (HTTP {exc.code}); skipped source') from exc
            except (OSError, HTTPException, UnicodeError) as exc:
                self.blocked.add(host)
                raise SourceUnavailable(f'robots unavailable ({exc}); skipped source') from exc
            self.rules[host]=rules
        rules=self.rules[host]
        if not rules.can_fetch(AGENT,url):
            self.blocked.add(host);raise SourceUnavailable('robots disallow this endpoint')
        rate = rules.request_rate(AGENT)
        spacing = rate.seconds / rate.requests if rate and rate.requests > 0 else 0
        delay=max(spacing, rules.crawl_delay(AGENT) or 0,600 if host=='www.jbis.or.jp' else self.min_interval)
        if first_request:
            self.next_request[host] = time.monotonic() + delay
        wait=self.next_request.get(host,0)-time.monotonic()
        if wait>0: time.sleep(wait)
        self.next_request[host]=time.monotonic()+delay
        try:
            response=(self.opener or urlopen)(Request(url,headers={'User-Agent':AGENT,'Accept':'text/html,application/json','Cache-Control':'no-cache'}),timeout=35)
            if urlsplit(response.url).netloc != host: raise SourceUnavailable('unexpected redirect')
            ceiling = 6_000_000 if binary else 3_000_000
            body=response.read(ceiling+1)
            if len(body)>ceiling: raise SourceUnavailable('response too large')
            if binary: return body
            declared=re.search(br'charset\s*=\s*[\"\']?([a-zA-Z0-9_-]+)',body[:4096],re.I)
            encoding=response.headers.get_content_charset() or (declared[1].decode('ascii') if declared else ('euc-jp' if host=='db.netkeiba.com' else 'utf-8'))
            return body.decode(encoding,errors='strict')
        except HTTPError as exc:
            self.stop_http_access(host, exc)
            error_type=TransientSourceUnavailable if exc.code in (500,502,503,504) else SourceUnavailable
            raise error_type(f'HTTP {exc.code}; old data retained') from exc
        except HTTPException as exc:
            raise SourceUnavailable('incomplete source response; old data retained') from exc

def merge(horse,detail,patch,races=None):
    """Guard against identity/history loss and rounded or decreasing lifetime earnings."""
    result=copy.deepcopy(horse);updated=copy.deepcopy(detail)
    for key,value in patch.items():
        if key.startswith('earnings'):
            old=float(result.get(key) or 0)
            if value<0 or value>100_000_000: raise ValueError('earnings outside expected range')
            if value < old-1: continue
            # Profile pages round lifetime earnings; retain finer existing figures.
            if abs(value-old)<1: continue
        if value is not None and value!='': result[key]=value
    if races is not None:
        prior={str(r['race_id']):r for r in updated.get('races',[]) if r.get('race_id') and r.get('source')=='netkeiba'}
        fresh={str(r['race_id']):r for r in races}
        if not set(prior).issubset(fresh): raise ValueError('incomplete race history; retain old record')
        merged=[]
        for race in races:
            old=prior.get(str(race['race_id']),{})
            # A temporarily blank source cell must never erase a known purse.
            if race.get('prize') is None and old.get('prize') is not None:
                race={**race,'prize':old['prize']}
            row={**old,**race}
            row['data']={**old.get('data',{}),**race,'horse_id':horse['id'],'horse_name':horse['name'],'netkeiba_id':horse.get('netkeiba_id')}
            row['data'].pop('raw',None)
            merged.append(row)
        # Preserve other-source and manually entered results.
        merged.extend(r for r in updated.get('races',[]) if r.get('source')!='netkeiba' or not r.get('race_id'))
        updated['races']=sorted(merged,key=lambda r:r.get('race_date') or '',reverse=True)
        # Only promote recognized graded achievements, never erase curated classifications.
        from analytics_core import graded_race_group
        ranks={'G1':3,'G2':2,'G3':1}
        for race in races:
            grade=graded_race_group(race.get('race_name'))[0] if race.get('finish')==1 else None
            if ranks.get(grade,0)>ranks.get(result.get('achievement_class'),0): result['achievement_class']=grade
    affiliation={key:patch[key] for key in ('trainer','owner','affiliation') if patch.get(key)}
    if affiliation and horse.get('netkeiba_id'):
        sources=updated.setdefault('sources',[])
        if not any(all((s.get('data') or {}).get(k)==v for k,v in affiliation.items()) for s in sources):
            sources.append({'source':'netkeiba','source_horse_id':horse['netkeiba_id'],'url':f"https://db.netkeiba.com/horse/{horse['netkeiba_id']}/",'fetched_at':datetime.now(timezone.utc).isoformat(),'data':affiliation})
    # Keep the compact evidence on the catalogue row, separate from the raw profile.
    result.pop('major_win_evidence', None)
    result.pop('major_win_grade', None)
    updated['horse']={**updated.get('horse',{}),**result}
    evidence = win_evidence(result, updated.get('races', []))
    if evidence:
        result['major_win_grade'] = evidence['grade']
    return result,updated

def validate(stage,original):
    horses=read(stage/'data/horses.json');old=read(original/'data/horses.json')
    assert {h['id'] for h in horses}=={h['id'] for h in old},'horse inventory changed'
    summary=read(stage/'data/summary.json')
    assert not summary_mismatches(summary,horses),'summary facets do not match horse catalogue'
    for h in horses:
        detail=read(stage/'data/horses'/f"{h['id']}.json")
        assert detail['horse']['name']==h['name'],'list/detail mismatch'
    insights=read(stage/'data/analytics/chart_insights.json');crops=read(stage/'data/analytics/sire_profile.json')['crops'];awd=read(stage/'data/analytics/awd.json')
    for row in insights['concentrations']:
        crop=next(c for c in crops if str(c['label'])==str(row['year']))
        assert abs(row['total']-crop['total_earnings'])<0.2,'cohort earnings mismatch'
        assert abs(sum(row['values'])-row['total'])<0.2,'earnings partition mismatch'
    for key in ('turf','dirt'):
        assert sum(r[key] for r in insights['distances'])==awd['summary'][key+'_wins'],'surface win mismatch'
    for name in ('sire_market','leading_sire_history','leading_sire_top10','sire_category_rankings','dosage','pedigree'):
        assert (stage/f'data/analytics/{name}.json').read_bytes()==(original/f'data/analytics/{name}.json').read_bytes(),'curated source changed'
    before=prize_coverage(original);after=prize_coverage(stage)
    assert after['domestic_races']>=before['domestic_races'],'domestic race history decreased'
    assert after['domestic_prize_rows']>=before['domestic_prize_rows'],'domestic prize coverage decreased'

def catalogue_snapshot(root):
    files = [root/'data/static-version.js', *(root/'data').rglob('*.json')]
    return {p.relative_to(root):hashlib.sha256(p.read_bytes()).digest() for p in files if p.exists()}


def next_data_version(root):
    path = root / 'data/static-version.js'
    text = path.read_text()
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S')
    updated, count = re.subn(r'window\.STATIC_DATA_VERSION = "[^"]+"', f'window.STATIC_DATA_VERSION = "{stamp}"', text)
    if count != 1:
        raise ValueError('Expected one STATIC_DATA_VERSION assignment')
    return path, updated

def publish_stage(stage,root):
    """Replace validated JSON files and update both pages' shared data version."""
    version_path, updated = next_data_version(root)
    for path in (stage/'data').rglob('*.json'):
        target=root/path.relative_to(stage)
        if not target.exists() or path.read_bytes()!=target.read_bytes():
            temporary=target.with_suffix('.json.tmp');shutil.copyfile(path,temporary);temporary.replace(target)
    temporary=version_path.with_suffix('.js.tmp');temporary.write_text(updated);temporary.replace(version_path)

def select_netkeiba_candidates(horses, source, limit=0, horse_id=None):
    candidates=[h for h in horses if re.fullmatch(r'\d+',str(h.get('netkeiba_id') or ''))]
    if horse_id is not None:
        if source!='netkeiba' or limit:
            raise ValueError('--horse-id requires --source netkeiba and no --limit')
        candidates=[h for h in candidates if str(h['id'])==str(horse_id)]
        if not candidates: raise ValueError('unknown horse ID or missing netkeiba identity')
    elif source=='jbis': candidates=[]
    return candidates[:limit] if limit else candidates

def snapshot_summary(rows):
    return {'rows':len(rows),'latest_race':max((r.get('race_date') or '' for r in rows),default=None),
            'race_ids':[r.get('race_id') for r in rows],
            'non_numeric_results':[{'race_id':r.get('race_id'),'finish_note':r.get('finish_note')} for r in rows if r.get('finish') is None]}

def can_quarantine_career_lag(static, dynamic, prior):
    """Only defer one newly listed, completed non-winning start."""
    old = {str(r['race_id']) for r in prior if r.get('source') == 'netkeiba' and r.get('race_id')}
    left = {str(r['race_id']): r for r in static}
    right = {str(r['race_id']): r for r in dynamic}
    added = left.keys() - old
    if not old or left.keys() != right.keys() or not old <= left.keys() or len(added) != 1:
        return False
    race_id = next(iter(added))
    return all(isinstance(rows[race_id].get('finish'), int) and rows[race_id]['finish'] > 1
               for rows in (left, right))


@contextmanager
def catalogue_writer(root):
    # Cross-process lease for this checkout, including no-diff runs that only advance the ledger.
    key = hashlib.sha256(os.fsencode(root.resolve())).hexdigest()
    db = sqlite3.connect(Path(tempfile.gettempdir())/f'duramente-race-writer-{key}.sqlite', timeout=1)
    try:
        try:
            db.execute('BEGIN IMMEDIATE')
        except sqlite3.OperationalError as exc:
            raise RuntimeError('another race sync is writing this checkout; retry later') from exc
        yield
    finally:
        db.close()


def run(args):
    if not args.apply:
        return refresh(args)
    with catalogue_writer(args.root):
        return refresh(args)


def refresh(args):
    root=args.root.resolve();state_path=root/'.github/sync/state.json'
    original_snapshot = catalogue_snapshot(root) if args.apply else None
    raw_state,state_issues=load_state_safely(state_path)
    horses=read(root/'data/horses.json')
    report={'started_at':datetime.now(timezone.utc).isoformat(),'netkeiba_ok':0,'netkeiba_retries':0,'jbis_ok':0,'errors':[],'changed_horses':[],'applied':False,
            'access_blocked':False,'prize_coverage_before':prize_coverage(root),'horse_checks':[],'quarantined_horses':[],'state_issues':state_issues}
    horse_id=getattr(args,'horse_id',None)
    mode = getattr(args, 'mode', 'manual')
    today = datetime.now(timezone(timedelta(hours=9))).date()
    client=Client()
    ledger_path = root/'.github/sync/race_refresh.json'
    signals = []
    if mode == 'manual' and horse_id is not None and args.source == 'netkeiba': mode = 'targeted'
    if mode in ('incremental', 'monthly', 'targeted'):
        if args.source != 'netkeiba' or (horse_id is not None and mode != 'targeted'):
            raise ValueError('Planned race refresh requires --source netkeiba and no --horse-id')
        ledger = load_ledger(ledger_path)
        evidence = cold_evidence(root, horses)
        if mode == 'incremental':
            meta_path = root/'data/sync_meta.json'
            window = discovery_window(today, read(meta_path) if meta_path.exists() else {})
            signals, report['discovery_sources'] = discover(client, horses, today, window=window)
            report['discovery_start'] = (today - timedelta(days=window - 1)).isoformat()
        pending = pending_results(ledger, signals)
        if mode == 'targeted':
            selected = select_netkeiba_candidates(horses,args.source,args.limit,horse_id)
            report['plan'] = targeted_plan(horses,evidence,ledger,pending,today,selected[0])
        else:
            selected, report['plan'] = select(horses,evidence,ledger,pending,today,mode,args.limit)
    else:
        selected=select_netkeiba_candidates(horses,args.source,args.limit,horse_id)
    validated_results = {}
    with tempfile.TemporaryDirectory(prefix='duramente-sync-') as temp:
        stage=Path(temp);shutil.copytree(root/'data',stage/'data')
        candidates=selected
        pending_source_lag = set()
        temporary_failures = set()
        consecutive_failures=0
        for i,horse in enumerate(candidates):
            if 'db.netkeiba.com' in client.blocked: break
            print(f'netkeiba {i+1}/{len(candidates)} id={horse["id"]}',flush=True)
            last_error=None
            quarantine=False
            for attempt in range(3):
                check={'horse_id':horse['id'],'attempt':attempt+1,'checked_at':datetime.now(timezone.utc).isoformat()}
                try:
                    base=f'https://db.netkeiba.com/horse/{horse["netkeiba_id"]}/'
                    patch=parse_profile(client.get(base),horse,'netkeiba')
                    check['career_summary']=patch.get('career_summary')
                    races=[] if re.match(r'^0戦',patch.get('career_summary','')) else parse_races(client.get(f'https://db.netkeiba.com/horse/result/{horse["netkeiba_id"]}/'),horse)
                    races_static, dynamic = races, []
                    check['static']=snapshot_summary(races)
                    if races:
                        dynamic=parse_dynamic_races(client.get(f'https://db.netkeiba.com/horse/ajax_horse_results.html?input=UTF-8&output=json&id={horse["netkeiba_id"]}'),horse)
                        check['dynamic']=snapshot_summary(dynamic)
                        races=reconcile_race_sources(races,dynamic,patch.get('career_summary',''))
                    path=stage/'data/horses'/f"{horse['id']}.json";detail=read(path)
                    if mode != 'manual':
                        for signal in ledger.get(str(horse['id']), {}).get('pending', []):
                            matches = [r for r in races if (r.get('race_date') or '').replace('/','-') == signal['date']]
                            if not matches:
                                raise PendingOfficialResult('official result missing from reconciled history; retry later')
                            if signal.get('source') in ('netkeiba sire', 'netkeiba race'):
                                race_id = signal['race_id']
                                matches = [r for r in matches if r['race_id'] == race_id]
                                if matches and not all(any(r['race_id'] == race_id for r in rows)
                                                       for rows in (races_static, dynamic)):
                                    raise PendingOfficialResult('indexed race missing from one horse history')
                            if signal.get('course'):
                                matches = [r for r in matches if signal['course'] in (r.get('meeting') or '')]
                            if signal.get('finish', '').isdigit():
                                matches = [r for r in matches if r.get('finish') == int(signal['finish'])]
                            if signal.get('race_no'):
                                matches = [r for r in matches if int(r.get('race_no') or 0) == int(signal['race_no'])]
                            if not matches:
                                raise ValueError('official result conflicts with race, course or finish')
                    updated,new_detail=merge(horse,detail,patch,races)
                    validated_results[horse['id']] = max(((r.get('race_date') or '').replace('/', '-') for r in races), default='')
                    if updated!=horse or new_detail!=detail:
                        horse.update(updated);write(path,new_detail);report['changed_horses'].append(horse['id'])
                    check['validated']=True
                    report['netkeiba_ok']+=1
                    last_error=None
                    consecutive_failures=0
                    break
                except (NetkeibaAccessBlocked, SourceAccessChallenge) as exc:
                    client.blocked.add('db.netkeiba.com')
                    check.update(error=str(exc), kind='access_blocked')
                    last_error=exc
                    break
                except ValueError as exc:
                    check['error']=str(exc)
                    last_error=exc
                    if not isinstance(exc, PendingOfficialResult):
                        check['validation_failed'] = True
                    if ('snapshots disagree' in str(exc) or 'count mismatch' in str(exc)) and attempt<2:
                        report['netkeiba_retries']+=1;time.sleep(8*(attempt+1));continue
                    if isinstance(exc, PendingOfficialResult):
                        pending_source_lag.add(horse['id'])
                    if isinstance(exc, CareerCountMismatch) and 'db.netkeiba.com' not in client.blocked:
                        prior=read(stage/'data/horses'/f"{horse['id']}.json").get('races',[])
                        quarantine=can_quarantine_career_lag(races,dynamic,prior)
                    break
                except (OSError,SourceUnavailable) as exc:
                    check['error']=str(exc)
                    last_error=exc
                    if 'db.netkeiba.com' in client.blocked:
                        check['kind']='source_stopped'
                        break
                    if attempt==2: break
                    report['netkeiba_retries']+=1
                    time.sleep(8*(attempt+1))
                finally:
                    report['horse_checks'].append(check)
            if last_error is not None:
                error={'source':'netkeiba','horse_id':horse['id'],'reason':str(last_error)}
                if 'kind' in check:
                    error['kind']=check['kind']
                report['errors'].append(error)
                if quarantine:
                    report['quarantined_horses'].append(horse['id'])
                # A delayed official result is not a broken parser. Never downgrade
                # access blocks, identity failures, or a validation error on an earlier try.
                attempts = report['horse_checks'][-(attempt + 1):]
                if any(c.get('validation_failed') for c in attempts):
                    pending_source_lag.discard(horse['id'])
                elif (isinstance(last_error, (OSError, TransientSourceUnavailable))
                      and not client.blocked and not check.get('kind')):
                    temporary_failures.add(horse['id'])
                if horse['id'] in pending_source_lag:
                    consecutive_failures=0
                    continue
                consecutive_failures+=1
                if consecutive_failures>=5: break
        jbis=[h for h in horses if re.fullmatch(r'\d+',str(h.get('jbis_id') or ''))]
        horse_by_id={str(h['id']):h for h in jbis}
        current_cycle=cycle_for_day(datetime.now(timezone.utc).date())
        jbis_state,preparation_issues=prepare_jbis_state(raw_state,jbis,current_cycle)
        report['state_issues'].extend(preparation_issues)
        queue=jbis_state['jbis']
        candidates_for_jbis=[] if args.source=='netkeiba' else next_jbis_candidates(queue,args.jbis_limit)
        jbis_successes=[];jbis_failures={};attempted_jbis=[];transient_jbis_failures=set()

        if not candidates and not candidates_for_jbis:
            report.update(batch_acceptable=True,skipped='no race profiles due' if mode != 'manual' else 'monthly JBIS cycle complete')
            if mode != 'manual' and args.apply:
                write_ledger(ledger_path,ledger)
            report['jbis']=jbis_status(jbis_state,jbis)
            report['finished_at']=datetime.now(timezone.utc).isoformat()
            args.report.parent.mkdir(parents=True,exist_ok=True);write(args.report,report)
            if args.source != 'netkeiba':
                write_github_summary(report)
            return

        for i,horse_id in enumerate(candidates_for_jbis):
            if 'www.jbis.or.jp' in client.blocked: break
            horse=horse_by_id[horse_id];attempted_jbis.append(horse_id)
            print(f'JBIS {i+1}/{len(candidates_for_jbis)} id={horse["id"]}',flush=True)
            try:
                patch=parse_profile(client.get(f'https://www.jbis.or.jp/horse/{horse["jbis_id"]}/'),horse,'jbis')
                path=stage/'data/horses'/f"{horse['id']}.json";detail=read(path)
                updated,new_detail=merge(horse,detail,patch)
                if updated!=horse or new_detail!=detail:
                    horse.update(updated);write(path,new_detail);report['changed_horses'].append(horse['id'])
                report['jbis_ok']+=1
                jbis_successes.append(horse_id)
            except (ValueError,OSError,SourceUnavailable) as exc:
                jbis_failures[horse_id]=str(exc)
                if isinstance(exc,(TransientSourceUnavailable,TimeoutError)):
                    transient_jbis_failures.add(horse_id)
                report['errors'].append({'source':'jbis','horse_id':horse['id'],'reason':str(exc)})

        checked_ids = {str(record['horse_id']) for record in report['horse_checks']}
        checked_ids.update(str(hid) for hid in attempted_jbis)
        report['checked_horses'] = len(checked_ids)
        total=len(candidates)+len(attempted_jbis)
        success=report['netkeiba_ok']+report['jbis_ok']
        acceptable=jbis_batch_acceptable(success,total,strict_batch=bool(candidates))
        full_netkeiba = bool(candidates) and mode == 'manual' and args.source == 'netkeiba' and not args.limit and horse_id is None
        if (full_netkeiba and not client.blocked and len(report['quarantined_horses']) == 1
                and report['netkeiba_ok'] == len(candidates) - 1
                and len(report['errors']) == 1):
            acceptable=True
        if mode == 'incremental' and (pending_source_lag or temporary_failures):
            deferred = pending_source_lag | temporary_failures
            report['deferred_official_results'] = sorted(pending_source_lag)
            report['deferred_transport'] = sorted(temporary_failures)
            # Keep the old profile and the pending signal. A broad outage or an
            # incomplete loop still fails the batch, as do all validation errors.
            if (report['netkeiba_ok'] and len(temporary_failures) <= max(1, len(candidates)//10)
                    and report['netkeiba_ok'] + len(deferred) == len(candidates)
                    and len(report['errors']) == len(deferred) and not client.blocked):
                acceptable = True
        # Validated individual profiles can progress during a temporary outage.
        # Schema, identity and access failures retain the existing batch gate.
        if (not candidates and jbis_successes and jbis_failures
                and transient_jbis_failures == set(jbis_failures)):
            acceptable=True
            report['partial_transport_recovery']=True
        report['jbis_batch']={
            'planned':len(candidates_for_jbis),
            'attempted':len(attempted_jbis),
            'succeeded':len(jbis_successes),
            'failed':len(jbis_failures),
            'failed_ids':sorted(jbis_failures),
            'threshold_accepted':acceptable,
        }
        report['changed_horses']=sorted(set(report['changed_horses']))

        next_state=jbis_state
        if acceptable and attempted_jbis:
            next_queue=record_jbis_results(queue,jbis_successes,jbis_failures,
                attempted=len(attempted_jbis),changed=len(report['changed_horses']))
            next_state={'schema_version':jbis_state['schema_version'],'jbis':next_queue}
        report['jbis']=jbis_status(jbis_state,jbis)
        report['projected_jbis']=jbis_status(next_state,jbis)

        if acceptable and candidates and (full_netkeiba or args.apply):
            try:
                year=datetime.now(timezone.utc).year
                official=parse_jra_winners(client.get(f'https://www.jra.go.jp/datafile/seiseki/replay/{year}/jyusyo.html'),year)
                report['official_wins_checked']=verify_known_winners(official,horses,lambda item_id:read(stage/'data/horses'/f'{item_id}.json'))
            except (ValueError,OSError,SourceUnavailable) as exc:
                acceptable=False;report['errors'].append({'source':'JRA freshness check','reason':str(exc)})

        publication_ready=False
        if acceptable and report['changed_horses']:
            try:
                build_win_catalogue(stage/'data', horses);rebuild(stage);validate(stage,root)
                if full_netkeiba and report['netkeiba_ok']==len(candidates):
                    path=stage/'data/analytics/methodology.json';method=read(path);method['last_updated']=datetime.now(timezone.utc).date().isoformat();write(path,method)
                publication_ready=True
            except (AssertionError, ValueError, OSError, RuntimeError) as exc:
                acceptable=False
                report['errors'].append({'source':'dataset validation','reason':str(exc)})
        if acceptable and args.apply:
            def publish():
                if publication_ready:
                    if catalogue_snapshot(root) != original_snapshot:
                        raise ValueError('catalogue changed since staging; retry from the latest snapshot')
                    publish_stage(stage,root)
            try:
                if args.source == 'netkeiba':
                    publish()
                else:
                    commit_state_after_publication(state_path,next_state,publish)
                    report['state_saved']=True
                report['applied']=publication_ready
                report['jbis']=report['projected_jbis']
            except Exception as exc:
                acceptable=False
                report['errors'].append({'source':'publication','reason':str(exc)})
        stopped_ids = {e['horse_id'] for e in report['errors'] if e.get('kind') in ('access_blocked', 'source_stopped')}
        if (args.source == 'netkeiba' and stopped_ids and not acceptable
                and all(e.get('kind') == 'access_blocked' for e in report['errors'])
                and all(c.get('kind') == 'access_blocked' for c in report['horse_checks'] if 'error' in c)
                and all(s['status'] == 'ok' for s in report.get('discovery_sources', []))):
            report.update(access_blocked=True, access_block_reason=report['errors'][-1]['reason'], changed_horses=[])
        if mode != 'manual' and args.apply and not report['access_blocked']:
            # A host-wide stop says nothing about the horse at the head of the queue.
            for hid in {c['horse_id'] for c in report['horse_checks']} - stopped_ids:
                record_check(ledger, hid, today, validated_results.get(hid) if acceptable else None, mode,
                             failed=hid not in validated_results)
            write_ledger(ledger_path, ledger)
        report['finished_at']=datetime.now(timezone.utc).isoformat();report['batch_acceptable']=acceptable
        report['prize_coverage_after']=report['prize_coverage_before'] if report['access_blocked'] else prize_coverage(root if report['applied'] else stage)
        report['domestic_prize_rows_filled']=report['prize_coverage_after']['domestic_prize_rows']-report['prize_coverage_before']['domestic_prize_rows']
        args.report.parent.mkdir(parents=True,exist_ok=True);write(args.report,report)
        print(json.dumps({k:v for k,v in report.items() if k not in ('errors','horse_checks')},ensure_ascii=False),flush=True)
        for error in report['errors']:
            print(f"Sync error [{error.get('source')}] horse={error.get('horse_id','batch')}: {error['reason']}",flush=True)
        if args.source != 'netkeiba':
            write_github_summary(report)
        if acceptable and report['quarantined_horses']:
            print(f"::warning::Deferred horse IDs: {report['quarantined_horses']}. See sync-report.json and retry by local horse ID.")
        if report['access_blocked']: raise SystemExit(ACCESS_BLOCKED_EXIT)
        if not acceptable: raise SystemExit('Sync batch failed validation; existing dataset preserved.')

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--root',type=Path,default=ROOT);parser.add_argument('--horse-id',type=int,help='Retry one local horse ID (requires --source netkeiba)');parser.add_argument('--limit',type=int,default=0);parser.add_argument('--jbis-limit',type=int,default=12);parser.add_argument('--source',choices=['both','netkeiba','jbis'],default='netkeiba');parser.add_argument('--mode',choices=['incremental','monthly','manual'],help='Default is incremental. manual supports explicit ID/source audits.');parser.add_argument('--apply',action='store_true');parser.add_argument('--report',type=Path,default=Path('sync-report.json'));args=parser.parse_args()
    if args.limit<0 or not 0<=args.jbis_limit<=32: parser.error('invalid batch limits')
    if not args.mode: args.mode = 'manual' if args.horse_id is not None or args.source != 'netkeiba' else 'incremental'
    try:
        run(args)
    except (ValueError, OSError, RuntimeError) as exc:
        finished = datetime.now(timezone.utc).isoformat()
        args.report.parent.mkdir(parents=True, exist_ok=True)
        write(args.report, {'finished_at':finished, 'batch_acceptable':False, 'applied':False,
             'checked_horses':0, 'changed_horses':[], 'errors':[{'source':'race refresh','reason':str(exc)}]})
        parser.exit(1, f'Race refresh stopped: {exc}\n')
