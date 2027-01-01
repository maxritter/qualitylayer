# Plan the Parts

Cut the wish into parts that each ship alone: somebody can use each one before the next exists. Three good parts beat seven.

Before you open the Plan, put it on the Board. Its one approval covers the parts only when they belong to this task's card:

1. `qualitylayer board link-task --ref <project>~<this task>` gives the card, such as B-7 (`qualitylayer status --json` names both).
2. `qualitylayer board create --from parts.yaml`, one entry per part:

   ```yaml
   - id: store
     title: Payments survive a restart
     note: What it has to do, and what it must not touch.
     partOf: B-7
     repository: payments
   - id: plans
     title: A payment can be split into three
     partOf: B-7
     after: store
   ```

The page shows the parts as a picture: each with what people can do once it is there, its repository, and what it waits for.
