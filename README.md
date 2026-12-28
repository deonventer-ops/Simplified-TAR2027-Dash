# TAR 2027 dashboard

S-curve, volume per day, behind list and look-aheads for the turnaround, rebuilt from the latest P6 export in Google Drive.

Every two hours a GitHub job downloads the newest `.xer` files (or `.zip` files holding one) from the Drive folder, picks the TAR 2027 schedule with the latest P6 data date, and publishes the dashboard to GitHub Pages. To refresh at once, open **Actions > Refresh dashboard > Run workflow**.

**The schedule is encrypted with a password.** Anyone with the link sees only a password box. No schedule file is ever stored in this repository. Anyone who has the password can read everything, and changing it does not lock copies of the page that someone already saved.

## Setup, once

1. **Google key.** In the [Google Cloud console](https://console.cloud.google.com/), pick or create a project, turn on the **Google Drive API**, create a service account, and create a JSON key for it. If key creation is blocked, a Google Cloud administrator has to allow it.
2. **Drive access.** Give the service account's email address **Viewer** access to the schedule folder, if it does not have it yet.
3. **Secrets.** In this repository, under **Settings > Secrets and variables > Actions**, add:
   - `GOOGLE_SERVICE_ACCOUNT_KEY`: the full contents of the JSON key file
   - `DASHBOARD_PASSWORD`: at least 14 characters; several random words work well. The page can be downloaded and guessed at offline, so do not use a guessable one.
4. **Pages.** Under **Settings > Pages**, set **Source** to **GitHub Actions**. On the GitHub Free plan this needs a public repository; a private one needs a paid plan.
5. Run the job once from the **Actions** tab. The link to the dashboard appears on the finished run.

Until both secrets exist, the job stops without building anything.

In a public repository, the job log is public too. It shows schedule file names and data dates, not their contents. GitHub also pauses scheduled jobs in public repositories after 60 days without repository activity; the Actions tab then shows a button to turn them on again.

## Files

- `scripts/fetch_drive.py`: downloads the newest exports from Drive
- `scripts/refresh.py`: picks the right schedule; `scripts/build_scurve.py` works out the figures
- `scripts/build_site.py`: encrypts the figures and packs everything into one page
- `web/page.html`, `web/export.js`: the dashboard itself; `web/runtime.js` and `web/theme.css` let it run outside Claude

To build locally, put an `.xer` in `build/xer`, then:

```
pip install -r requirements.txt
mkdir -p build/data
python scripts/refresh.py build/xer build/data
DASHBOARD_PASSWORD='a long test password' python scripts/build_site.py build/data build/site
```

"Planned" uses the current planned dates in P6, because the export holds no approved baseline.
