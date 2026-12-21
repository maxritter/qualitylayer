# Root-Cause Fix

Fix the cause you proved: isolate shared state, control time and randomness, await the real condition instead of sleeping, or fix the race in the product code. Add or tighten a test that fails reliably without the fix. Retries, longer timeouts and skipped tests are not fixes.
