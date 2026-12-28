"""Pack the dashboard and its data into one web page that opens with a password.
Usage: python3 build_site.py <data folder from refresh.py> <output folder>

Environment: DASHBOARD_PASSWORD, at least 14 characters.
The data is compressed, then encrypted with AES-256-GCM under a key derived from the password
(PBKDF2-SHA256). The page's code is readable by anyone who has the link; the schedule is not.
"""
import base64, gzip, json, os, sys

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ROUNDS = 600_000
WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web')

def web(name):
    with open(os.path.join(WEB, name), encoding='utf-8') as f: return f.read()

def encrypt(data, password):
    salt, iv = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ROUNDS).derive(password.encode())
    b64 = lambda b: base64.b64encode(b).decode()
    return json.dumps(dict(rounds=ROUNDS, salt=b64(salt), iv=b64(iv), data=b64(AESGCM(key).encrypt(iv, gzip.compress(data), None))))

def main(src, out):
    password = os.environ.get('DASHBOARD_PASSWORD', '')
    if len(password) < 14: sys.exit('DASHBOARD_PASSWORD must have at least 14 characters.')
    data = {}
    for name in ('daily', 'scope', 'volume', 'activities'):
        with open(os.path.join(src, name + '.json'), encoding='utf-8') as f: data[name] = json.load(f)['rows']
    if not data['scope'] or not data['daily']: sys.exit('The schedule produced no data, so the page was not built.')
    page = web('page.html')
    tag = '<script src="export.js"></script>'
    if page.count(tag) != 1: sys.exit('page.html no longer loads export.js the expected way.')
    page = page.replace(tag, f"<script>{web('export.js')}</script>")
    shell = web('shell.html')
    parts = {'theme': web('theme.css'), 'd3': web('vendor/d3.min.js'), 'runtime': web('runtime.js'), 'page': page,
             'sealed': encrypt(json.dumps(data, separators=(',', ':')).encode(), password)}
    for name, text in parts.items():
        if shell.count('{{' + name + '}}') != 1: sys.exit(f'shell.html must have one {name} slot.')
    head, *rest = shell.split('{{')
    html = head + ''.join(parts[name] + tail for name, tail in (r.split('}}', 1) for r in rest))
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, 'index.html'), 'w', encoding='utf-8') as f: f.write(html)
    print(f'built the page, {len(html) // 1024} KB, data date {data["scope"][0]["data_date"]}')

if __name__ == '__main__': main(*sys.argv[1:3])
