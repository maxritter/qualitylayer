#!/usr/bin/env python3
"""Keyless raw-blob protection: exact reviewed public bytes, independently private paths."""
import argparse, fnmatch, hashlib, json, os, re, subprocess, sys
POLICY = '.github/scripts/public-source-policy.json'
HEADER = b'\0GITCRYPT\0'
HEX_40 = re.compile(r'[0-9a-f]{40}')
HEX_64 = re.compile(r'[0-9a-f]{64}')
PUBLIC_LICENCE = {'qualitylayer/src/core/licence/address-policy.ts', 'qualitylayer/src/core/licence/mask.ts', 'qualitylayer/src/core/licence/workflow.ts'}
LEGACY_METADATA = {'qualitylayer/package.json', 'qualitylayer/bun.lock', 'qualitylayer/tsconfig.json', 'qualitylayer/biome.json'}
PRIVATE_EXACT = {'.github/hooks/commit-msg', '.github/hooks/pre-commit', '.github/hooks/pre-push', '.github/scripts/verify-promotion-source.sh', '.github/workflows/scripts/verify-authenticode.ps1', '.github/workflows/scripts/windows-sign.ps1', 'docs/agents/models.md', 'docs/agents/operations.md', 'docs/agents/release.md', 'docs/agents/reviews/12.2-public-feedback.json', 'docs/agents/verification.md', 'docs/plans/2026-11-10-local-first-qualitylayer/r2-resource-manifest.md', 'docs/plans/2026-11-10-machines-in-the-app/agents/06-verify.md', 'docs/site/scripts/build-deploy.sh', 'docs/site/scripts/capture-evidence.mjs', 'docs/site/scripts/capture-publish.mjs', 'docs/site/scripts/capture-scenes.mjs', 'docs/site/scripts/capture-source.mjs', 'docs/site/scripts/capture-source.test.mjs', 'docs/site/scripts/check-billing.mjs', 'docs/site/scripts/check-captures.mjs', 'docs/site/scripts/check-captures.test.mjs', 'docs/site/scripts/compile-shared-api.mjs', 'docs/site/scripts/indexnow-submit.mjs', 'docs/site/scripts/record-showcase.mjs', 'docs/site/scripts/test-billing.mjs', 'docs/site/vercel-build-check.sh', 'docs/site/vercel-config.test.ts'}
PRIVATE_PREFIXES = ('qualitylayer/src/core/licence/', 'qualitylayer/src/commercial/licensing/', 'docs/site/api/', 'docs/site/workers/', 'docs/video/', '.github/private-workflows/', 'qualitylayer/artifacts/collaboration-data-model/', 'qualitylayer/scripts/backend-preparation/', 'qualitylayer/tests/backend-preparation/')
GUARDED_PREFIXES = ('qualitylayer/', 'docs/site/api/', 'docs/site/scripts/', 'docs/site/workers/', 'docs/video/')
# Open components: every blob is plaintext, a regular file of a listed type, and named with its hash in the index.
# The index is the one path of this root in publicFiles, so the reviewed policy pins the whole tree through it.
# The root sits inside the guarded qualitylayer/ tree: only this exact root is classified by the open checks below,
# and its effective attributes (last match wins) must switch git-crypt off. Every other qualitylayer/ path stays private.
OPEN_ROOT = 'qualitylayer/factory/'
OPEN_INDEX = OPEN_ROOT + 'index.json'
# Trees before the move kept the catalog at the repository root. The reviewed policy of the scanned tree picks the root.
LEGACY_OPEN_ROOT = 'factory-components/'
LEGACY_OPEN_INDEX = LEGACY_OPEN_ROOT + 'index.json'
OPEN_SUFFIXES = ('.yaml', '.yml', '.md', '.json', '.html', '.css', '.js', '.mjs', '.py', '.sh', '.sql', '.txt')
OPEN_NAMES = {'LICENSE', 'NOTICE', 'COMMIT'}
OPEN_MAX_BYTES = 1024 * 1024

def require(ok, message):
    if not ok: raise ValueError(message)

def private(path):
    if path in PUBLIC_LICENCE: return False
    return path.startswith(PRIVATE_PREFIXES) or path in PRIVATE_EXACT or path == 'qualitylayer/app/src-tauri/build.rs'

def safe(path):
    if not isinstance(path, str) or not path: return False
    return '\\' not in path and '\0' not in path and all(p not in ('', '.', '..') for p in path.split('/'))

def digest(value):
    return isinstance(value, str) and bool(HEX_64.fullmatch(value))

def git(*args, data=None, allow=False):
    p = subprocess.run(['git', '--no-optional-locks', *args], input=data, capture_output=True)
    if p.returncode and not allow: raise RuntimeError('Git metadata operation failed')
    return p

def no_duplicates(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), 'Duplicate policy field')
    return result

def read_policy(spec):
    p = git('cat-file', 'blob', spec, allow=True)
    if p.returncode: return None
    require(len(p.stdout) <= 4 * 1024 * 1024, 'Policy byte limit')
    data = json.loads(p.stdout, object_pairs_hook=no_duplicates)
    require(set(data) == {'schema', 'sourceHead', 'reviewManifestSha256', 'publicFiles'} and data['schema'] == 1, 'Invalid source policy schema')
    head = data['sourceHead']
    require(isinstance(head, str) and bool(HEX_40.fullmatch(head)) and digest(data['reviewManifestSha256']), 'Invalid policy source identity')
    public_files = data['publicFiles']
    require(isinstance(public_files, dict) and len(public_files) <= 20000, 'Invalid public member set')
    for path, sha in public_files.items():
        valid = safe(path) and path != POLICY and not private(path) and digest(sha)
        require(valid, 'Public policy names an invalid/private input: ' + str(path))
        for root, index in ((OPEN_ROOT, OPEN_INDEX), (LEGACY_OPEN_ROOT, LEGACY_OPEN_INDEX)):
            require(not path.startswith(root) or path == index, 'Open components are pinned through their index: ' + path)
    require(not (OPEN_INDEX in public_files and LEGACY_OPEN_INDEX in public_files), 'Policy pins both open component roots')
    return public_files

def open_root(public, files):
    """The open root of the scanned tree: the current one unless its reviewed policy and tree are still pre-move."""
    legacy = bool(public and LEGACY_OPEN_INDEX in public) or (not (public and OPEN_INDEX in public) and any(p.startswith(LEGACY_OPEN_ROOT) for p in files) and not any(p.startswith(OPEN_ROOT) for p in files))
    return (LEGACY_OPEN_ROOT, LEGACY_OPEN_INDEX) if legacy else (OPEN_ROOT, OPEN_INDEX)

def read_open_index(spec):
    p = git('cat-file', 'blob', spec, allow=True)
    if p.returncode: return None
    require(len(p.stdout) <= OPEN_MAX_BYTES, 'Open index byte limit')
    data = json.loads(p.stdout, object_pairs_hook=no_duplicates)
    listed = data.get('files') if isinstance(data, dict) else None
    require(isinstance(listed, dict) and len(listed) <= 5000, 'Invalid open index')
    for path, sha in listed.items(): require(safe(path) and digest(sha), 'Invalid open index entry: ' + str(path))
    return listed

def tree_files(ref):
    out = {}
    for record in filter(None, git('ls-tree', '-r', '-z', ref).stdout.split(b'\0')):
        meta, path = record.split(b'\t', 1); mode, kind, oid = meta.decode().split()
        out[os.fsdecode(path)] = (mode, kind, oid)
    return out

def index_files():
    out = {}
    for record in filter(None, git('ls-files', '--stage', '-z').stdout.split(b'\0')):
        meta, path = record.split(b'\t', 1); mode, oid, stage = meta.decode().split()
        require(stage == '0', 'Unmerged private index')
        out[os.fsdecode(path)] = (mode, 'blob', oid)
    return out

def attribute_lines(spec):
    raw = git('cat-file', 'blob', spec, allow=True)
    if raw.returncode: return []
    lines = (line.split() for line in raw.stdout.decode('utf8').splitlines())
    return [f for f in lines if f and not f[0].startswith('#')]

def patterns(lines):
    # Every pattern that ever turns git-crypt on. A later reset never removes a path from the private guard.
    return [f[0] for f in lines if 'filter=git-crypt' in f[1:]]

def crypt_rules(lines):
    # (pattern, attribute, on) in file order, for the effective value of filter and diff: the last match wins.
    rules = []
    for f in lines:
        for attr in f[1:]:
            name = attr.lstrip('!-').split('=', 1)[0]
            if name in ('filter', 'diff'): rules.append((f[0], name, attr == name + '=git-crypt'))
    return rules

def attr_match(path, pattern):
    if '/' not in pattern.rstrip('/'): return fnmatch.fnmatchcase(path.rsplit('/', 1)[-1], pattern)
    return fnmatch.fnmatchcase(path, pattern.lstrip('/'))

def effective_crypt(path, rules):
    state = {'filter': False, 'diff': False}
    for pattern, name, on in rules:
        if attr_match(path, pattern): state[name] = on
    return state['filter'] or state['diff']

def guarded(path, globs):
    return private(path) or path.startswith(GUARDED_PREFIXES) or path == 'scripts/cutover.sh' or any(fnmatch.fnmatchcase(path, p) for p in globs)

class Blobs:
    def __init__(self): self.process = subprocess.Popen(['git', '--no-optional-locks', 'cat-file', '--batch'], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    def facts(self, oid):
        self.process.stdin.write((oid + '\n').encode()); self.process.stdin.flush()
        row = self.process.stdout.readline().decode().strip().split()
        require(len(row) == 3 and row[1] == 'blob', 'Unreadable raw blob')
        remaining = int(row[2]); h = hashlib.sha256(); prefix = b''
        while remaining:
            part = self.process.stdout.read(min(65536, remaining))
            require(bool(part), 'Truncated raw blob')
            prefix += part[:max(0, 10 - len(prefix))]
            h.update(part); remaining -= len(part)
        require(self.process.stdout.read(1) == b'\n', 'Invalid raw blob framing')
        return prefix == HEADER, h.hexdigest(), int(row[2])
    def close(self): self.process.stdin.close(); self.process.wait(timeout=10)

def check_entry(reader, path, entry, public):
    mode, kind, oid = entry
    if kind != 'blob' or mode not in ('100644', '100755'):
        return None, {'path': path, 'reason': 'nonregular-guarded-input'}
    encrypted, raw_sha, _ = reader.facts(oid)
    if public is not None and path in public:
        ok = not private(path) and not encrypted and raw_sha == public[path]
        return 'public', None if ok else {'path': path, 'reason': 'public-bytes-not-reviewed-policy'}
    if public is None and path in LEGACY_METADATA and not private(path):
        return None, None
    return 'private', None if encrypted else {'path': path, 'reason': 'private-or-unclassified-plaintext'}

def check_open(reader, path, entry, index, rules, root):
    mode, kind, oid = entry
    name = path.rsplit('/', 1)[-1]
    if kind != 'blob' or mode not in ('100644', '100755'): return 'open-nonregular-file'
    if effective_crypt(path, rules): return 'open-path-has-git-crypt-attribute'
    if name not in OPEN_NAMES and not name.endswith(OPEN_SUFFIXES): return 'open-file-type-not-listed'
    encrypted, raw_sha, size = reader.facts(oid)
    if encrypted: return 'open-blob-is-encrypted'
    if size > OPEN_MAX_BYTES: return 'open-blob-too-large'
    if path != root + 'index.json' and (index is None or index.get(path[len(root):]) != raw_sha): return 'open-bytes-not-in-index'
    return None

def scan_open(reader, files, changed, public, rules, index, root):
    open_index = root + 'index.json'
    present = sorted(p for p in files if p.startswith(root))
    other = LEGACY_OPEN_ROOT if root == OPEN_ROOT else OPEN_ROOT
    failures = [{'path': other, 'reason': 'open-roots-mixed'}] if any(p.startswith(other) for p in files) and present else []
    if not present:
        # A reviewed policy that pins the index needs its root; a deleted catalog must not pass as an empty one.
        if public and open_index in public: failures.append({'path': open_index, 'reason': 'open-root-missing'})
        return 0, failures
    # A changed index, policy or attribute file is checked against every file of the root; otherwise only what changed.
    whole = open_index in changed or POLICY in changed or '.gitattributes' in changed
    targets = present if whole else [p for p in present if p in changed]
    failures += [{'path': p, 'reason': r} for p in targets for r in [check_open(reader, p, files[p], index, rules, root)] if r]
    listed = {root + p for p in (index or {})}
    for path in sorted(listed ^ (set(present) - {open_index})): failures.append({'path': path, 'reason': 'open-index-drift'})
    if public is None or open_index not in public: failures.append({'path': open_index, 'reason': 'open-index-not-in-policy'})
    return len(targets), failures

def is_scannable(path, files, public, globs, root):
    if path not in files or path == POLICY: return False
    # The open root is classified by scan_open alone; its index is also an exact reviewed public file.
    if path.startswith(root) and path != root + 'index.json': return False
    return guarded(path, globs) or bool(public and path in public)

def scan(label, files, changed, public, lines, read_index):
    root, open_index = open_root(public, files)
    globs = patterns(lines); index = read_index(open_index)
    failures = []; counts = {'private': 0, 'public': 0}; reader = Blobs()
    try:
        targets = (p for p in sorted(changed) if is_scannable(p, files, public, globs, root))
        for path in targets:
            bucket, failure = check_entry(reader, path, files[path], public)
            if bucket: counts[bucket] += 1
            if failure: failures.append(failure)
        open_checked, open_failures = scan_open(reader, files, changed, public, crypt_rules(lines), index, root)
        failures.extend(open_failures)
    finally: reader.close()
    return {'scope': label, 'privateChecked': counts['private'], 'publicChecked': counts['public'], 'openChecked': open_checked, 'failures': failures}

def nul_paths(*args):
    return {os.fsdecode(p) for p in git(*args).stdout.split(b'\0') if p}

def scan_ref(ref, whole_tree):
    public = read_policy(ref + ':' + POLICY); files = tree_files(ref)
    changed = set(files) if whole_tree else nul_paths('diff-tree', '--root', '-m', '-r', '--no-commit-id', '--no-renames', '--name-only', '--diff-filter=AMD', '-z', ref)
    return scan(ref, files, changed, public, attribute_lines(ref + ':.gitattributes'), lambda index: read_open_index(ref + ':' + index))

def main():
    ap = argparse.ArgumentParser(); group = ap.add_mutually_exclusive_group(required=True); group.add_argument('--staged', action='store_true'); group.add_argument('--range'); group.add_argument('--tree'); args = ap.parse_args()
    if args.staged:
        changed = nul_paths('diff', '--cached', '--name-only', '--no-renames', '--diff-filter=AMD', '-z', 'HEAD')
        reports = [scan('staged', index_files(), changed, read_policy(':' + POLICY), attribute_lines(':.gitattributes'), lambda index: read_open_index(':' + index))]
    else:
        refs = [args.tree] if args.tree else git('rev-list', '--reverse', args.range).stdout.decode().splitlines()
        reports = [scan_ref(ref, bool(args.tree)) for ref in refs]
    result = {'ok': all(not r['failures'] for r in reports), 'reports': reports}; print(json.dumps(result)); return 0 if result['ok'] else 1
if __name__ == '__main__':
    try: sys.exit(main())
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as e: print(json.dumps({'ok': False, 'error': str(e)})); sys.exit(2)
