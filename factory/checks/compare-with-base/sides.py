"""The code before and after the change, each in a temporary checkout of its own."""
import os
import shutil
import subprocess
import tempfile
import time

from check_result import CannotCompare


def git(cwd, *args):
    """What git prints, or None when it fails; a caller that reads it treats None as no answer, never as empty."""
    # A repository's own checkout hooks belong to the person's checkout, not to these two.
    res = subprocess.run(["git", "-c", f"core.hooksPath={os.devnull}", *args], cwd=cwd, capture_output=True, encoding="utf-8", errors="surrogateescape")
    return res.stdout if res.returncode == 0 else None


def changed_files(worktree, since):
    """Tracked changes since `since` plus untracked files."""
    if git(worktree, "rev-parse", "--verify", "--quiet", f"{since}^{{commit}}") is None:
        raise CannotCompare(f"git has no commit {since} to compare with: fetch the base, then retry.")
    names = set()
    for args in (["diff", "--name-only", "--no-renames", "-z", since, "--"], ["ls-files", "--others", "--exclude-standard", "-z"]):
        out = git(worktree, *args)
        if out is None:
            raise CannotCompare(f"Git could not list what changed (git {args[0]} failed), so nothing was compared.")
        names.update(name for name in out.split("\0") if name and not name.startswith(".qualitylayer/"))
    return sorted(names)


def copy_over(source, target, names):
    """Bring the named files to the state they have in `source`, a deleted one included."""
    for name in names:
        here, there = os.path.join(source, name), os.path.join(target, name)
        # A folder may have been a link in the other version: nothing is written or removed through it.
        if os.path.commonpath([target, os.path.realpath(os.path.dirname(there))]) != target:
            raise CannotCompare(f"`{name}` leads out of the checkout through a link.")
        if os.path.isdir(there) and not os.path.islink(there):
            shutil.rmtree(there)
        elif os.path.lexists(there):
            os.remove(there)
        if not os.path.lexists(here):
            continue
        os.makedirs(os.path.dirname(there), exist_ok=True)
        if os.path.isdir(here) and not os.path.islink(here):
            shutil.copytree(here, there, symlinks=True)
        else:
            shutil.copy2(here, there, follow_symlinks=False)


class Side:
    def __init__(self, label, root, worktree):
        self.label = label
        self.root = root
        self.env = {**os.environ, "QL_WORKTREE": worktree}

    def run(self, command):
        """(exit code, stdout, last lines of both streams, seconds)"""
        # The commands come from the person's own repository, as its test command does, and need a shell for `&&`.
        start = time.perf_counter()
        res = subprocess.run(command, shell=True, cwd=self.root, env=self.env, stdin=subprocess.DEVNULL, capture_output=True)
        seconds = time.perf_counter() - start
        tail = (res.stdout[-4000:] + res.stderr[-4000:]).decode("utf-8", "replace").strip().splitlines()[-8:]
        # The folder's own name in the output is no difference between the two.
        return res.returncode, res.stdout.replace(self.root.encode(), b"."), "\n".join(tail)[:1200], seconds


class Sides:
    """Both sides, set up the same way; the folders are gone afterwards, whatever happened."""

    def __init__(self, worktree, base, shared):
        self.worktree, self.base, self.shared = worktree, base, shared
        self.folder = None

    def __enter__(self):
        self.folder = os.path.realpath(tempfile.mkdtemp(prefix="ql-compare-"))
        try:
            old, new = self._checkout("old", self.base), self._checkout("new", "HEAD")
            copy_over(self.worktree, new.root, changed_files(self.worktree, "HEAD"))
            # Both get them: the new side has no file that Git ignores either.
            for side in (old, new):
                copy_over(self.worktree, side.root, self.shared)
        except BaseException:
            self.__exit__()
            raise
        return old, new

    def _checkout(self, label, revision):
        root = os.path.join(self.folder, label)
        if git(self.worktree, "worktree", "add", "--quiet", "--detach", root, revision) is None:
            raise CannotCompare(f"The {label} code could not be checked out at {revision}.")
        return Side(label, root, self.worktree)

    def __exit__(self, *_):
        shutil.rmtree(self.folder, ignore_errors=True)
        for label in ("old", "new"):
            # Twice, because Git locks a checkout it was stopped in the middle of making.
            git(self.worktree, "worktree", "remove", "--force", "--force", os.path.join(self.folder, label))
