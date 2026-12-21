---
displayName: Maintain open pull requests
enabled: true
stage: triage
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: hourly-at-13
      cron: "13 * * * *"
x-qualitylayer:
  enabledLocally: false
  events:
    via: polling
    interval: 5m
  missed: coalesce
  maxLateness: 50m
  overlap: skip
  pullRequests: all-open
  dedupe:
    key: [forge, repository, pull-request, event, head]
    against: [claude-scheduled-tasks, standard-pr-watch]
  task: none
  dispatchMode: run-log
  delta: { heads: true, comments: true, builds: true, approvals: true }
  prPolicy:
    ownPrs: { push: auto, reply: confirm, merge: confirm }
    teammatePrs: { review: draft, push: never, merge: never }
  escalations:
    mode: runs-inbox
    "on": [checks-red, merge-conflict, review-requested-changes, guardrail-exceeded]
  grants: [pr.update, pr.reply, pr.review, pr.merge-own, worktree.cleanup]
  cleanup:
    worktrees: { when: merged, requireClean: true, requireOwned: true, requireInactive: true }
---

At minute 13 of every hour (UTC), and between ticks through the 5-minute poll, compare each open pull request's head, comments, build status and approvals with the last cursor. A tick with no delta ends at once and costs no tokens. A tick with a delta starts Triage and is recorded as one run under Factories › Runs; it never opens a Task.

`dedupe.against` skips a pull request that a Claude Code scheduled task or QualityLayer's own PR watch already handles for the same head, so migrating from `.claude/scheduled_tasks.json` never doubles the work.
