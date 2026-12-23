---
displayName: Watch my pull requests
enabled: true
stage: triage
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: pr-poll
      cron: "*/5 * * * *"
x-qualitylayer:
  enabledLocally: false
  events:
    via: polling
    interval: 5m
  missed: coalesce
  overlap: skip
  pullRequests: authored-by-me
  task: none
  dispatchMode: run-log
  delta: { heads: true, comments: true, builds: true, approvals: true }
  prPolicy:
    ownPrs: { push: confirm, reply: confirm, merge: confirm }
  escalations:
    mode: runs-inbox
---

Every five minutes, compare your open pull requests with the last check through your own forge CLI. Nothing new ends the check at once and costs no tokens.
