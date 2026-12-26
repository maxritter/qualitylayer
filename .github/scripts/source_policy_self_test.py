"""The source guard's self-test: check_source_policy.py --self-test runs the guard on a scratch repository."""
import os, shutil, subprocess, sys, tempfile

from source_policy_git import HEADER
from source_policy_lists import FOLDERS, LIST, PRIVATE_FOLDERS, list_patterns

SCRIPTS = os.path.dirname(os.path.abspath(__file__))
GUARD = os.path.join(SCRIPTS, 'check_source_policy.py')


def self_test():
    """A scratch repository with a remote; the remote never receives anything refused."""
    root = tempfile.mkdtemp(prefix='ql-source-guard-')
    env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
    env.update(HOME=root, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)
    repo = os.path.join(root, 'repo')
    cipher = HEADER + b'cipher'
    results = []

    def sh(*a): return subprocess.run(['git', *a], cwd=repo, env=env, check=True, capture_output=True).stdout.decode().strip()
    def put(path, data):
        full = os.path.join(repo, path); os.makedirs(os.path.dirname(full), exist_ok=True)
        if os.path.islink(full): os.remove(full)
        with open(full, 'wb') as f: f.write(data)
    def commit(message): sh('add', '-A'); sh('commit', '-q', '--no-verify', '-m', message)
    def guard(*a):
        p = subprocess.run([sys.executable, GUARD, *a], cwd=repo, env=env, capture_output=True)
        return p.returncode, p.stdout.decode()
    def expect(name, result, code, *wanted):
        ok = result[0] == code and all(text in result[1] for text in wanted)
        print(('ok    ' if ok else 'FAIL  ') + name + ('' if ok else ': ' + result[1][:300]))
        results.append(ok)
    def push(tip='HEAD'): return guard('--push', tip, '--remote', 'origin')
    def back(): sh('reset', '-q', '--hard', 'origin/main')

    try:
        os.makedirs(repo)
        sh('init', '-q', '-b', 'main'); sh('config', 'user.email', 'guard@example.invalid'); sh('config', 'user.name', 'Guard')
        put(LIST, b'docs/video/**\ndocs/plans/**\nAGENTS.md\n')
        with open(os.path.join(SCRIPTS, '..', 'private-folders.txt'), 'rb') as f: folders = f.read()
        put(FOLDERS, folders)
        put('.gitattributes', b'* text=auto\n')
        put('README.md', b'public\n'); put('LICENSE', b'Commercial source-available licence\n')
        put('docs/site/api/billing.ts', cipher)
        commit('base')
        sh('update-ref', 'refs/remotes/origin/main', 'HEAD')
        expect('the script and the file name the same folders', (0, ' '.join(sorted(list_patterns(folders.decode())))), 0, ' '.join(sorted(PRIVATE_FOLDERS)))
        expect('a clean tree passes', guard('--tree', 'HEAD'), 0)

        # Private folders need ciphertext although no .gitattributes line asks for it.
        for folder in PRIVATE_FOLDERS:
            put(folder.replace('**', 'deep/file.ts'), b'export {}\n'); sh('add', '-A')
            expect('plaintext in ' + folder + ' is refused', guard('--staged'), 1, 'private-folder-plaintext')
            put(folder.replace('**', 'deep/file.ts'), cipher); sh('add', '-A')
            expect('ciphertext in ' + folder + ' passes', guard('--staged'), 0)
            back()
        put('qualitylayer/src/main.ts', cipher); sh('add', '-A')
        expect('ciphertext outside the private folders is refused', guard('--staged'), 1, 'ciphertext-outside-private-folders')
        back()
        put('Docs/Site/API/leak.ts', b'export {}\n'); sh('add', '-A')
        expect('another spelling of a private folder is refused', guard('--staged'), 1, 'private-folder-plaintext')
        sh('rm', '-rfq', '--cached', '.'); sh('reset', '-q', '--hard', 'origin/main')

        # Listed paths never enter, encrypted or not.
        for name, data in (('plain', b'# plan\n'), ('encrypted', cipher)):
            put('docs/plans/plan.md', data); sh('add', '-A')
            expect('a listed path is refused ' + name, guard('--staged'), 1, 'private-path-tracked')
            back()
        put('AGENTS.md', b'# rules\n'); sh('add', '-A')
        expect('a listed file at the root is refused', guard('--staged'), 1, 'AGENTS.md')
        back()
        put('docs/plans/a.md', b'# plan\n'); commit('leak'); sh('rm', '-q', 'docs/plans/a.md')
        expect('removing a listed path passes', guard('--staged'), 0)
        back()

        # Removing the lists opens nothing.
        sh('rm', '-q', FOLDERS); put('docs/site/api/open.ts', b'export {}\n'); sh('add', '-A')
        expect('deleting the folder list does not open a folder', guard('--staged'), 1, 'docs/site/api/open.ts')
        commit('drop list')
        expect('nor for the push', push(), 1, 'docs/site/api/open.ts')
        back()
        put(LIST, b'docs/video/**\n'); put('docs/plans/again.md', b'# plan\n'); commit('drop line and leak')
        expect('dropping a listed line in the same commit does not open the path', push(), 1, 'docs/plans/again.md')
        back()
        # A folder that becomes private at the tip counts for every pushed commit.
        put('lib/secret.ts', b'export {}\n'); commit('early'); put(FOLDERS, folders + b'lib/**\n'); put('lib/secret.ts', cipher); commit('late rule')
        expect('the tip\'s folder list applies to the commits before it', push(), 1, 'lib/secret.ts')
        back()

        # Every pushed commit counts, not only the last.
        put('docs/site/api/leak.ts', b'export {}\n'); commit('leak'); sh('rm', '-q', 'docs/site/api/leak.ts'); commit('hide'); put('notes.md', b'open\n'); commit('more')
        expect('the tip alone looks clean', guard('--tree', 'HEAD'), 0)
        expect('a bad blob in the middle of a range is refused', push(), 1, 'docs/site/api/leak.ts')
        expect('the range form refuses it too', guard('--range', 'origin/main..HEAD'), 1, 'docs/site/api/leak.ts')
        bad = sh('rev-parse', 'HEAD~2'); back()
        sh('tag', 'light', bad); sh('tag', '-a', '-m', 'v', 'heavy', bad); sh('tag', '-a', '-m', 'v', 'nested', 'heavy')
        for tag in ('light', 'heavy', 'nested'):
            expect('a bad blob under a ' + tag + ' tag is refused', push('refs/tags/' + tag), 1, 'docs/site/api/leak.ts')
        sh('tag', '-a', '-m', 'v', 'blob', sh('rev-parse', bad + ':docs/site/api/leak.ts'))
        expect('a tag on a bare blob is refused', push('refs/tags/blob'), 1, 'not-a-commit')
        # A leak that only a merge commit carries.
        sh('checkout', '-q', '-b', 'side'); put('side.md', b'side\n'); commit('side'); sh('checkout', '-q', 'main'); put('main.md', b'main\n'); commit('main')
        sh('merge', '-q', '--no-commit', '--no-ff', 'side'); put('docs/site/workers/w.js', b'leak\n'); commit('merge')
        expect('a bad blob added by a merge is refused', push(), 1, 'docs/site/workers/w.js')
        back()

        # Links.
        os.symlink('../../../README.md', os.path.join(repo, 'docs/site/api/link.ts')); sh('add', '-A')
        expect('a link inside a private folder is refused', guard('--staged'), 1, 'private-folder-not-a-file')
        sh('rm', '-q', '--cached', 'docs/site/api/link.ts'); os.remove(os.path.join(repo, 'docs/site/api/link.ts'))
        os.remove(os.path.join(repo, 'docs/site/api/billing.ts')); os.symlink('../../../README.md', os.path.join(repo, 'docs/site/api/billing.ts')); commit('retype')
        expect('a private file turned into a link is refused', push(), 1, 'docs/site/api/billing.ts')
        back()
        shutil.rmtree(os.path.join(repo, 'docs/site/api')); os.symlink('../../lib', os.path.join(repo, 'docs/site/api')); commit('folder link')
        expect('a private folder replaced by a link is refused', push(), 1, 'private-folder-not-a-file')
        os.remove(os.path.join(repo, 'docs/site/api')); back()

        # The licence.
        put('LICENSE', b'# Functional Source License, Version 1.1, ALv2 Future License\n'); commit('fsl'); put('LICENSE', b'Commercial\n'); commit('back')
        expect('a Functional Source License in between is refused', push(), 1, 'refused-licence')
        back()
        put('README.md', b'Not under the Functional Source License.\n'); put('docs/site/api/billing.ts', cipher + b'2'); commit('fine')
        expect('words elsewhere and new ciphertext pass', push(), 0)
        expect('nothing new passes', push('origin/main'), 0)
        return 0 if all(results) else 1
    finally:
        shutil.rmtree(root, ignore_errors=True)
