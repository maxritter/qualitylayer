---
displayName: Weekly dependency updates
enabled: true
stage: look
triggers:
  - provider: schedule
    event: cron_fired
    schedule: { name: weekly, cron: "0 7 * * 1" }
x-qualitylayer:
  enabledLocally: false
  missed: coalesce
  overlap: skip
---

Every Monday at 07:00, look for newer versions.
