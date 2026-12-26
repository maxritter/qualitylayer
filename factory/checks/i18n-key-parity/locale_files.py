"""Finds the locale folders of a repository and reads their JSON files as flat keys."""
import glob
import json
import os
import re

LOCALE_DIRS = ("locales", "i18n", "lang", "translations", "messages")
LOCALE_NAME = re.compile(r"^[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$")


def flatten(node, prefix=""):
    out = {}
    if isinstance(node, dict):
        for key, value in node.items():
            out.update(flatten(value, f"{prefix}.{key}" if prefix else str(key)))
    else:
        out[prefix] = node
    return out


def find_dirs(worktree, explicit):
    if explicit:
        return [explicit]
    dirs = []
    for name in LOCALE_DIRS:
        for full in glob.glob(os.path.join(worktree, "**", name), recursive=True):
            rel = os.path.relpath(full, worktree)
            parts = rel.split(os.sep)
            if os.path.isdir(full) and "node_modules" not in parts and not any(p.startswith(".") for p in parts):
                dirs.append(rel)
    return sorted(set(dirs))


def load_locales(root):
    """{locale: {namespace: path}} for both supported layouts."""
    locales = {}
    for entry in sorted(os.listdir(root)):
        full = os.path.join(root, entry)
        if entry.endswith(".json") and LOCALE_NAME.match(entry[:-5]):
            locales.setdefault(entry[:-5], {})[""] = full
        elif os.path.isdir(full) and LOCALE_NAME.match(entry):
            locales.setdefault(entry, {})
            for ns in sorted(os.listdir(full)):
                if ns.endswith(".json"):
                    locales.setdefault(entry, {})[ns[:-5]] = os.path.join(full, ns)
    return locales


def parse_locales(worktree, locales):
    """({(locale, namespace): flat keys}, unreadable files)"""
    parsed, not_checked = {}, []
    for loc, namespaces in locales.items():
        for ns, path in namespaces.items():
            try:
                with open(path, encoding="utf-8") as fh:
                    parsed[(loc, ns)] = flatten(json.load(fh))
            except (OSError, ValueError) as err:
                not_checked.append({"path": os.path.relpath(path, worktree), "reason": f"invalid JSON: {str(err)[:120]}"})
    return parsed, not_checked


def line_of(path, key):
    leaf = key.split(".")[-1]
    try:
        with open(path, encoding="utf-8") as fh:
            for i, line in enumerate(fh, 1):
                if f'"{leaf}"' in line:
                    return i
    except OSError:
        pass
    return None
