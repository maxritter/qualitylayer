# Concurrency and races

`ql/review/concurrency-and-races` is a read-only review lens for code that runs concurrently: web handlers, async services, queue consumers, webhooks and cron jobs.

| Looks for | Example fix |
| --- | --- |
| Shared mutable state | Move it into the request, or guard it with a lock |
| Check-then-act (TOCTOU) | Unique constraint + upsert, `SELECT … FOR UPDATE`, `O_EXCL` |
| Blocking calls in `async def` | Async client, `asyncio.to_thread` |
| Non-idempotent retries | Idempotency key or dedupe table |
| Ordering and cancellation | Transactions, `finally` cleanup, sequence numbers |

Blocks the stage on **critical** and **high** findings. `example-result.json` shows the shape of its findings.

```yaml
x-qualitylayer:
  reviews:
    races:
      component: ql/review/concurrency-and-races
      when: { changed: ["**/*.py", "**/*.ts"] }
      required: true
blueprint:
  stages:
    reviews:
      x-qualitylayer: { parallel: [code, security, races] }   # the stage that runs it
```
