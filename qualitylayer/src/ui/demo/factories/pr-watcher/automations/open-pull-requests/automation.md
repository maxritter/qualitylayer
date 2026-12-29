---
displayName: Report on my pull requests
enabled: true
stage: triage
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: hourly
      cron: "13 * * * *"
x-qualitylayer:
  enabledLocally: false
  missed: coalesce
  overlap: skip
  pullRequests: authored-by-me
  dispatchMode: run-log
  delta: { heads: true, comments: true, builds: true, approvals: true }
---

At minute 13 of every hour (UTC), compare your open pull requests with the last check. When nothing changed, no agent starts.
