"""
Export the creator program's placement list from the affiliate team's "Influencer Master" workbook to JSON, for
scripts/sync-creators.mjs (which adds public YouTube metadata and writes the youtube/creators db documents).

    python3 -I scripts/creators-from-sheet.py <workbook.xlsx> <out.json> [as-of]

as-of (optional): when the sheet was last edited (Drive modifiedTime), stored as the document's sheetAsOf.
Exits 3 (writing nothing) when the Placements tab is missing, a required column is gone, or no placement parses, so a
renamed column or an emptied tab can't wipe the dashboard's list. Values typed by hand are tolerated: dates as
text (2026-12-01, 12/01/2026, Dec 1, 2026), numbers with commas, Y/N in any case, tokens with stray spaces.

Works on the Influencer Master workbook or the Creator roster workbook (the cleaned copy kept in Drive). Reads, by
header name (column order may change):
  Placements       one row per video: creator, fit tier, agency, title, platform, post id, go-live, status, format,
                   placement type, views, Rewardful clicks / signups / conversions, the program's own data-quality flags
                   (Excluded from benchmarks, Measurable?, Shared token?) and the link token.
  Ingest - Youtube optional: hourly cumulative snapshots per video; kept as the last snapshot per day.
  Creators         optional (roster workbook): the team's "Team decision" (Recruit / Track / Ignore) and "Notes" per
                   channel, exported as decisions {channelId: {decision, notes}} for scripts/creator-roster.mjs.
Fees, payments, contacts and outreach are NOT exported: they stay in the workbook.
"""
import json
import re
import sys
from datetime import datetime
from collections import defaultdict

import openpyxl

src, out = sys.argv[1], sys.argv[2]
as_of = sys.argv[3] if len(sys.argv) > 3 else None
wb = openpyxl.load_workbook(src, data_only=True, read_only=True)
REQUIRED = ['Creator', 'Video title', 'Platform', 'Post ID', 'Go live', 'Link token', 'Measurable?', 'Shared token?', 'Excluded from benchmarks']


def fail(msg):
    print(f'refused: {msg}', file=sys.stderr)
    sys.exit(3)


if 'Placements' not in wb.sheetnames:
    fail(f'no Placements tab (tabs: {", ".join(wb.sheetnames)})')
_head = [str(h).strip() if h is not None else '' for h in next(wb['Placements'].iter_rows(values_only=True), ())]
_missing = [c for c in REQUIRED if c not in _head]
if _missing:
    fail(f'Placements is missing column(s) {", ".join(_missing)}; the sync reads columns by header name')


def rows(name):
    if name not in wb.sheetnames:
        return
    it = wb[name].iter_rows(values_only=True)
    head = [str(h).strip() if h is not None else '' for h in next(it)]
    for r in it:
        if any(v is not None for v in r):
            yield {h: v for h, v in zip(head, r) if h}


def day(v):
    if hasattr(v, 'strftime'):
        return v.strftime('%Y-%m-%d')
    t = str(v or '').strip()
    for f in ('%Y-%m-%d', '%m/%d/%Y', '%m/%d/%y', '%b %d, %Y', '%B %d, %Y', '%d %b %Y', '%Y/%m/%d'):
        try:
            return datetime.strptime(t, f).strftime('%Y-%m-%d')
        except ValueError:
            pass
    return None


def num(v):
    if isinstance(v, str):
        v = re.sub(r'[,\s$]', '', v)
    try:
        return None if v is None or v == '' else float(v)
    except (TypeError, ValueError):
        return None


def tok(v):
    if v is None:
        return ''
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return re.sub(r'\s+', '', str(v)).lower()


def yn(v):
    return str(v or '').strip().upper() in ('Y', 'YES', 'TRUE', '1')


placements = []
for r in rows('Placements'):
    if not (r.get('Creator') or r.get('Video title')):
        continue
    placements.append({
        'creator': r.get('Creator'), 'fit': r.get('Fit tier'), 'status': r.get('Program status'), 'agency': r.get('Agency'),
        'title': r.get('Video title'), 'channelUrl': r.get('Channel'), 'url': r.get('Video URL'), 'platform': r.get('Platform'),
        'vid': (str(r.get('Post ID')).strip() or None) if r.get('Post ID') is not None else None, 'live': day(r.get('Go live')), 'videoStatus': r.get('Video status'), 'format': r.get('Format'),
        'placement': r.get('Placement'), 'views': num(r.get('Views')), 'clicks': num(r.get('Clicks')),
        'signups': num(r.get('Signups (link)')), 'conversions': num(r.get('Conversions')),
        'excluded': yn(r.get('Excluded from benchmarks')), 'measurable': yn(r.get('Measurable?')), 'shared': yn(r.get('Shared token?')),
        'token': tok(r.get('Link token')),
    })

# Last snapshot per video per day: [day, views, visitors, leads, conversions]
last = {}
for r in rows('Ingest - Youtube'):
    vid, ts = r.get('YouTube ID'), r.get('Date')
    if not vid or not hasattr(ts, 'strftime'):
        continue
    k = (vid, day(ts))
    if k not in last or ts > last[k][0]:
        last[k] = (ts, [day(ts), num(r.get('Views')), num(r.get('Visitors')), num(r.get('Leads')), num(r.get('Conversions'))])
daily = defaultdict(list)
for (vid, _), (_, row) in sorted(last.items(), key=lambda x: (x[0][0], x[0][1])):
    daily[vid].append(row)

decisions = {}
for r in rows('Creators'):
    cid, dec, note = r.get('Channel ID'), str(r.get('Team decision') or '').strip().title(), r.get('Notes')
    if cid and (dec in ('Recruit', 'Track', 'Ignore') or note):
        decisions[str(cid).strip()] = {'decision': dec if dec in ('Recruit', 'Track', 'Ignore') else None, 'notes': note}

if not placements:
    fail('Placements has no rows')
json.dump({'placements': placements, 'daily': daily, 'decisions': decisions, 'asOf': as_of}, open(out, 'w'), separators=(',', ':'))
print(f'{len(placements)} placements, {len(daily)} videos with daily snapshots, {len(decisions)} team decisions -> {out}')
