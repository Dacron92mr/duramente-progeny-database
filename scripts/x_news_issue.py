"""Read the fixed GitHub Issue Form by headings. Its body is data and is never evaluated."""
import re

TITLE_TAG = '[X 近况]'
FIELDS = {'原帖链接': 'url', '对应马匹': 'horse', '一句话备注': 'note', '事件发生日': 'event_date',
          '来源身份佐证': 'source_evidence', '已核实的事项': 'event_kind'}
DECISION = '/收录'


def eligible_event(event):
    issue = event.get('issue') or {}
    if not str(issue.get('title', '')).startswith(TITLE_TAG) or 'pull_request' in issue:
        return False
    action = event.get('action')
    return (action in ('opened', 'edited', 'reopened') and 'comment' not in event
            or action == 'created' and (event.get('comment') or {}).get('body', '').strip() == DECISION)


def parse_issue(event):
    if not eligible_event(event):
        raise ValueError('Not an X news Issue Form or a review command')
    issue = event['issue']
    body = issue.get('body') or ''
    if len(body) > 8000:
        raise ValueError('Issue form exceeds size limit')
    parts = re.split(r'^### ([^\r\n]+)\r?$', body, flags=re.M)
    fields = {}
    for label, value in zip(parts[1::2], parts[2::2]):
        key = FIELDS.get(label.strip())
        if key is None or key in fields:
            raise ValueError('Unknown or repeated form field')
        value = value.strip()
        value = '' if value == '_No response_' else value
        fields[key] = value.rsplit(' / ', 1)[-1] if key == 'event_kind' else value
    if not fields.get('url'):
        raise ValueError('Missing status URL')
    if type(issue.get('number')) is not int or issue['number'] < 1:
        raise ValueError('Invalid issue number')
    return dict(fields, origin=f"issue-{issue['number']}")
