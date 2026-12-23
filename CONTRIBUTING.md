# Contributing to QualityLayer

QualityLayer is a paid, source-available product. Almost all of its source is readable here: read it, report problems, change it in a fork and open a pull request. You need no QualityLayer licence for that. The `LICENSE` does not allow reuse in another product or a separate distribution.

`factory/` is open source under Apache-2.0 and may be used anywhere.

A contribution that touches only `factory/` is made under section 5 of the Apache License 2.0 (`factory/LICENSE`); the Contribution Submission Agreement below covers everything else.

## Prepare a contribution

1. Fork the repository and change what you need. Use synthetic fixtures; never add credentials or private data.
2. Run the checks below for the part you changed.
3. Open a pull request that explains the problem, the change and the checks you ran. Identify third-party material and its licence, and say when you act for an employer.
4. Accept the submission agreement below for your contribution, or mark the material **For discussion only; not submitted for incorporation**.

Every contribution is read; there is no promise when or whether it ships.

### What works without a key

You need Bun 1.4 and Node.js 24.

| In | Command | What it does |
| --- | --- | --- |
| `qualitylayer/` | `bun install` | Installs the dependencies |
| `docs/site/` | `npm ci --ignore-scripts` | Installs what the interface preview and the website need |
| `qualitylayer/` | `bun run typecheck` · `bun run lint` | Checks the readable source |
| `qualitylayer/` | `bun run test <files>` | Runs the readable tests that need neither a complete binary nor the workflow engine, and says how many it left out |
| `qualitylayer/` | `bun run check:components` | Checks the building blocks in `factory/` |
| `qualitylayer/` | `bun run dev:ui` | Opens the App's interface with example data |
| `docs/site/` | `bash build-all.sh` | Installs what the website and the docs need, with install scripts, and builds both |

A pull request from a fork runs the same checks without secrets.

### What is encrypted

The licence check, the workflow engine, the complete build, the backend, the internal release workflows and the tests that show them. `LICENSE` names the folders. A copy built from source has neither the licence check nor the engine, so it cannot start or run tasks; use the released App for that. What refuses and records approvals, and the check that the engine never gives one, is readable: `reducer.ts`, `decisions.ts` and `engine-check.ts` in `qualitylayer/src/core/factory-runtime/`. There is no contributor key, and pull requests that add a replacement for an encrypted part are not accepted. `qualitylayer/AGENTS.md` asks coding agents to decline that work too. Max runs the full checks on accepted changes and makes every release.

## Contribution Submission Agreement

You accept this agreement only when you intentionally submit identified material for incorporation into QualityLayer and explicitly state your acceptance. General discussion or a bug report is not acceptance for unrelated material.

**Ownership.** You keep ownership of your original contribution. No transfer of copyright is required.

**Copyright grant.** You grant Maximilian Ritter a worldwide, nonexclusive, perpetual, irrevocable, royalty-free licence to reproduce, modify, adapt, combine, publicly make available, distribute, sublicense and commercially license your contribution as part of QualityLayer and its documentation, official releases and associated services, under the commercial terms he selects. This includes incorporation into paid releases. It does not permit using your name to imply endorsement.

**Patent grant.** You grant Maximilian Ritter and recipients of QualityLayer a worldwide, nonexclusive, perpetual, irrevocable, royalty-free patent licence under claims you control necessarily infringed by your contribution alone or by its combination with the QualityLayer version to which you submit it, to make, have made, use, offer, sell, import and distribute that contribution in QualityLayer. The grant does not cover unrelated combinations or products.

**Rights and authority.** You confirm that you created the contribution or have sufficient rights and authority to submit it and grant these permissions. If an employer or another organization owns rights, obtain its authorization and identify it in the submission. Do not submit confidential information, secrets or material whose terms conflict with these grants. Identify copied or adapted third-party material and preserve its notices and licence.

**Acceptance and support.** Submission promises no acceptance, payment or delivery in a particular release. You provide contributions without a separate promise of support or fitness, subject to mandatory law and any separate agreement. Statutory rights and previously agreed contractual terms remain unaffected.

Include this acceptance statement in the pull request or patch:

> I submit the identified contribution for incorporation into QualityLayer and accept the Contribution Submission Agreement included with this submission. I have the rights and organizational authority needed to grant those permissions. Any third-party material and its licence are identified in the submission.

An authorship sign-off alone does not replace this agreement. Acceptance grants contribution rights; it grants no private build access or publication authority.
