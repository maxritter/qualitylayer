---
displayName: Report on open pull requests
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
  task: none
  dispatchMode: run-log
  delta: { heads: true, comments: true, builds: true, approvals: true }
  prPolicy:
    ownPrs: { push: confirm, reply: confirm, merge: confirm }
    teammatePrs: { review: draft, push: never, merge: never }
  escalations:
    mode: runs-inbox
---

At minute 13 of every hour (UTC), compare each open pull request's head, comments, build and approvals with the last check through your own forge CLI. Nothing new ends the check at once and costs no tokens. A change is reported as one run in this factory's Runs tab.
