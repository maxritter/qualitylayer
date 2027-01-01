---
displayName: When a pull request's checks fail
enabled: true
stage: look
triggers:
  - provider: github
    event: pull_request.checks_failed
x-qualitylayer:
  enabledLocally: false
  missed: coalesce
  overlap: skip
---

The checks of a pull request failed. Find out why.
