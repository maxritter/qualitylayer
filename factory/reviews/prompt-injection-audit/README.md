# Prompt-injection audit

`ql/review/prompt-injection-audit` is a read-only review lens for code that puts untrusted text in front of an LLM: chat agents, RAG, email or ticket triage, browsing and coding agents.

```mermaid
flowchart LR
  U[Untrusted text] --> P[Prompt / context]
  P --> M[Model]
  M --> T[Tools with side effects]
  M --> O[Output: reply, URL, HTML]
```

| Boundary | Question it answers |
| --- | --- |
| Untrusted text → prompt | Does data sit where instructions go? |
| Model → tools | Can injected text trigger a send, pay, delete or write without a deterministic check? |
| Model → output | Can secrets or other users' data leak through a reply, link or image? |

It asks a model from another family by default (`familyConstraint: different-family`) and blocks on **critical** and **high**.

```yaml
x-qualitylayer:
  reviews:
    injection:
      component: ql/review/prompt-injection-audit
      when: { changed: ["**/prompts/**", "**/agents/**", "**/tools/**", "**/*prompt*"] }
      required: true
blueprint:
  stages:
    reviews:
      x-qualitylayer: { parallel: [code, security, injection] }   # the stage that runs it
```
