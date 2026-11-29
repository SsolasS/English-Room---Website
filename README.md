# The English Room

A React, TypeScript, Vite and Three.js landing experience with an early Cloudflare Pages Functions + D1 account foundation. The original supplied GLB is included at `public/models/telephone-booth.glb`.

## Run the frontend

```sh
npm install
npm run dev
```

Vite serves the marketing pages and 3D scene. Its development server does not run the Cloudflare Pages API, so registration and sign-in need the Cloudflare Pages local runtime described below.

## Local Cloudflare setup

1. Install Wrangler (`npm install -D wrangler`) and authenticate with Cloudflare.
2. Create a D1 database with `npx wrangler d1 create red-telephone`.
3. Put the created database ID in `wrangler.toml`.
4. Apply the migration locally: `npx wrangler d1 migrations apply red-telephone --local`.
5. Build and run the Pages runtime: `npm run build`, then `npx wrangler pages dev dist`.
6. Add these values to an untracked `.dev.vars` file for email verification:

```ini
MAILER_API_KEY=your-resend-api-key
EMAIL_FROM=The English Room <verified-sender@example.com>
PUBLIC_URL=http://127.0.0.1:8788
BOOTSTRAP_KEY=long-random-one-time-setup-secret
```

The registration endpoint intentionally returns an unavailable response until email delivery is configured. It never creates an unverified account. Email is sent through Resend; verify the sender domain before production use.

## Initial administrator

Once Pages and D1 are running, make one `POST /api/setup/administrator` request with the `X-Setup-Key` header matching `BOOTSTRAP_KEY` and JSON `{ "name": "...", "email": "...", "password": "at-least-16-characters" }`. This endpoint only works while no administrator exists. Remove `BOOTSTRAP_KEY` after setup. Use a private HTTP client or secret manager for the password and setup key; do not put them in a committed file or a shared command history.

## Cloudflare deployment

1. Create a Cloudflare Pages project connected to this repository.
2. Set the build command to `npm run build` and output directory to `dist`.
3. Create the D1 database, set its identifier in `wrangler.toml`, then apply the schema remotely with `npx wrangler d1 migrations apply red-telephone --remote`.
4. Add the Pages secrets `MAILER_API_KEY`, `EMAIL_FROM`, `PUBLIC_URL`, and the temporary `BOOTSTRAP_KEY` through the Cloudflare dashboard or Wrangler.
5. Deploy with the Pages project or `npx wrangler pages deploy dist --project-name red-telephone`.
6. Create the initial administrator as described above, then remove the setup key.

Do not deploy with the placeholder D1 ID. Set production secrets in Cloudflare, not in frontend code. Google Meet links are stored per session as manual URLs; no Google API integration is included. R2 uploads are not wired yet.

## Current scope

- The landing experience loads the actual GLB, uses Draco decoding, animates an HTML welcome overlay, and includes a WebGL fallback.
- D1 schema covers users, registrations, sessions, groups, schedules, class sessions, attendance, announcements, exams/results, payment submissions, settings and audit records.
- Implemented API paths: email-verified pending registration, password login, logout, current session, one-time administrator setup, administrator registration review, owner/admin group listing, and a student's own upcoming sessions.
- Not implemented yet: password reset, session schedule/group CRUD, recurring class expansion or skipped dates, meetings API workflow, attendance/exams/result management, payment verification, file uploads/R2, analytics, operator management, and audit-log UI. The D1 tables alone do not make those workflows available.
- No seed users or operational data are included. The platform begins with empty D1 tables.
