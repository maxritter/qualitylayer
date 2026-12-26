"""Finds the lockfiles, SBOMs and Python venvs of a repository and lists their packages."""
import glob
import os

from package_readers import from_cyclonedx, from_package_lock, from_spdx, from_venv


def sources(worktree, changed):
    found = []
    for pattern, reader in (("**/package-lock.json", from_package_lock), ("**/*.cdx.json", from_cyclonedx),
                            ("**/bom.json", from_cyclonedx), ("**/*.spdx.json", from_spdx)):
        for full in glob.glob(os.path.join(worktree, pattern), recursive=True):
            rel = os.path.relpath(full, worktree)
            if "node_modules" in rel.split(os.sep):
                continue
            if changed is None or rel in changed:
                found.append((rel, reader, [full]))
    lock_changed = changed is None or any(n in changed for n in ("pyproject.toml", "uv.lock", "poetry.lock", "requirements.txt", "Pipfile.lock"))
    for venv in (".venv", "venv"):
        metas = glob.glob(os.path.join(worktree, venv, "lib", "python*", "site-packages", "*.dist-info", "METADATA"))
        if metas and lock_changed:
            found.append((venv, from_venv, metas))
    return found


def read_packages(found):
    """((source, name, version, license) of each distinct package, unreadable sources)"""
    packages, not_checked = {}, []
    for rel, reader, paths in found:
        for path in paths:
            try:
                entries = list(reader(path))
            except (OSError, ValueError) as err:
                not_checked.append({"path": rel, "reason": f"unreadable: {str(err)[:150]}"})
                continue
            for name, version, lic in entries:
                packages.setdefault((name, version), (rel, name, version, lic))
    return list(packages.values()), not_checked
