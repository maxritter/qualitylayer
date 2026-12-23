#!/usr/bin/env python3
"""Source guard: what may be committed to and pushed from this public repository.

- A path on .github/private-paths.txt is refused in any form, encrypted or not.
- A file in a private folder (.github/private-folders.txt and PRIVATE_FOLDERS below) must be
  git-crypt ciphertext, whatever .gitattributes says about it. A link or submodule there is refused.
- A file anywhere else must not be ciphertext.
- A licence file must not carry the Functional Source License.

Deletions always pass. Reads raw blobs only: it needs neither the key nor git-crypt, and prints
paths, never contents.

  check_source_policy.py --staged | --tree <ref> | --range <rev-range> | --self-test
  check_source_policy.py --push <object> --remote <name>   every commit and blob the remote lacks
"""
import argparse, fnmatch, json, os, re, shutil, subprocess, sys, tempfile

LIST = '.github/private-paths.txt'
FOLDERS = '.github/private-folders.txt'
# The same folders as the file, so that emptying or deleting it opens nothing.
PRIVATE_FOLDERS = (
    'qualitylayer/src/core/licence/**',
    'qualitylayer/src/core/engine/**',
    'qualitylayer/scripts/build/**',
    'qualitylayer/tests/private/**',
    'docs/site/api/**',
    'docs/site/scripts/**',
    'docs/site/workers/**',
    'qualitylayer/scripts/backend-preparation/**',
    '.github/private-workflows/**',
)
HEADER = b'\0GITCRYPT\0'
NEVER_LISTED = {LIST, FOLDERS, '.gitattributes'}
REGULAR = ('100644', '100755')
LICENCE_FILE = re.compile(r'(^|/)(licen[cs]e|copying)([.-][^/]*)?$', re.I)
REFUSED_LICENCE = re.compile(rb'functional\s+source\s+license|\bFSL-1', re.I)


def git(*args, allow=False):
    p = subprocess.run(['git', '--no-optional-locks', *args], capture_output=True)
    if p.returncode and not allow: raise RuntimeError('git ' + args[0] + ' failed')
    return p


def blob_text(spec):
    p = git('cat-file', 'blob', spec, allow=True)
    return p.stdout.decode('utf8', 'replace') if p.returncode == 0 else ''


def list_patterns(text):
    return [line.strip() for line in text.splitlines() if line.strip() and not line.lstrip().startswith('#')]


def parents(rev):
    p = git('rev-parse', rev + '^@', allow=True)
    return p.stdout.decode().split() if p.returncode == 0 else []


def patterns_of(name, specs):
    # Every given tree's list and the working copy's: a commit that drops a line and adds the file
    # it protected never opens the path.
    texts = [blob_text(spec + name) for spec in specs]
    top = git('rev-parse', '--show-toplevel', allow=True).stdout.decode().strip()
    if top and os.path.isfile(os.path.join(top, name)):
        with open(os.path.join(top, name), encoding='utf8') as f: texts.append(f.read())
    return {pattern for text in texts for pattern in list_patterns(text)}


def matches(path, patterns):
    # Case does not separate a file from its folder on macOS and Windows, so it does not here.
    if path in NEVER_LISTED: return False
    path = path.lower()
    for pattern in patterns:
        pattern = pattern.lstrip('/').lower()
        # The folder's own name too: a link in its place would carry the files elsewhere.
        if pattern.endswith('/**') and (path + '/').startswith(pattern[:-2]): return True
        for form in {pattern, pattern.replace('/**/', '/')}:
            if fnmatch.fnmatchcase(path, form.replace('**', '*')): return True
    return False


class Blobs:
    def __init__(self): self.p = subprocess.Popen(['git', '--no-optional-locks', 'cat-file', '--batch'], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    def read(self, oid, whole=False):
        """(is ciphertext, content when asked for the whole blob)"""
        self.p.stdin.write((oid + '\n').encode()); self.p.stdin.flush()
        row = self.p.stdout.readline().decode().split()
        if len(row) != 3 or row[1] != 'blob': raise RuntimeError('Unreadable blob')
        size = int(row[2]); kept = self.p.stdout.read(size if whole else min(size, len(HEADER))); rest = size - len(kept)
        while rest:
            part = self.p.stdout.read(min(65536, rest))
            if not part: raise RuntimeError('Truncated blob')
            rest -= len(part)
        self.p.stdout.read(1)
        return kept.startswith(HEADER), kept
    def close(self): self.p.stdin.close(); self.p.wait(timeout=10)


def refusal(path, mode, oid, listed, folders, reader):
    """Why an entry may not be in the repository, or None."""
    if matches(path, listed): return 'private-path-tracked'
    private = matches(path, folders)
    if mode not in REGULAR: return 'private-folder-not-a-file' if private else None
    licence = LICENCE_FILE.search(path) is not None
    encrypted, content = reader.read(oid, whole=licence and not private)
    if private: return None if encrypted else 'private-folder-plaintext'
    if encrypted: return 'ciphertext-outside-private-folders'
    return 'refused-licence' if licence and REFUSED_LICENCE.search(content) else None


def scan(label, entries, changed, specs, seen=None):
    """entries: path -> (mode, oid) of the scanned tree; changed: the paths to check;
    specs: the trees whose lists apply; seen: collects the checked object ids."""
    listed = patterns_of(LIST, specs)
    folders = set(PRIVATE_FOLDERS) | patterns_of(FOLDERS, specs)
    failures, reader = [], Blobs()
    try:
        for path in sorted(p for p in changed if p in entries):
            mode, oid = entries[path]
            if seen is not None: seen.add(oid)
            reason = refusal(path, mode, oid, listed, folders, reader)
            if reason: failures.append({'path': path, 'reason': reason})
    finally:
        reader.close()
    return {'scope': label, 'checked': len(changed), 'failures': failures}


def nul(args):
    return [os.fsdecode(p) for p in git(*args).stdout.split(b'\0') if p]


def tree_entries(ref):
    out = {}
    for record in nul(['ls-tree', '-r', '-z', ref]):
        meta, path = record.split('\t', 1); mode, _, oid = meta.split()
        out[path] = (mode, oid)
    return out


def index_entries():
    out = {}
    for record in nul(['ls-files', '--stage', '-z']):
        meta, path = record.split('\t', 1); mode, oid, stage = meta.split()
        if stage != '0': raise RuntimeError('Unmerged index')
        out[path] = (mode, oid)
    return out


def scan_commits(commits, tip, seen=None):
    reports = []
    for commit in commits:
        # T: a file turned into a link is a change too.
        changed = nul(['diff-tree', '--root', '-m', '-r', '--no-commit-id', '--no-renames', '--name-only', '--diff-filter=AMT', '-z', commit])
        specs = [commit + ':', tip + ':', *(parent + ':' for parent in parents(commit))]
        reports.append(scan(commit, tree_entries(commit), changed, specs, seen))
    return reports


def scan_push(target, remote):
    """Everything a push of this object would add to the remote."""
    kind, oid = git('cat-file', '-t', target).stdout.decode().strip(), git('rev-parse', '--verify', target).stdout.decode().strip()
    while kind == 'tag':
        head = git('cat-file', 'tag', oid).stdout.decode('utf8', 'replace').split('\n')
        oid, kind = head[0].split()[1], head[1].split()[1]
    if kind != 'commit':
        return [{'scope': target, 'checked': 0, 'failures': [{'path': target, 'reason': 'not-a-commit'}]}]
    new = ['--not', '--remotes=' + remote]
    seen = set()
    reports = scan_commits(git('rev-list', '--reverse', '--topo-order', oid, *new).stdout.decode().split(), oid, seen)
    # Each new blob was checked under a path; one that was not has no reviewed place in a commit.
    names = [line.split(' ', 1) for line in git('rev-list', '--objects', oid, *new).stdout.decode('utf8', 'replace').splitlines()]
    kinds = subprocess.run(['git', 'cat-file', '--batch-check=%(objecttype) %(objectname)'], input='\n'.join(n[0] for n in names).encode(), capture_output=True, check=True).stdout.decode().splitlines()
    blobs = {row.split()[1] for row in kinds if row.startswith('blob ')}
    stray = [{'path': (n[1] if len(n) > 1 else n[0]), 'reason': 'unchecked-object'} for n in names if n[0] in blobs - seen]
    if stray: reports.append({'scope': 'objects', 'checked': len(blobs), 'failures': stray})
    return reports


def run(args):
    if args.staged:
        head = git('rev-parse', '--verify', '-q', 'HEAD', allow=True).returncode == 0
        base = 'HEAD' if head else git('hash-object', '-t', 'tree', '--stdin').stdout.decode().strip()
        changed = nul(['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=AMT', '-z', base])
        return [scan('staged', index_entries(), changed, [':', *(['HEAD:'] if head else [])])]
    if args.tree:
        entries = tree_entries(args.tree)
        return [scan(args.tree, entries, list(entries), [args.tree + ':', *(p + ':' for p in parents(args.tree))])]
    if args.push: return scan_push(args.push, args.remote)
    commits = git('rev-list', '--reverse', args.range).stdout.decode().split()
    return scan_commits(commits, commits[-1]) if commits else []


def self_test():
    """A scratch repository with a remote; the remote never receives anything refused."""
    root = tempfile.mkdtemp(prefix='ql-source-guard-')
    env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
    env.update(HOME=root, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)
    repo = os.path.join(root, 'repo')
    cipher = HEADER + b'cipher'
    results = []

    def sh(*a): return subprocess.run(['git', *a], cwd=repo, env=env, check=True, capture_output=True).stdout.decode().strip()
    def put(path, data):
        full = os.path.join(repo, path); os.makedirs(os.path.dirname(full), exist_ok=True)
        if os.path.islink(full): os.remove(full)
        with open(full, 'wb') as f: f.write(data)
    def commit(message): sh('add', '-A'); sh('commit', '-q', '--no-verify', '-m', message)
    def guard(*a):
        p = subprocess.run([sys.executable, os.path.abspath(__file__), *a], cwd=repo, env=env, capture_output=True)
        return p.returncode, p.stdout.decode()
    def expect(name, result, code, *wanted):
        ok = result[0] == code and all(text in result[1] for text in wanted)
        print(('ok    ' if ok else 'FAIL  ') + name + ('' if ok else ': ' + result[1][:300]))
        results.append(ok)
    def push(tip='HEAD'): return guard('--push', tip, '--remote', 'origin')
    def back(): sh('reset', '-q', '--hard', 'origin/main')

    try:
        os.makedirs(repo)
        sh('init', '-q', '-b', 'main'); sh('config', 'user.email', 'guard@example.invalid'); sh('config', 'user.name', 'Guard')
        put(LIST, b'docs/video/**\ndocs/plans/**\nAGENTS.md\n')
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'private-folders.txt'), 'rb') as f: folders = f.read()
        put(FOLDERS, folders)
        put('.gitattributes', b'* text=auto\n')
        put('README.md', b'public\n'); put('LICENSE', b'Commercial source-available licence\n')
        put('docs/site/api/billing.ts', cipher)
        commit('base')
        sh('update-ref', 'refs/remotes/origin/main', 'HEAD')
        expect('the script and the file name the same folders', (0, ' '.join(sorted(list_patterns(folders.decode())))), 0, ' '.join(sorted(PRIVATE_FOLDERS)))
        expect('a clean tree passes', guard('--tree', 'HEAD'), 0)

        # Private folders need ciphertext although no .gitattributes line asks for it.
        for folder in PRIVATE_FOLDERS:
            put(folder.replace('**', 'deep/file.ts'), b'export {}\n'); sh('add', '-A')
            expect('plaintext in ' + folder + ' is refused', guard('--staged'), 1, 'private-folder-plaintext')
            put(folder.replace('**', 'deep/file.ts'), cipher); sh('add', '-A')
            expect('ciphertext in ' + folder + ' passes', guard('--staged'), 0)
            back()
        put('qualitylayer/src/main.ts', cipher); sh('add', '-A')
        expect('ciphertext outside the private folders is refused', guard('--staged'), 1, 'ciphertext-outside-private-folders')
        back()
        put('Docs/Site/API/leak.ts', b'export {}\n'); sh('add', '-A')
        expect('another spelling of a private folder is refused', guard('--staged'), 1, 'private-folder-plaintext')
        sh('rm', '-rfq', '--cached', '.'); sh('reset', '-q', '--hard', 'origin/main')

        # Listed paths never enter, encrypted or not.
        for name, data in (('plain', b'# plan\n'), ('encrypted', cipher)):
            put('docs/plans/plan.md', data); sh('add', '-A')
            expect('a listed path is refused ' + name, guard('--staged'), 1, 'private-path-tracked')
            back()
        put('AGENTS.md', b'# rules\n'); sh('add', '-A')
        expect('a listed file at the root is refused', guard('--staged'), 1, 'AGENTS.md')
        back()
        put('docs/plans/a.md', b'# plan\n'); commit('leak'); sh('rm', '-q', 'docs/plans/a.md')
        expect('removing a listed path passes', guard('--staged'), 0)
        back()

        # Removing the lists opens nothing.
        sh('rm', '-q', FOLDERS); put('docs/site/api/open.ts', b'export {}\n'); sh('add', '-A')
        expect('deleting the folder list does not open a folder', guard('--staged'), 1, 'docs/site/api/open.ts')
        commit('drop list')
        expect('nor for the push', push(), 1, 'docs/site/api/open.ts')
        back()
        put(LIST, b'docs/video/**\n'); put('docs/plans/again.md', b'# plan\n'); commit('drop line and leak')
        expect('dropping a listed line in the same commit does not open the path', push(), 1, 'docs/plans/again.md')
        back()
        # A folder that becomes private at the tip counts for every pushed commit.
        put('lib/secret.ts', b'export {}\n'); commit('early'); put(FOLDERS, folders + b'lib/**\n'); put('lib/secret.ts', cipher); commit('late rule')
        expect('the tip\'s folder list applies to the commits before it', push(), 1, 'lib/secret.ts')
        back()

        # Every pushed commit counts, not only the last.
        put('docs/site/api/leak.ts', b'export {}\n'); commit('leak'); sh('rm', '-q', 'docs/site/api/leak.ts'); commit('hide'); put('notes.md', b'open\n'); commit('more')
        expect('the tip alone looks clean', guard('--tree', 'HEAD'), 0)
        expect('a bad blob in the middle of a range is refused', push(), 1, 'docs/site/api/leak.ts')
        expect('the range form refuses it too', guard('--range', 'origin/main..HEAD'), 1, 'docs/site/api/leak.ts')
        bad = sh('rev-parse', 'HEAD~2'); back()
        sh('tag', 'light', bad); sh('tag', '-a', '-m', 'v', 'heavy', bad); sh('tag', '-a', '-m', 'v', 'nested', 'heavy')
        for tag in ('light', 'heavy', 'nested'):
            expect('a bad blob under a ' + tag + ' tag is refused', push('refs/tags/' + tag), 1, 'docs/site/api/leak.ts')
        sh('tag', '-a', '-m', 'v', 'blob', sh('rev-parse', bad + ':docs/site/api/leak.ts'))
        expect('a tag on a bare blob is refused', push('refs/tags/blob'), 1, 'not-a-commit')
        # A leak that only a merge commit carries.
        sh('checkout', '-q', '-b', 'side'); put('side.md', b'side\n'); commit('side'); sh('checkout', '-q', 'main'); put('main.md', b'main\n'); commit('main')
        sh('merge', '-q', '--no-commit', '--no-ff', 'side'); put('docs/site/workers/w.js', b'leak\n'); commit('merge')
        expect('a bad blob added by a merge is refused', push(), 1, 'docs/site/workers/w.js')
        back()

        # Links.
        os.symlink('../../../README.md', os.path.join(repo, 'docs/site/api/link.ts')); sh('add', '-A')
        expect('a link inside a private folder is refused', guard('--staged'), 1, 'private-folder-not-a-file')
        sh('rm', '-q', '--cached', 'docs/site/api/link.ts'); os.remove(os.path.join(repo, 'docs/site/api/link.ts'))
        os.remove(os.path.join(repo, 'docs/site/api/billing.ts')); os.symlink('../../../README.md', os.path.join(repo, 'docs/site/api/billing.ts')); commit('retype')
        expect('a private file turned into a link is refused', push(), 1, 'docs/site/api/billing.ts')
        back()
        shutil.rmtree(os.path.join(repo, 'docs/site/api')); os.symlink('../../lib', os.path.join(repo, 'docs/site/api')); commit('folder link')
        expect('a private folder replaced by a link is refused', push(), 1, 'private-folder-not-a-file')
        os.remove(os.path.join(repo, 'docs/site/api')); back()

        # The licence.
        put('LICENSE', b'# Functional Source License, Version 1.1, ALv2 Future License\n'); commit('fsl'); put('LICENSE', b'Commercial\n'); commit('back')
        expect('a Functional Source License in between is refused', push(), 1, 'refused-licence')
        back()
        put('README.md', b'Not under the Functional Source License.\n'); put('docs/site/api/billing.ts', cipher + b'2'); commit('fine')
        expect('words elsewhere and new ciphertext pass', push(), 0)
        expect('nothing new passes', push('origin/main'), 0)
        return 0 if all(results) else 1
    finally:
        shutil.rmtree(root, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument('--staged', action='store_true'); group.add_argument('--range'); group.add_argument('--tree'); group.add_argument('--push'); group.add_argument('--self-test', action='store_true')
    ap.add_argument('--remote', default='origin')
    args = ap.parse_args()
    if args.self_test: return self_test()
    reports = run(args)
    result = {'ok': all(not r['failures'] for r in reports), 'reports': reports}
    print(json.dumps(result))
    for report in reports:
        for failure in report['failures']: print('source guard: ' + failure['path'] + ' (' + failure['reason'] + ')', file=sys.stderr)
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    try: sys.exit(main())
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as e: print(json.dumps({'ok': False, 'error': str(e)})); print('source guard: ' + str(e), file=sys.stderr); sys.exit(2)
