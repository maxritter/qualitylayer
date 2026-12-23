# OpenAPI breaking diff

`ql/check/openapi-breaking-diff` compares the OpenAPI spec at the suite's base with the working tree. No model call, Python 3 standard library only.

| Finding | Severity |
| --- | --- |
| Path removed | high |
| Method removed | high |
| 2xx status removed, or a field removed from a 2xx response body | high |
| Request body newly required, or a new required body field | high |
| New required parameter, or an optional parameter made required | high |

| Status | When |
| --- | --- |
| `passed` | The spec changed and every existing operation stays compatible |
| `failed` | At least one break above |
| `not-needed` | No spec, the spec is unchanged, or it is new since the base |
| `unavailable` | The base revision is missing or the spec cannot be parsed |

`$ref`, `allOf`, `oneOf` and `anyOf` are followed. YAML specs use PyYAML when installed and a built-in block-YAML reader otherwise.

```yaml
x-qualitylayer:
  checks:
    suites:
      pre-pr:
        steps:
          - component: ql/check/openapi-breaking-diff
            with: { spec: api/openapi.yaml }
            onFail: loop-to-implement
```

Self-test: `python3 test_openapi_diff.py` runs all four statuses against `fixtures/`.
