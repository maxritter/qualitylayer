"""Leaves what the comparison saw where the next stage can read it: a passed check tells an agent only that it passed."""
import json
import os
import re
import shutil

FOLDER = os.path.join(".qualitylayer", "compare")


def clear_report(worktree):
    """Removes what an earlier run left and names the folder; None when a link leads elsewhere."""
    folder = os.path.join(worktree, FOLDER)
    if os.path.realpath(folder) != os.path.join(os.path.realpath(worktree), FOLDER):
        return None
    shutil.rmtree(folder, ignore_errors=True)
    return folder


def write_report(worktree, cases):
    """`cases` is a list of (report, old output, new output). The folder ignores itself, so it is no part of the change."""
    folder = clear_report(worktree)
    if folder is None or not cases:
        return
    try:
        os.makedirs(folder)
        with open(os.path.join(folder, ".gitignore"), "w", encoding="utf-8") as fh:
            fh.write("*\n")
        for number, (report, old, new) in enumerate(cases, 1):
            name = f"{number}-{re.sub(r'[^a-z0-9]+', '-', report['name'].lower()).strip('-')[:40]}"
            report["files"] = [f"{name}-before.txt", f"{name}-now.txt"]
            for file, raw in zip(report["files"], (old, new)):
                with open(os.path.join(folder, file), "wb") as fh:
                    fh.write(raw)
        with open(os.path.join(folder, "result.json"), "w", encoding="utf-8") as fh:
            json.dump([report for report, _, _ in cases], fh, indent=2, ensure_ascii=False)
    except OSError:
        # The verdict does not depend on it.
        return
