# Translation key parity

`ql/check/i18n-key-parity` compares every locale with the base locale (default `en`). No model call, Python 3 standard library only.

| Finding | Severity |
| --- | --- |
| Key in the base locale missing from another locale | medium |
| Namespace file missing for a locale | medium |
| Placeholders differ (`{name}`, `{{name}}`, `%(name)s`, ICU `{count, plural, …}`) | medium |
| Key only in another locale (orphan) | low, advisory |

Layouts: `locales/en.json` or `locales/en/<namespace>.json`. Nested objects flatten to dotted keys.

| Status | When |
| --- | --- |
| `passed` | Every locale matches (orphans listed, not failed) |
| `failed` | A missing key, missing file or placeholder mismatch |
| `not-needed` | No locale folder, or no translation file changed |
| `unavailable` | The base revision is missing, a file is invalid JSON, or the base locale is absent |

```yaml
- component: ql/check/i18n-key-parity
  with: { dir: src/locales, baseLocale: en }
  onFail: loop-to-implement
```

Self-test: `python3 test_i18n_parity.py` (fixtures in `fixtures/sample-locales/`).
