---
displayName: Sort labelled issues
enabled: true
stage: sort
triggers:
  - provider: github
    event: issue.labeled
    filter: { labels: [needs-sorting] }
x-qualitylayer:
  enabledLocally: false
  dispatchMode: run-log
  missed: coalesce
  overlap: skip
---

An issue got the label needs-sorting. Draft the answer to it.
