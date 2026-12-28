"""Pick the newest TAR 2027 schedule from a folder of XER files and rebuild the dashboard data.
Usage: python3 refresh.py <folder with .xer files, or .zip files holding one> <output folder>

Zips matter because the Google Drive connector downloads at most 10 MB and an XER is about 35 MB.

A file counts only if P6 names its project TAR_2027..., and it holds the activity codes the
dashboard filters on. The newest is the one with the latest P6 data date, then the latest
export date, so the file name and its upload date do not matter. Exits with 1 if none fits.
"""
import os, shutil, subprocess, sys, tempfile, zipfile

PROJECT = 'TAR_2027'
NEED = {'1. Phase', '2. Units', '3. Work Center'}

def inspect(path):
    """(project name, data date, export date, activity code types) of an XER"""
    table, fields, name, date, types, exported = None, [], '', '', set(), ''
    with open(path, encoding='cp1252', errors='replace') as f:
        for n, line in enumerate(f):
            c = line.rstrip('\r\n').split('\t')
            if n == 0:
                if c[0] != 'ERMHDR': raise ValueError('not an XER file')
                exported = c[2]
            elif c[0] == '%T': table = c[1]
            elif c[0] == '%F': fields = c[1:]
            elif c[0] == '%R' and table in ('PROJECT', 'ACTVTYPE'):
                r = dict(zip(fields, c[1:]))
                if table == 'ACTVTYPE': types.add(r['actv_code_type'])
                elif r['proj_short_name'].startswith(PROJECT): name, date = r['proj_short_name'], r['last_recalc_date']
                elif not name: name = r['proj_short_name']
    return name, date, exported, types

def unzip(folder, tmp):
    """copy each .xer found inside a .zip to tmp, under a name of our own"""
    for i, f in enumerate(sorted(os.listdir(folder))):
        if not f.lower().endswith('.zip'): continue
        try:
            with zipfile.ZipFile(os.path.join(folder, f)) as z:
                for j, m in enumerate(z.infolist()):
                    if not m.filename.lower().endswith('.xer') or m.file_size > 300e6: continue
                    with z.open(m) as a, open(os.path.join(tmp, f'{i}-{j} {os.path.basename(m.filename)}'), 'wb') as b: shutil.copyfileobj(a, b)
        except zipfile.BadZipFile: print(f'skipped {f}: damaged zip')

def main(folder, out):
    with tempfile.TemporaryDirectory() as tmp:
        unzip(folder, tmp)
        run([os.path.join(d, f) for d in (folder, tmp) for f in sorted(os.listdir(d))], out)

def run(paths, out):
    good = []
    for path in paths:
        f = os.path.basename(path)
        if not f.lower().endswith('.xer'): continue
        try: name, date, exported, types = inspect(path)
        except (ValueError, IndexError, KeyError) as e: print(f'skipped {f}: {e}'); continue
        if not name.startswith(PROJECT): print(f'skipped {f}: project is {name or "unknown"}')
        elif not date: print(f'skipped {f}: no data date')
        elif NEED - types: print(f'skipped {f}: missing codes {sorted(NEED - types)}')
        else: good.append((date, exported, path)); print(f'found {f}: {name}, data date {date}')
    if not good: sys.exit('No usable TAR 2027 schedule found, dashboard data left as it was.')
    path = max(good)[2]
    print('using', os.path.basename(path))
    build = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build_scurve.py')
    subprocess.run([sys.executable, '-I', build, path, out], check=True)

if __name__ == '__main__': main(*sys.argv[1:3])
