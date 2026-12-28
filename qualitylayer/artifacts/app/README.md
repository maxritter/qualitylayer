# App Model source

This folder contains the executable App Model, Workflow model (the stops, the working stages and what stands around them, `model.json`, `coverage.json`,
its `pictures/` from the App and the scripts in `sources/` that write them), browser harness and their assets. The App's Artifacts library reads the source paths registered in
`.qualitylayer/artifacts/`.

The pages that show the real App load bundles git ignores. After a checkout or an App change, write them with
`bun run app:model` from `qualitylayer/`; `bun artifacts/app/check/model-check.ts` then opens every App Model page.

The current guide is [docs/artifacts/README.md](../../../docs/artifacts/README.md).
Product and visual direction live in `qualitylayer/PRODUCT.md` and
`qualitylayer/DESIGN.md`. Task briefs and historical artifact plans belong in
`docs/plans/`, rather than beside the model source.
