"""What the source guard reads from git: raw blobs, commits, trees and the index, without the key."""
import os, subprocess

HEADER = b'\0GITCRYPT\0'


def git(*args, allow=False):
    p = subprocess.run(['git', '--no-optional-locks', *args], capture_output=True)
    if p.returncode and not allow: raise RuntimeError('git ' + args[0] + ' failed')
    return p


def blob_text(spec):
    p = git('cat-file', 'blob', spec, allow=True)
    return p.stdout.decode('utf8', 'replace') if p.returncode == 0 else ''


def parents(rev):
    p = git('rev-parse', rev + '^@', allow=True)
    return p.stdout.decode().split() if p.returncode == 0 else []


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
