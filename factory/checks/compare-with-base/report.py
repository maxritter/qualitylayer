"""Leaves what the comparison saw where the next stage can read it: a passed check tells an agent only that it passed."""
import hashlib
import json
import os
import re

from check_result import CannotCompare

FOLDER = os.path.join(".qualitylayer", "compare")
RESULT = "result.json"
# Names each file a comparison wrote with its digest, so that the next one removes these and nothing else.
WRITTEN = ".comparison.json"
IGNORE, IGNORE_TEXT = ".gitignore", b"*\n"


def _read(path):
    """The bytes of a file, or None for a link, a folder or nothing."""
    if os.path.islink(path) or not os.path.isfile(path):
        return None
    with open(path, "rb") as fh:
        return fh.read()


def _digest(path):
    raw = _read(path)
    return None if raw is None else hashlib.sha256(raw).hexdigest()


def _files(number, name):
    short = f"{number}-{re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')[:40]}"
    return [f"{short}-before.txt", f"{short}-now.txt"]


class Report:
    """The report of the cases that give reasons; the others leave none."""

    def __init__(self, worktree):
        self.folder = os.path.join(worktree, FOLDER)
        self.own = os.path.realpath(self.folder) == self.folder and os.path.isdir(self.folder)
        self.files = {}

    def _path(self, name):
        return os.path.join(self.folder, name)

    def _written(self):
        """The files the last comparison wrote that are still what it wrote, its own list included."""
        try:
            files = json.loads(_read(self._path(WRITTEN)) or b"{}")["files"].items() if self.own else ()
            return [WRITTEN, *(name for name, digest in files if os.path.basename(name) == name and digest
                               and _digest(self._path(name)) == digest)]
        except (OSError, ValueError, KeyError, AttributeError, TypeError):
            return []

    def is_there(self):
        return RESULT in self._written()

    def plan(self, cases):
        """Settles the names, before anything runs or goes: a file somebody else put there is never overwritten."""
        self.files = {number: _files(number, case["name"]) for number, case in enumerate(cases, 1) if case["reasons"] is not None}
        if not self.files or not os.path.lexists(self.folder):
            return
        if not self.own:
            raise CannotCompare(f"{FOLDER} leads elsewhere or is no folder, and the report goes there: move it away, then retry.")
        written = self._written()
        for name in (RESULT, WRITTEN, IGNORE, *(name for pair in self.files.values() for name in pair)):
            if name not in written and os.path.lexists(self._path(name)) and not (name == IGNORE and _read(self._path(name)) == IGNORE_TEXT):
                raise CannotCompare(f"{FOLDER}/{name} was not written by a comparison, or was edited since: move it away, then retry.")

    def clear(self):
        """Removes what the last comparison wrote. The folder goes with it once nothing else is in there."""
        written = self._written()
        if WRITTEN not in written or not os.path.lexists(self._path(WRITTEN)):
            return
        for name in written:
            if name != IGNORE:
                os.remove(self._path(name))
        left = os.listdir(self.folder)
        # Its own ignore file stays as long as somebody else's files are in there.
        if left == [IGNORE] and IGNORE in written:
            os.remove(self._path(IGNORE))
            left = []
        if not left:
            os.rmdir(self.folder)

    def write(self, told):
        """`told` is {number of the case: (report, old output, new output)}."""
        if not told:
            return
        out = {}
        for number, (report, old, new) in told.items():
            report["files"] = self.files[number]
            out.update(zip(report["files"], (old, new)))
        reports = json.dumps([report for report, _, _ in told.values()], indent=2, ensure_ascii=False)
        out[RESULT] = reports.encode("utf-8", "backslashreplace")
        # The folder ignores itself, so it is no part of the change.
        if not os.path.lexists(self._path(IGNORE)):
            out = {IGNORE: IGNORE_TEXT, **out}
        names = {"files": {name: hashlib.sha256(raw).hexdigest() for name, raw in out.items()}}
        try:
            os.makedirs(self.folder, exist_ok=True)
            for name, raw in {WRITTEN: json.dumps(names).encode(), **out}.items():
                with open(self._path(name), "xb") as fh:
                    fh.write(raw)
        except OSError:
            # The verdict does not depend on it.
            return
