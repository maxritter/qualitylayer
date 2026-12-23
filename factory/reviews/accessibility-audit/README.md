# Accessibility audit

`ql/review/accessibility-audit` is a read-only review lens for changed UI, checked against WCAG 2.2 AA. When the app runs locally the reviewer uses it with the keyboard and confirms each finding on the rendered page.

| Area | Checks |
| --- | --- |
| Keyboard | Tab order, Enter/Space, no traps, WAI-ARIA widget patterns, visible focus |
| Focus | Dialogs trap and return focus, route changes and errors announce |
| Semantics | Native elements first, labels, accessible names, heading order, live regions |
| Contrast | 4.5:1 text, 3:1 large text and UI edges, both themes, not color alone |
| Motion and zoom | `prefers-reduced-motion`, no flashing, 200% zoom and 320 px reflow |

Blocks on **high** (a task impossible by keyboard or screen reader). Pair it with the deterministic `ql/check/a11y-contrast` for CSS color pairs.

```yaml
x-qualitylayer:
  reviews:
    a11y:
      component: ql/review/accessibility-audit
      when: { changed: ["**/*.tsx", "**/*.jsx", "**/*.vue", "**/*.svelte", "**/*.html", "**/*.css"] }
      required: true
blueprint:
  stages:
    reviews:
      x-qualitylayer: { parallel: [code, security, a11y] }   # the stage that runs it
```
