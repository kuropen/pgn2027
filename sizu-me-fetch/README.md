# sizu-me-fetch

Cloudflare Workers cron trigger that runs hourly (`0 * * * *`) to fetch the 5 most recent public (`ANYONE`) articles from the [sizu.me API](https://catnose99.github.io/quiet-internet-api-docs/) (`https://sizu.me/api/v1/posts`) and store them in Workers KV.

## Stored KV Format

- **Binding:** `SIZU_ME_POSTS`
- **Key:** `recent_posts`
- **Value (JSON array, up to 5 items sorted by creation date descending):**

```json
[
  {
    "url": "https://sizu.me/kuropen/posts/<slug>",
    "title": "Article title",
    "createdAt": "2026-12-10T00:00:00.000Z"
  }
]
```

## Configuration

1. Set the API key secret in Cloudflare Workers:

```bash
npx wrangler secret put SIZU_ME_API_KEY
```

2. Bind the `SIZU_ME_POSTS` KV namespace in `wrangler.jsonc` (add `"id": "<namespace-id>"` if sharing an existing KV namespace with another Worker such as `kuropen-org-web`, or let Wrangler provision one on deploy).

## Development & Testing

Copy `.dev.vars.example` to `.dev.vars` and fill in your `SIZU_ME_API_KEY`, then run:

```bash
npm run dev
# Trigger the scheduled handler locally:
curl "http://localhost:8787/__scheduled"
```

Run automated tests:

```bash
npm test
```

Deploy:

```bash
npm run deploy
```
