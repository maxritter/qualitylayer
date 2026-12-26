"""The source guard's two lists: the paths that never enter and the folders that stay encrypted."""
import fnmatch, os

from source_policy_git import blob_text, git

LIST = '.github/private-paths.txt'
FOLDERS = '.github/private-folders.txt'
# The same folders as the file, so that emptying or deleting it opens nothing.
PRIVATE_FOLDERS = (
    'qualitylayer/src/core/licence/**',
    'qualitylayer/src/core/engine/**',
    'qualitylayer/scripts/build/**',
    'qualitylayer/tests/private/**',
    'docs/site/api/**',
    'docs/site/scripts/**',
    'docs/site/workers/**',
    'qualitylayer/scripts/backend-preparation/**',
    '.github/private-workflows/**',
)
NEVER_LISTED = {LIST, FOLDERS, '.gitattributes'}


def list_patterns(text):
    return [line.strip() for line in text.splitlines() if line.strip() and not line.lstrip().startswith('#')]


def patterns_of(name, specs):
    # Every given tree's list and the working copy's: a commit that drops a line and adds the file
    # it protected never opens the path.
    texts = [blob_text(spec + name) for spec in specs]
    top = git('rev-parse', '--show-toplevel', allow=True).stdout.decode().strip()
    if top and os.path.isfile(os.path.join(top, name)):
        with open(os.path.join(top, name), encoding='utf8') as f: texts.append(f.read())
    return {pattern for text in texts for pattern in list_patterns(text)}


def matches(path, patterns):
    # Case does not separate a file from its folder on macOS and Windows, so it does not here.
    if path in NEVER_LISTED: return False
    path = path.lower()
    for pattern in patterns:
        pattern = pattern.lstrip('/').lower()
        # The folder's own name too: a link in its place would carry the files elsewhere.
        if pattern.endswith('/**') and (path + '/').startswith(pattern[:-2]): return True
        for form in {pattern, pattern.replace('/**/', '/')}:
            if fnmatch.fnmatchcase(path, form.replace('**', '*')): return True
    return False
