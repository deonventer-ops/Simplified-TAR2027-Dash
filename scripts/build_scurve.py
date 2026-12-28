"""Turn a Primavera P6 XER export into daily S-curve data.
Usage: python3 build_scurve.py <file.xer> <output folder>

Weight   : budgeted labour hours (equipment hours left out).
Planned  : budgeted hours spread from planned start to planned finish.
Actual   : earned hours = budgeted hours x P6 duration % complete, spread from
           actual start to actual finish (or to the data date if still open).
Forecast : hours still to earn, spread from the remaining early start to early finish.
Hours are spread evenly over each activity's calendar working time.
Volume   : activities (no milestones) counted by calendar day of planned finish. A
           completed activity stays on its planned day, whatever day it was done.
           in_advance = complete with planned finish after the data date;
           overdue = not complete with planned finish at or before it.
Lists    : open activities that start within 7 days of the data date or are behind.
           late_h = hours past planned finish at the data date (empty if not behind).
Each S-curve day is a snapshot at 08:00, so "2026-12-28" holds work done in the 24 h before it.
"""
import sys, re, json, os
from collections import defaultdict
from datetime import datetime, timedelta

src, out = sys.argv[1], sys.argv[2]
T, name = {}, None
for line in open(src, encoding='cp1252', errors='replace'):
    c = line.rstrip('\r\n').split('\t')
    if c[0] == '%T': name = c[1]; T[name] = []
    elif c[0] == '%F': fields = c[1:]
    elif c[0] == '%R': T[name].append(dict(zip(fields, c[1:])))

def dt(s): return datetime.strptime(s, '%Y-%m-%d %H:%M') if s else None
def num(s): return float(s) if s else 0.0
DAY = timedelta(days=1)
data_date = dt(T['PROJECT'][0]['last_recalc_date'])
codes = {r['actv_code_id']: r['short_name'] for r in T['ACTVCODE']}
types = {r['actv_code_type_id']: r['actv_code_type'] for r in T['ACTVTYPE']}
tag = defaultdict(dict)
for r in T['TASKACTV']: tag[r['task_id']][types[r['actv_code_type_id']]] = codes[r['actv_code_id']]
hours = defaultdict(float)
for r in T['TASKRSRC']:
    if r['rsrc_type'] == 'RT_Labor': hours[r['task_id']] += num(r['target_qty'])

# Working hours per weekday (P6: 1 = Sunday) plus dated exceptions
def spans(text):
    res = []
    for a, b in re.findall(r's\|(\d\d:\d\d)\|f\|(\d\d:\d\d)', text):
        f = lambda s: int(s[:2]) + int(s[3:]) / 60
        res.append((f(a), f(b) or 24.0))
    return res
cals = {}
for r in T['CALENDAR']:
    week, _, exc = r['clndr_data'].partition('Exceptions')
    parts = re.split(r'\(0\|\|([1-7])\(\)\(', week)
    wk = {int(parts[i]): spans(parts[i + 1]) for i in range(1, len(parts), 2)}
    ex = {}
    bits = re.split(r'\(d\|(\d+)\)', exc)
    for i in range(1, len(bits), 2):
        ex[(datetime(1899, 12, 30) + timedelta(days=int(bits[i]))).date()] = spans(bits[i + 1])
    cals[r['clndr_id']] = (wk, ex)

def work(cal, a, b):
    """working hours between a and b"""
    wk, ex = cals[cal]; total = 0.0
    d = a.replace(hour=0, minute=0)
    while d < b:
        sp = ex.get(d.date(), wk.get(d.isoweekday() % 7 + 1, []))
        for s, e in sp:
            lo, hi = max(a, d + timedelta(hours=s)), min(b, d + timedelta(hours=e))
            if hi > lo: total += (hi - lo).total_seconds() / 3600
        d += DAY
    return total

def snap(x):
    """first 08:00 at or after x"""
    s = x.replace(hour=8, minute=0)
    return s if s >= x else s + DAY

cells = defaultdict(lambda: [0.0, 0.0, 0.0])
def spread(key, col, h, a, b, cal):
    if h <= 0: return
    if b <= a: cells[(snap(b), key)][col] += h; return
    cuts = [a]; s = snap(a)
    while s < b:
        if s > a: cuts.append(s)
        s += DAY
    cuts.append(b)
    w = [work(cal, x, y) for x, y in zip(cuts, cuts[1:])]
    if sum(w) == 0: w = [(y - x).total_seconds() for x, y in zip(cuts, cuts[1:])]
    for y, wi in zip(cuts[1:], w): cells[(snap(y), key)][col] += h * wi / sum(w)

names = {r['rsrc_id']: r['rsrc_name'] for r in T['RSRC']}
boss = defaultdict(set)
for r in T['TASKRSRC']:
    n = names.get(r['rsrc_id'], '')
    if 'Superv' in n or 'Supev' in n: boss[r['task_id']].add(n)
wo_type = next(r['udf_type_id'] for r in T['UDFTYPE'] if r['udf_type_label'] == 'TA_WORK ORDER#')
order = {r['fk_id']: r.get('udf_text', '') for r in T['UDFVALUE'] if r['udf_type_id'] == wo_type}
wbs = {r['wbs_id']: r['wbs_name'] for r in T['PROJWBS']}
iso = lambda d: d.strftime('%Y-%m-%dT%H:%M')
acts = []
scope = defaultdict(lambda: dict(activities=0, completed=0, hours=0.0, earned=0.0, planned_finish='', forecast_finish=''))
volume = defaultdict(lambda: dict(scheduled=0, completed=0, in_advance=0, overdue=0))
fixed = 0
for t in T['TASK']:
    if t['task_type'] != 'TT_Task': continue
    g = tag[t['task_id']]
    key = (g['2. Units'], g['3. Work Center'], g['1. Phase'])
    h, cal, st = hours[t['task_id']], t['clndr_id'], t['status_code']
    dur, rem = num(t['target_drtn_hr_cnt']), num(t['remain_drtn_hr_cnt'])
    pct = 1.0 if st == 'TK_Complete' else 0.0 if st == 'TK_NotStart' else min(1, max(0, 1 - rem / dur)) if dur else 0.0
    ps, pf = dt(t['target_start_date']), dt(t['target_end_date'])
    if ps > pf: ps = pf - timedelta(hours=dur); fixed += 1     # start after finish in the export
    spread(key, 0, h, ps, pf, cal)
    ff = dt(t['act_end_date'])
    if pct: spread(key, 1, h * pct, dt(t['act_start_date']), min(ff or data_date, data_date), cal)
    if st != 'TK_Complete':
        ff = dt(t['early_end_date'])
        fs = dt(t['early_start_date']) or ff - timedelta(hours=rem)
        spread(key, 2, h * (1 - pct), max(min(fs, ff), data_date), max(ff, data_date), cal)
        late = (data_date - pf).total_seconds() / 3600 if pf <= data_date else None
        begin = min(fs, ff)
        if late is not None or begin < data_date + 7 * DAY:
            acts.append(dict(id=t['task_code'], activity=' '.join(t['task_name'].split()), job=' '.join(wbs.get(t['wbs_id'], '').split()),
                unit=key[0], discipline=key[1], phase=key[2], work_order=order.get(t['task_id'], ''), supervisor=', '.join(sorted(boss[t['task_id']])),
                start=iso(dt(t['act_start_date']) or begin), finish=iso(ff), planned_finish=iso(pf), pct=round(100 * pct, 1), hours_left=round(h * (1 - pct), 2),
                float_h=round(num(t['total_float_hr_cnt']), 1) if t['total_float_hr_cnt'] else None, late_h=None if late is None else round(late, 1),
                within_days=3 if late is not None or begin < data_date + 3 * DAY else 7))
    done, v = st == 'TK_Complete', volume[(pf.date(), key)]
    v['scheduled'] += 1; v['completed'] += done
    v['in_advance'] += done and pf > data_date; v['overdue'] += not done and pf <= data_date
    s = scope[key]
    s['activities'] += 1; s['completed'] += st == 'TK_Complete'; s['hours'] += h; s['earned'] += h * pct
    s['planned_finish'] = max(s['planned_finish'], pf.strftime('%Y-%m-%dT%H:%M'))
    s['forecast_finish'] = max(s['forecast_finish'], ff.strftime('%Y-%m-%dT%H:%M'))

daily = [dict(day=d.strftime('%Y-%m-%d'), unit=k[0], discipline=k[1], phase=k[2],
              planned=round(v[0], 3), actual=round(v[1], 3), forecast=round(v[2], 3))
         for (d, k), v in sorted(cells.items())]
sc = [dict(unit=k[0], discipline=k[1], phase=k[2], data_date=data_date.strftime('%Y-%m-%dT%H:%M'),
           **{a: round(b, 3) if isinstance(b, float) else b for a, b in v.items()}) for k, v in sorted(scope.items())]
vol = [dict(day=str(d), unit=k[0], discipline=k[1], phase=k[2], **v) for (d, k), v in sorted(volume.items())]
meta = [dict(label='build_scurve.py', value=open(__file__).read(), type='code', lang='python'),
        dict(label='Input', value=os.path.basename(src))]
for n, rows in (('daily', daily), ('scope', sc), ('volume', vol), ('activities', acts)):
    json.dump(dict(rows=rows, meta=meta), open(f'{out}/{n}.json', 'w'), separators=(',', ':'))
print(len(daily), 'daily rows,', len(sc), 'scope rows,', fixed, 'planned starts repaired')
