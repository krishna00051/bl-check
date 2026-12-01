# BL Check · Crescent Foundry

Checks every CHA Draft BL field by field against the source documents and the SI before Logistics approves it.

**Stack:** React + Vite + TypeScript + Tailwind · one Cloudflare Worker (pages + `/api`) · Supabase (Postgres, Auth, RLS, Mumbai) · Cloudflare R2 (documents) · Claude API (extraction, next build).

## Layout

```
src/          React app (pages, layout, Supabase client)
worker/       Cloudflare Worker: /api routes + nightly retention job
shared/       Types and labels used by both
supabase/     SQL migrations (already applied to project abehkdfofglvvneqisbf)
wrangler.jsonc  Worker config: R2 binding, cron, vars
```

## Retention (15 days after approval)

- On approval, a database trigger sets `documents.purge_after = approved_at + 15 days`.
- The Worker cron (02:00 IST daily) deletes those files from R2 and sets `documents.purged_at`.
- Backstop: any file older than 45 days is purged too. Also add the R2 lifecycle rule below.
- Database rows (extracted values, field results, remarks, approvals, SHA-256 of each file) are never purged.

## One-time setup

1. **Supabase** (dashboard → Authentication)
   - *Sign In / Providers → Email*: turn **off** “Allow new users to sign up” (IT creates accounts in the app).
   - *URL Configuration*: set **Site URL** to the Worker URL, and add `<worker-url>/reset` to Redirect URLs.
   - Create the first admin: *Users → Add user* (auto-confirm), then in SQL editor:
     `update public.profiles set role = 'admin', full_name = 'Your Name' where email = 'you@crescentfoundry.in';`
2. **Cloudflare**
   ```bash
   npm install
   npx wrangler login
   npx wrangler r2 bucket create bl-check-docs
   npx wrangler r2 bucket lifecycle add bl-check-docs backstop-45d docs/ --expire-days 45
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY   # Supabase → Project Settings → API keys (secret)
   npx wrangler secret put ANTHROPIC_API_KEY           # needed from the extraction build onward
   npm run deploy
   ```

## Local development

```bash
cp .dev.vars.example .dev.vars   # fill in the two secrets
npm run dev                      # app + Worker on http://localhost:5173
```

## Build status

| Phase | Status |
|---|---|
| Schema, RLS, triggers, field map seed | Done |
| Login, dashboard, new check, document upload to R2, report, query CHA, approve, field map, masters, users | Done |
| Nightly retention job | Done |
| AI extraction (Claude) + comparison engine (`POST /api/shipments/:id/check`) | Next build: needs sample documents and match rules |
| SAP OData link for invoice / packing list | Later |
