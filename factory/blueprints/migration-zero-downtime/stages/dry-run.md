# Migration Dry Run & Parity

QualityLayer applies, rolls back and re-applies the migrations with the two commands set in this factory's `dry-run` check, then runs the project checks. Without those commands the dry run cannot run and holds the stage. A rollback that fails or a red parity test sends the change back to Implement.
