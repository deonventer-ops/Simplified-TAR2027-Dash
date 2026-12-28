"""Download the newest schedule exports from a Google Drive folder.
Usage: python3 fetch_drive.py <output folder>

Environment: GOOGLE_SERVICE_ACCOUNT_KEY (the whole JSON key) and DRIVE_FOLDER_ID.
Only .xer and .zip files directly in the folder count, not those in subfolders. The newest
few are fetched, because refresh.py picks by the P6 data date inside the file, not by name.
"""
import json, os, sys

from google.auth.transport.requests import AuthorizedSession
from google.oauth2 import service_account

API = 'https://www.googleapis.com/drive/v3/files'
SCOPE = 'https://www.googleapis.com/auth/drive.readonly'
NEWEST = 5

def newest(session, folder):
    """the newest schedule files in the folder, newest first"""
    params = dict(q=f"'{folder}' in parents and trashed = false", orderBy='modifiedTime desc', pageSize=100,
                  fields='nextPageToken,files(id,name,size)', supportsAllDrives='true', includeItemsFromAllDrives='true')
    found = []
    while True:
        r = session.get(API, params=params, timeout=60)
        if r.status_code != 200: sys.exit(f'Google Drive refused to list the folder (HTTP {r.status_code}). Is the Drive API on?')
        body = r.json()
        found += [f for f in body.get('files', []) if f['name'].lower().endswith(('.xer', '.zip'))]
        if len(found) >= NEWEST or 'nextPageToken' not in body: return found[:NEWEST]
        params['pageToken'] = body['nextPageToken']

def download(session, file, path):
    with session.get(f"{API}/{file['id']}", params=dict(alt='media', supportsAllDrives='true'), stream=True, timeout=300) as r:
        if r.status_code != 200: sys.exit(f"Could not download {file['name']} (HTTP {r.status_code}).")
        with open(path, 'wb') as out:
            for chunk in r.iter_content(1 << 20): out.write(chunk)
    if os.path.getsize(path) != int(file['size']): sys.exit(f"{file['name']} did not download completely.")

def main(out):
    # Say what is wrong without showing any of the value, because this log can be public.
    try: key = json.loads(os.environ['GOOGLE_SERVICE_ACCOUNT_KEY'])
    except ValueError: key = None
    if not isinstance(key, dict) or not {'client_email', 'private_key', 'token_uri'} <= key.keys():
        sys.exit('GOOGLE_SERVICE_ACCOUNT_KEY is not a service account key. Paste the whole JSON key file, from { to }.')
    session = AuthorizedSession(service_account.Credentials.from_service_account_info(key, scopes=[SCOPE]))
    files = newest(session, os.environ['DRIVE_FOLDER_ID'])
    if not files: sys.exit('No .xer or .zip files found. Does the service account have access to the folder?')
    os.makedirs(out, exist_ok=True)
    for i, f in enumerate(files):
        download(session, f, os.path.join(out, f"{i} {f['name'].replace('/', '_')}"))
        print(f"downloaded {f['name']}")

if __name__ == '__main__': main(sys.argv[1])
