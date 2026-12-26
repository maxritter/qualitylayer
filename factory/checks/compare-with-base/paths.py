"""Which paths of the comparison file stay in the repository, and which commands reach back into the checkout."""
import os
import re

from check_result import CannotCompare


def inside(root, relative):
    """The path of a file in the repository; anything that leads out of it is refused."""
    full = os.path.realpath(os.path.join(root, relative))
    if os.path.isabs(relative) or os.path.commonpath([root, full]) != root:
        raise CannotCompare(f"`{relative}` is not a path inside the repository.")
    if full == root:
        raise CannotCompare(f"`{relative}` is the whole repository; name the files or folders both sides need.")
    return full


# A path from the root or from home, in quotes or bare, wherever it stands in a command.
FULL_PATH = re.compile(r""""(~?/[^"]*)"|'(~?/[^']*)'|(?<![\w.\-/~])(~?/(?:\\.|[^\s"'`;&|()<>:])*)""")


def names_checkout(run, worktree):
    """Whether a command reaches into the checkout itself, by any spelling of its path or by `$QL_WORKTREE`."""
    if "QL_WORKTREE" in run or re.search(re.escape(worktree) + r"(?![\w.-])", run):
        return True
    for found in FULL_PATH.finditer(run):
        path = os.path.expanduser(next(filter(None, found.groups())).replace("\\", ""))
        # A link inside the checkout counts by where it stands too, as a virtual environment's Python does.
        for full in (os.path.realpath(path), os.path.realpath(os.path.dirname(path))):
            if full == worktree or full.startswith(worktree + os.sep):
                return True
    return False
