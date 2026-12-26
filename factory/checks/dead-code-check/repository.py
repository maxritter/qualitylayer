"""What git and the working tree say: file texts and the files a change touched."""
import os
import subprocess

from check_result import emit

MAX_BYTES = 1024 * 1024


def git(worktree, *args):
    try:
        res = subprocess.run(["git", *args], cwd=worktree, capture_output=True, text=True)
    except OSError:
        return 127, ""
    return res.returncode, res.stdout


def read(path):
    try:
        if os.path.getsize(path) > MAX_BYTES:
            return None
        with open(path, encoding="utf-8") as fh:
            return fh.read()
    except (OSError, UnicodeDecodeError):
        return None


def changed_files(worktree, since, exts):
    """(changed, added) files of these types; untracked files count as added."""
    code, diff = git(worktree, "diff", "--name-status", "--diff-filter=ACMR", since)
    code2, untracked = git(worktree, "ls-files", "--others", "--exclude-standard")
    if code != 0 or code2 != 0:
        emit("unavailable", f"git could not diff against {since}: fetch the base, then retry.")
    added = {path for path in untracked.splitlines() if path.endswith(exts)}
    changed = set(added)
    for row in diff.splitlines():
        status, _, paths = row.partition("\t")
        path = paths.split("\t")[-1]
        if path.endswith(exts):
            changed.add(path)
            if status.startswith("A"):
                added.add(path)
    return changed, added
