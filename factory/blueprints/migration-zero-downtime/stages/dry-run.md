# Migration Dry Run & Parity

Apply, roll back and re-apply the migrations on a scratch database, then run the parity tests, all with no model in the loop. A rollback that fails, or rows that differ between the old and new shape, send the change back to Implement.
