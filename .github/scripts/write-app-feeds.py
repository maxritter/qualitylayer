#!/usr/bin/env python3
"""Write the website's static App update feeds from GitHub Releases.

  write-app-feeds.py --out <dir> [--candidate-dir <release dir> --candidate-version <x.y.z>]
                     [--releases-json <file>] [--repo owner/name]

Writes <dir>/latest.json, latest-beta.json, downloads.json and releases.json in the shapes the
removed /api/app routes answered: the updater's manifest with the release notes, the newest
packages for the download page, and the published release notes for the changelog. The notes
come 100 to a page: releases.json, then releases-2.json, releases-3.json, ... each with
nextPage naming the next page's number (null on the last).
--candidate-dir adds a release that is staged but not yet published (its latest.json and
packages), so a site staged before publication already names it. --releases-json reads a saved
GitHub release list instead of the API. A release from version 16 on is dated by its manifest's
pub_date, the commit time that is also in the binary: it decides which bought licences cover it. GH_TOKEN or GITHUB_TOKEN lifts the rate limit.
"""
import argparse, functools, json, os, re, sys, time, urllib.request
from pathlib import Path

PACKAGES = [  # download-page order: QualityLayer-<version>-<tail>
    ('macos-arm64', 'macos-arm64.dmg'),
    ('macos-x64', 'macos-x64.dmg'),
    ('windows-x64', 'x64-setup.exe'),
    ('linux-x64', 'linux-x64.AppImage'),
    ('linux-arm64', 'linux-arm64.AppImage'),
]
APP_TAG = re.compile(r'^v[1-9]\d*\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$')
ANY_TAG = re.compile(r'^v\d+\.\d+\.\d+(?:-[\w.-]+)?$')
PUBLISHED = re.compile(r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$')
DATED_BY_MANIFEST = 16  # the first major version whose release date is its commit's
MAX_PAGES = 20
SHOWN_NOTES = 100


def natural(text):
    return [(0, int(part), '') if part.isdigit() else (1, 0, part) for part in re.split(r'(\d+)', text) if part]


def compare(a, b):
    """Major.minor.patch[-pre.N] compared numerically; a prerelease sorts before its release."""
    (ca, _, pa), (cb, _, pb) = a.partition('-'), b.partition('-')
    xa, xb = [int(n or 0) for n in ca.split('.')], [int(n or 0) for n in cb.split('.')]
    if xa != xb: return -1 if xa < xb else 1
    if pa == pb: return 0
    if not pa: return 1
    if not pb: return -1
    ka, kb = natural(pa), natural(pb)
    return 0 if ka == kb else -1 if ka < kb else 1


version_key = functools.cmp_to_key(compare)


def github(url, token, accept='application/vnd.github+json'):
    headers = {'accept': accept, 'user-agent': 'qualitylayer-release'}
    if token: headers['authorization'] = 'Bearer ' + token
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as response:
                return response.read(), response.headers.get('link') or ''
        except OSError:
            if attempt == 2: raise
            time.sleep(2 * (attempt + 1))


def release_list(repo, token, saved):
    if saved: return json.loads(Path(saved).read_text())
    rows = []
    for page in range(1, MAX_PAGES + 1):
        body, link = github(f'https://api.github.com/repos/{repo}/releases?per_page=100&page={page}', token)
        batch = json.loads(body)
        if not isinstance(batch, list): raise ValueError('Invalid release list')
        rows += batch
        if 'rel="next"' not in link: return rows
    raise ValueError('Release list longer than expected')


def clean_notes(body):
    return re.sub(r'<!--[\s\S]*?-->', '', body).strip() if isinstance(body, str) else None


def manifest_asset(row):
    return next((a for a in row.get('assets') or [] if a.get('name') == 'latest.json'), None)


def carries_app(row):
    tag = row.get('tag_name')
    if row.get('draft') is True or not isinstance(tag, str) or not APP_TAG.match(tag): return False
    return int(tag[1:].split('.')[0]) >= 12 and manifest_asset(row) is not None


def newest(rows, channel):
    ready = [r for r in rows if carries_app(r)]
    if channel != 'beta':
        ready = [r for r in ready if r.get('prerelease') is not True and '-' not in r['tag_name']]
    return max(ready, key=lambda r: version_key(r['tag_name'][1:]), default=None)


def candidate_row(repo, folder, version):
    """The staged release as GitHub will list it once published, with its manifest inline."""
    folder = Path(folder)
    manifest = json.loads((folder / 'latest.json').read_text())
    if manifest.get('version') != version: raise ValueError('Candidate latest.json names another version')
    if not isinstance(manifest.get('notes'), str) or not manifest['notes'].strip(): raise ValueError('Candidate latest.json carries no notes')
    assets = [{'name': f.name, 'size': f.stat().st_size,
               'browser_download_url': f'https://github.com/{repo}/releases/download/v{version}/{f.name}'}
              for f in sorted(folder.iterdir()) if f.is_file()]
    return {'tag_name': 'v' + version, 'draft': False, 'prerelease': '-' in version, 'body': manifest['notes'],
            'published_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'assets': assets, 'manifest': manifest}


def manifest_of(row, token):
    if 'manifest' not in row:
        body, _ = github(manifest_asset(row)['url'], token, 'application/octet-stream')
        row['manifest'] = json.loads(body)
    return row['manifest']


def release_date(row, token):
    """The one date of a release: its manifest's from version 16 on, else when GitHub published it."""
    date = row.get('published_at')
    if carries_app(row) and int(row['tag_name'][1:].split('.')[0]) >= DATED_BY_MANIFEST:
        date = re.sub(r'\.\d+Z$', 'Z', manifest_of(row, token).get('pub_date') or '')
        if not PUBLISHED.match(date): raise ValueError(row['tag_name'] + ' carries no release date')
    return date if isinstance(date, str) and PUBLISHED.match(date) else None


def latest_feed(row, token):
    notes = clean_notes(row.get('body'))
    return {**manifest_of(row, token), **({'notes': notes} if notes is not None else {})}


def downloads_feed(row, token):
    version = row['tag_name'][1:]
    by_name = {a.get('name'): a for a in row.get('assets') or []}
    packages = [{'id': pid, 'name': name, 'url': by_name[name]['browser_download_url'], 'size': by_name[name]['size']}
                for pid, tail in PACKAGES for name in [f'QualityLayer-{version}-{tail}'] if name in by_name]
    return {'version': version, 'published': release_date(row, token), 'packages': packages}


def page_name(page):
    return 'releases.json' if page == 1 else f'releases-{page}.json'


def releases_feed(rows, token):
    """The changelog's pages, newest first: releases.json, releases-2.json, ... each naming the next."""
    versions = [(r, r['tag_name'][1:]) for r in rows if r.get('draft') is not True and isinstance(r.get('tag_name'), str) and ANY_TAG.match(r['tag_name'])]
    dates = {v: date for r, v in versions if (date := release_date(r, token))}
    notes = [{'version': v, 'label': f'{v} (Pilot Shell)' if int(v.split('.')[0]) < 12 else v, 'notes': clean_notes(r['body'])}
             for r, v in versions if clean_notes(r.get('body'))]
    notes.sort(key=lambda n: version_key(n['version']), reverse=True)
    chunks = [notes[i:i + SHOWN_NOTES] for i in range(0, len(notes), SHOWN_NOTES)] or [[]]
    return [{'releases': {n['version']: dates[n['version']] for n in chunk if n['version'] in dates}, 'notes': chunk,
             'nextPage': page + 1 if page < len(chunks) else None}
            for page, chunk in enumerate(chunks, 1)]


def write(folder, name, value):
    target = Path(folder) / name
    target.write_text(json.dumps(value, separators=(',', ':')) + '\n')
    print(f'{target}: {value.get("version", str(len(value.get("notes", []))) + " notes")}')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', required=True)
    ap.add_argument('--repo', default='maxritter/qualitylayer')
    ap.add_argument('--candidate-dir')
    ap.add_argument('--candidate-version')
    ap.add_argument('--releases-json')
    args = ap.parse_args()
    if bool(args.candidate_dir) != bool(args.candidate_version): ap.error('--candidate-dir and --candidate-version go together')
    token = os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN') or ''
    rows = [r for r in release_list(args.repo, token, args.releases_json)
            if not (args.candidate_version and r.get('tag_name') == 'v' + args.candidate_version)]
    if args.candidate_dir: rows.append(candidate_row(args.repo, args.candidate_dir, args.candidate_version))
    stable, beta = newest(rows, 'stable'), newest(rows, 'beta')
    if stable is None or beta is None: raise ValueError('No published App release qualifies for the update feeds')
    Path(args.out).mkdir(parents=True, exist_ok=True)
    write(args.out, 'latest.json', latest_feed(stable, token))
    write(args.out, 'latest-beta.json', latest_feed(beta, token))
    write(args.out, 'downloads.json', downloads_feed(stable, token))
    for old in Path(args.out).glob('releases-*.json'): old.unlink()
    for page, value in enumerate(releases_feed(rows, token), 1): write(args.out, page_name(page), value)
    return 0


if __name__ == '__main__':
    try: sys.exit(main())
    except (ValueError, OSError, KeyError, StopIteration) as e: print(f'write-app-feeds: {e}', file=sys.stderr); sys.exit(1)
