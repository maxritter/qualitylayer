"""What the comparison read beside the code. Git may ignore these files, so the result names each by its content and
QualityLayer runs the comparison again once one differs (it works out the same digests in input-digest.ts)."""
import hashlib
import os

from check_result import CannotCompare


def _sha256(data):
    return hashlib.sha256(data).hexdigest()


def _file(path):
    out = hashlib.sha256()
    with open(path, "rb") as fh:
        for part in iter(lambda: fh.read(1 << 20), b""):
            out.update(part)
    return out.hexdigest()


def _linked(root, path):
    """A link to a folder, or to nothing, counts by where it points: the folder itself is not read through it."""
    target = os.readlink(path)
    if os.path.isdir(path) and (os.path.isabs(target) or os.path.commonpath([root, os.path.realpath(path)]) != root):
        raise CannotCompare(f"`{os.path.relpath(path, root)}` links to a folder outside or by its full path, "
                            "where a change would go unnoticed; put a copy of that folder in its place.")
    return _sha256(b"link\0" + os.fsencode(target))


def _digest(root, path):
    if os.path.islink(path) and not os.path.isfile(path):
        return _linked(root, path)
    if os.path.isfile(path):
        return _file(path)
    if not os.path.isdir(path):
        raise CannotCompare(f"`{os.path.relpath(path, root)}` is neither a file nor a folder.")
    # The entries' own digests are sorted, so the order of names in another language does not matter.
    entries = sorted(_sha256(os.fsencode(name) + b"\0" + _digest(root, os.path.join(path, name)).encode()) for name in os.listdir(path))
    return _sha256("\n".join(entries).encode())


def digests(root, names):
    """[{path, sha256}] for the named files and folders, read before anything is copied from them."""
    paths = sorted({os.path.normpath(name).replace(os.sep, "/") for name in names})
    try:
        return [{"path": path, "sha256": _digest(root, os.path.join(root, path))} for path in paths]
    except OSError as err:
        raise CannotCompare(f"An input of the comparison cannot be read: {err}") from err
