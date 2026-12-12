# Deployment

## Frontend (Vercel)
- Root Directory: `apps/web`; Install: `cd ../.. && npm install`; Build: `npm run build`; Output: `dist`.
- Env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
- Add the Vercel domain to Supabase Auth → Site URL / Redirect URLs (include `/reset-password`).

## Database (Supabase)
Apply migrations in `supabase/migrations` in filename order. Never run `mock_auth.sql` on Supabase.

## Worker: free option on GitHub Actions
`.github/workflows/worker.yml` runs the worker in run-once mode: it drains the queue, then exits.
1. Repo → Settings → Secrets and variables → Actions → add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY` (or `ANTHROPIC_API_KEY`).
2. Apply `supabase/migrations/20260202000000_worker_dispatch.sql`.
3. Create a fine-grained GitHub token (this repo only, Contents: Read and write). In Supabase → Integrations → Vault add
   secrets `github_dispatch_token` (the token) and `github_dispatch_repo` (`owner/repo`). Supabase then starts the worker
   as soon as a run is requested. Without them, a sweep every 6 hours still picks up queued runs.
Runs start roughly 1–2 minutes after the request (runner start + Chromium install). Logs hide client URLs (`QUIET_LOGS`).

## Worker (Phase 2)
The worker runs the browser tests. Deploy it separately from Vercel (Fly.io, Railway, Render or a small VPS with about 2 GB RAM).

1. Apply `supabase/migrations/20260201000000_phase2_detection.sql`.
2. Build the image from the repo root: `docker build -f apps/worker/Dockerfile -t qa-pilot-worker .`
   (On Railway/Render: point the service at the repo and set the Dockerfile path to `apps/worker/Dockerfile`.)
3. Set env vars (see `apps/worker/.env.example`): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, optionally `GEMINI_API_KEY` or `ANTHROPIC_API_KEY`.
   The service-role key goes **only** to the worker, never to Vercel.
4. Run one instance to start. To scale, run more instances: runs are claimed with `FOR UPDATE SKIP LOCKED`, so no job runs twice.

Without an AI key the worker still generates and runs the built-in checks (page loads, JS errors, failing requests,
broken links, broken images, required-field validation). With a key it adds AI-written functional tests.

### Network hardening (required before opening to customers)
The worker already resolves every hostname, refuses private/loopback/link-local/metadata/CGNAT addresses and connects
to the exact IP it checked (DNS pinning), and blocks WebSockets and service workers. Also block egress to
`10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 100.64.0.0/10, 127.0.0.0/8, fc00::/7, fe80::/10` at the
platform/firewall level, so a bug in application code can't reach internal services.

### Local development against a localhost site
`ALLOW_PRIVATE_NETWORKS=true npm run worker`. Development only: this turns the SSRF guard off.
