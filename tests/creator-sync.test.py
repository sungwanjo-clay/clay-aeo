"""
Creator sheet → dashboard sync, offline checks (no YouTube calls, no real program data):

    python3 -I tests/creator-sync.test.py      (npm run test:creators)

Builds a synthetic roster workbook like the one in Drive, then checks that scripts/creators-from-sheet.py reads the
edits people make by hand, refuses sheets that would wipe the list, and that scripts/sync-creators.mjs refuses a
sheet that lost most of its rows before it touches YouTube or the dashboard.
"""
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime

import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PARSE = os.path.join(ROOT, 'scripts', 'creators-from-sheet.py')
SYNC = os.path.join(ROOT, 'scripts', 'sync-creators.mjs')
TMP = tempfile.mkdtemp(prefix='creator-sync-')
HEAD = ['Creator', 'Fit tier', 'Program status', 'Agency', 'Video title', 'Channel', 'Video URL', 'Platform', 'Post ID', 'Go live', 'Video status', 'Format',
        'Placement', 'Views', 'Clicks', 'Signups (link)', 'Conversions', 'Excluded from benchmarks', 'Measurable?', 'Shared token?', 'Link token', 'Channel ID']
passed, failed = 0, []


def row(i, **kw):
    r = {'Creator': f'Creator {i}', 'Fit tier': 'A', 'Program status': 'Active', 'Agency': None, 'Video title': f'Video {i}', 'Channel': f'https://youtube.com/@c{i}',
         'Video URL': f'https://www.youtube.com/watch?v=vid{i:08d}', 'Platform': 'YouTube', 'Post ID': f'vid{i:08d}', 'Go live': datetime(2026, 6, 1 + i % 28),
         'Video status': 'Live', 'Format': 'Long-form', 'Placement': 'Integration', 'Views': 1000 * i, 'Clicks': 10 * i, 'Signups (link)': i, 'Conversions': 0,
         'Excluded from benchmarks': 'N', 'Measurable?': 'Y', 'Shared token?': 'N', 'Link token': f'tok{i}', 'Channel ID': f'UC{i:020d}'}
    r.update(kw)
    return r


def book(name, rows, head=HEAD, tabs=('README', 'Creators', 'Placements', 'Candidates'), creators=()):
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for t in tabs:
        ws = wb.create_sheet(t)
        if t == 'Placements':
            ws.append(head)
            for r in rows:
                ws.append([r.get(h) for h in head])
        elif t == 'Creators':
            ws.append(['Channel', 'Status', 'Team decision', 'Notes', 'Channel URL', 'Channel ID'])
            for c in creators:
                ws.append(c)
        else:
            ws.append(['x'])
    p = os.path.join(TMP, name + '.xlsx')
    wb.save(p)
    return p


def parse(path, *extra):
    out = path + '.json'
    r = subprocess.run([sys.executable, '-I', PARSE, path, out, *extra], capture_output=True, text=True)
    return r.returncode, (json.load(open(out)) if r.returncode == 0 else None), r.stderr


def check(name, ok, detail=''):
    global passed
    if ok:
        passed += 1
    else:
        failed.append(f'{name}: {detail}')


base_rows = [row(i) for i in range(1, 21)]
code, base, err = parse(book('base', base_rows), '2026-12-04T18:23:06Z')
check('base parses', code == 0 and len(base['placements']) == 20, err)
check('as-of carried', base and base['asOf'] == '2026-12-04T18:23:06Z')
check('no snapshot tab is fine', base and base['daily'] == {})

# Column order changes don't matter (read by header name).
code, re_, err = parse(book('reordered', base_rows, head=list(reversed(HEAD))))
check('reordered columns', code == 0 and re_['placements'] == base['placements'], err)

# Hand-typed values.
typed = [row(1, **{'Go live': '2026-06-02'}), row(2, **{'Go live': '06/03/2026'}), row(3, **{'Go live': 'Jun 4, 2026'}),
         row(4, **{'Views': '12,345', 'Measurable?': 'yes', 'Shared token?': 'y', 'Link token': ' Tok4 ', 'Post ID': ' vid00000004 '}), row(5, **{'Link token': 12345.0})]
code, t, err = parse(book('typed', typed))
p = {x['vid']: x for x in t['placements']} if t else {}
check('date as ISO text', p.get('vid00000001', {}).get('live') == '2026-06-02', p.get('vid00000001'))
check('date as US text', p.get('vid00000002', {}).get('live') == '2026-06-03', p.get('vid00000002'))
check('date as words', p.get('vid00000003', {}).get('live') == '2026-06-04', p.get('vid00000003'))
check('number with comma', p.get('vid00000004', {}).get('views') == 12345.0, p.get('vid00000004'))
check('yes / lowercase y', p.get('vid00000004', {}).get('measurable') is True and p.get('vid00000004', {}).get('shared') is True)
check('token trimmed + lowercased', p.get('vid00000004', {}).get('token') == 'tok4')
check('post id trimmed', 'vid00000004' in p)
check('numeric token', p.get('vid00000005', {}).get('token') == '12345', p.get('vid00000005'))

# Blank rows in the middle are skipped.
code, b, err = parse(book('blanks', base_rows[:5] + [{h: None for h in HEAD}] * 3 + base_rows[5:]))
check('blank rows skipped', code == 0 and len(b['placements']) == 20, err)

# Refusals: nothing written, exit 3.
code, _, err = parse(book('renamed', base_rows, head=[('Token' if h == 'Link token' else h) for h in HEAD]))
check('renamed required column refused', code == 3 and 'Link token' in err, (code, err))
code, _, err = parse(book('notab', base_rows, tabs=('README', 'Creators')))
check('missing Placements tab refused', code == 3 and 'Placements' in err, (code, err))
code, _, err = parse(book('empty', []))
check('empty Placements refused', code == 3, (code, err))

# Team decisions from the Creators tab.
code, d, err = parse(book('decisions', base_rows, creators=[['A', 'Affiliate', 'recruit', 'call next week', '', 'UCaaa'], ['B', 'Niche', 'IGNORE', None, '', 'UCbbb'],
                                                                 ['C', 'Niche', 'maybe', None, '', 'UCccc'], ['D', 'Niche', None, None, '', 'UCddd']]))
dec = d['decisions'] if d else {}
check('decision recruit', dec.get('UCaaa') == {'decision': 'Recruit', 'notes': 'call next week'}, dec)
check('decision ignore', dec.get('UCbbb', {}).get('decision') == 'Ignore', dec)
check('unknown decision dropped', 'UCccc' not in dec and 'UCddd' not in dec, dec)

# The sync's guard: a sheet with under 70% of the dashboard's placements is refused before any network call.
prev = os.path.join(TMP, 'prev.json')
json.dump({'placements': base['placements'], 'videos': {}, 'channels': {}}, open(prev, 'w'))
code, small, _ = parse(book('small', base_rows[:10]))
env = {**os.environ, 'YOUTUBE_CLIENT_ID': '', 'YOUTUBE_CLIENT_SECRET': '', 'YOUTUBE_REFRESH_TOKEN': ''}
r = subprocess.run(['node', SYNC, os.path.join(TMP, 'small.xlsx.json'), '--prev', prev], capture_output=True, text=True, env=env, cwd=TMP)
check('sync refuses a sheet that lost most rows', r.returncode == 3 and 'refused' in r.stderr, (r.returncode, r.stderr[-200:]))
r = subprocess.run(['node', SYNC, os.path.join(TMP, 'small.xlsx.json'), '--prev', prev, '--force'], capture_output=True, text=True, env=env, cwd=TMP)
check('--force passes the guard', r.returncode != 3, (r.returncode, r.stderr[-200:]))
r = subprocess.run(['node', SYNC, os.path.join(TMP, 'base.xlsx.json'), '--prev', prev], capture_output=True, text=True, env=env, cwd=TMP)
check('a full sheet passes the guard', r.returncode != 3, (r.returncode, r.stderr[-200:]))

print(f'{passed} of {passed + len(failed)} checks passed')
for f in failed:
    print('FAIL', f)
sys.exit(1 if failed else 0)
