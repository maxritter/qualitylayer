"""Which public names a source file declares, and which files something else must reference."""
import ast
import os
import re

PY = (".py",)
JS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")
JS_EXPORT = re.compile(r"^\s*export\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)")
SKIP_PARTS = {"migrations", "alembic", "versions", "scripts", "bin", "node_modules", "dist", "build", ".venv", "venv"}
JS_ROUTE_PARTS = {"pages", "app", "routes"}  # file-system routers load these by path
ENTRY_STEMS = {"__init__", "__main__", "main", "manage", "conftest", "setup", "index", "wsgi", "asgi", "settings", "cli"}
TEST_DIRS = {"tests", "test", "__tests__"}
TEST_ENDINGS = ("_test.py", ".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx", ".test.js", ".spec.js")


def is_test(rel):
    name = os.path.basename(rel)
    in_test_dir = not TEST_DIRS.isdisjoint(rel.split("/"))
    return in_test_dir or name.startswith("test_") or name.endswith(TEST_ENDINGS)


def py_symbols(text):
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return None
    out = {}
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            if not node.name.startswith("_") and not node.decorator_list:
                out[node.name] = node.lineno
    return out


def js_symbols(text):
    out = {}
    for i, line in enumerate(text.splitlines(), 1):
        m = JS_EXPORT.match(line)
        if m:
            out.setdefault(m.group(1), i)
    return out


def symbols(rel, text):
    return py_symbols(text) if rel.endswith(PY) else js_symbols(text)


def stem_of(rel):
    return os.path.splitext(os.path.basename(rel))[0]


def expects_importer(rel, text):
    """False for files that a runner, router or person starts by path."""
    stem = stem_of(rel)
    if stem in ENTRY_STEMS or stem.endswith((".config", ".d")):
        return False
    parts = set(rel.split("/")[:-1])
    if parts & SKIP_PARTS or (rel.endswith(JS) and parts & JS_ROUTE_PARTS):
        return False
    return not text.startswith("#!") and "__main__" not in text
