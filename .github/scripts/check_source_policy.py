#!/usr/bin/env python3
"""Source guard: what may be committed to and pushed from this public repository.

- A path on .github/private-paths.txt is refused in any form, encrypted or not.
- A file in a private folder (.github/private-folders.txt and PRIVATE_FOLDERS in
  source_policy_lists.py) must be git-crypt ciphertext, whatever .gitattributes says about it. A
  link or submodule there is refused.
- A file anywhere else must not be ciphertext.
- A licence file must not carry the Functional Source License.

Deletions always pass. Reads raw blobs only: it needs neither the key nor git-crypt, and prints
paths, never contents.

  check_source_policy.py --staged | --tree <ref> | --range <rev-range> | --self-test
  check_source_policy.py --push <object> --remote <name>   every commit and blob the remote lacks
"""
import argparse, json, re, subprocess, sys
from collections import namedtuple

from source_policy_git import Blobs, git, index_entries, nul, parents, tree_entries
from source_policy_lists import FOLDERS, LIST, PRIVATE_FOLDERS, matches, patterns_of

REGULAR = ('100644', '100755')
LICENCE_FILE = re.compile(r'(^|/)(licen[cs]e|copying)([.-][^/]*)?$', re.I)
REFUSED_LICENCE = re.compile(rb'functional\s+source\s+license|\bFSL-1', re.I)
# The patterns that apply to a scanned tree: listed paths, and private folders.
Rules = namedtuple('Rules', 'listed folders')


def refusal(path, entry, rules, reader):
    """Why an entry (mode, oid) may not be in the repository, or None."""
    mode, oid = entry
    if matches(path, rules.listed): return 'private-path-tracked'
    private = matches(path, rules.folders)
    if mode not in REGULAR: return 'private-folder-not-a-file' if private else None
    licence = LICENCE_FILE.search(path) is not None
    encrypted, content = reader.read(oid, whole=licence and not private)
    if private: return None if encrypted else 'private-folder-plaintext'
    if encrypted: return 'ciphertext-outside-private-folders'
    return 'refused-licence' if licence and REFUSED_LICENCE.search(content) else None


def scan(label, entries, changed, specs, seen=None):
    """entries: path -> (mode, oid) of the scanned tree; changed: the paths to check;
    specs: the trees whose lists apply; seen: collects the checked object ids."""
    rules = Rules(patterns_of(LIST, specs), set(PRIVATE_FOLDERS) | patterns_of(FOLDERS, specs))
    failures, reader = [], Blobs()
    try:
        for path in sorted(p for p in changed if p in entries):
            if seen is not None: seen.add(entries[path][1])
            reason = refusal(path, entries[path], rules, reader)
            if reason: failures.append({'path': path, 'reason': reason})
    finally:
        reader.close()
    return {'scope': label, 'checked': len(changed), 'failures': failures}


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


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument('--staged', action='store_true'); group.add_argument('--range'); group.add_argument('--tree'); group.add_argument('--push'); group.add_argument('--self-test', action='store_true')
    ap.add_argument('--remote', default='origin')
    args = ap.parse_args()
    if args.self_test:
        from source_policy_self_test import self_test
        return self_test()
    reports = run(args)
    result = {'ok': all(not r['failures'] for r in reports), 'reports': reports}
    print(json.dumps(result))
    for report in reports:
        for failure in report['failures']: print('source guard: ' + failure['path'] + ' (' + failure['reason'] + ')', file=sys.stderr)
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    try: sys.exit(main())
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as e: print(json.dumps({'ok': False, 'error': str(e)})); print('source guard: ' + str(e), file=sys.stderr); sys.exit(2)
