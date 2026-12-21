# License compliance

`ql/check/license-compliance` reads the dependency sources a change touched and compares each package's license with your policy. No model call, no network, Python 3 standard library only.

| Source | Read from |
| --- | --- |
| npm | `package-lock.json` (v2/v3; dev dependencies skipped) |
| SBOM | CycloneDX `*.cdx.json` / `bom.json`, SPDX `*.spdx.json` |
| Python | `*.dist-info/METADATA` in `.venv/` or `venv/`, read when `pyproject.toml` or a Python lockfile changed |

| Finding | Severity |
| --- | --- |
| License matches `deny` | high |
| `allow` is set and the license matches none of it | medium |
| No declared license | low (advisory) |

SPDX expressions are honoured: `MPL-2.0 OR Apache-2.0` passes when one side passes, `MIT AND CC-BY-4.0` needs both. The default deny list is `AGPL-*,GPL-*,SSPL-*,BUSL-*,Commons-Clause`; LGPL and MPL are allowed unless you add them.

| Status | When |
| --- | --- |
| `passed` | Every package complies (undeclared licenses are listed, not failed) |
| `failed` | A denied or not-allowed license |
| `not-needed` | No lockfile, SBOM or Python manifest changed |
| `unavailable` | The base revision is missing or no source could be read |

```yaml
- component: ql/check/license-compliance
  with: { allow: "MIT,Apache-2.0,BSD-*,ISC,PSF-2.0,MPL-2.0,LGPL-*" }
  required: true
```

Self-test: `python3 test_licenses.py`.
