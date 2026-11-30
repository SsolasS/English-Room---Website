# The English Room

A React, TypeScript, Vite and Three.js learning portal with a PostgreSQL backend. It can run locally with Node.js or on Cloudflare Workers with Hyperdrive and R2.

## Features

- Student sign-up with email verification, sign-in, password reset and account status controls.
- Staff and owner tools for registrations, users, groups, memberships, recurring schedules and class sessions.
- Student class tickets, announcements, attendance, exams, submissions and published results.
- Payment reference submissions and staff review, analytics, platform settings, and audit records.
- Class material uploads and downloads (local filesystem for development, R2 on Cloudflare).
- Staff can add and share a meeting URL for a session or a group's upcoming sessions. Automatic Google Calendar/Meet event creation is not included.

## Local development

1. Install Node.js 22 or newer and PostgreSQL 14 or newer.
2. Run `npm install`.
3. Create a PostgreSQL database, copy `.env.example` to `.env`, and set `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_DB_NAME`.
4. Apply the checked-in PostgreSQL migrations with `psql "$DATABASE_URL" -f migrations/postgres/0000_rapid_james_howlett.sql` (or use the equivalent command for your PostgreSQL client).
5. Set `MAILER_API_KEY` and `EMAIL_FROM` to enable email verification and password reset. Set `PUBLIC_URL` to the local app URL. The email service uses Resend.
6. Run `npm run dev`; the app opens at `http://localhost:3000`.

To create the first administrator, configure a temporary `BOOTSTRAP_KEY`, then make a `POST /api/setup/administrator` request with that value in the `X-Setup-Key` header and JSON `{ "name": "...", "email": "...", "password": "at-least-16-characters" }`. Remove the key after setup. Keep secrets out of committed files and shell history.

## Cloudflare Workers deployment

The Worker uses Cloudflare Workers with `nodejs_compat`, a Hyperdrive PostgreSQL binding named `HYPERDRIVE`, and an R2 bucket binding named `MATERIALS_BUCKET`. The IDs and names in `wrangler.jsonc` are placeholders until you create those resources in your Cloudflare account.

1. Create a PostgreSQL database reachable by Cloudflare Hyperdrive. Create the Hyperdrive configuration and replace the placeholder ID in `wrangler.jsonc` with its ID.
2. Create the R2 bucket and make its name match `MATERIALS_BUCKET` in `wrangler.jsonc`.
3. Set Worker secrets `MAILER_API_KEY`, `EMAIL_FROM`, and a temporary `BOOTSTRAP_KEY` with Wrangler or the Cloudflare dashboard. Set `PUBLIC_URL` to the deployed site URL.
4. Build with `npm run build`; `npm run deploy` builds and deploys the Worker.
5. Apply the PostgreSQL migration to the database, create the first administrator as described above, then remove `BOOTSTRAP_KEY`.

For local Worker testing, set `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` to a local PostgreSQL connection string, then run `npm run cf:dev`. Configure local R2 in Wrangler's local storage or test against a development bucket.

## Database migrations

The supported schema is PostgreSQL and lives in `src/db/schema.ts`. Generate future migrations with `npm run db:generate`; review the generated SQL before applying it. Files under `migrations/postgres` are for PostgreSQL. The old `migrations/0001_initial.sql` file is a legacy D1 draft and must not be applied to PostgreSQL.

## Checks

- `npm run lint` runs TypeScript checking.
- `npm run build` creates the static assets in `dist`.
- `npx wrangler deploy --dry-run` validates the Worker bundle and binding configuration without deploying.
