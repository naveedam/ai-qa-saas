# Deployment

## Frontend (Vercel)
- Root Directory: `apps/web`; Install: `cd ../.. && npm install`; Build: `npm run build`; Output: `dist`.
- Env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
- Add the Vercel domain to Supabase Auth → Site URL / Redirect URLs (include `/reset-password`).

## Database (Supabase)
Apply migrations in `supabase/migrations` in filename order. Never run `mock_auth.sql` on Supabase.

## API and worker (Phase 2+)
Deploy separately from Vercel (Fly.io, Railway or a small VPS; worker needs about 2 GB RAM). The worker must run in a network that blocks private/metadata ranges at the firewall level.
