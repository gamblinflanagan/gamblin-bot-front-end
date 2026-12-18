# Picks board frontend

Next.js 15 frontend for the local Python picks-board API, with self-hosted Better Auth backed by Neon Postgres, a protected production home route, and a development-only working preview. The main board is read-only; production deployment remains a separate phase.

## Install

Requirements: nvm, Node `24.22.2`, Corepack, and the backend's configured Python environment.

```sh
nvm install
nvm use
corepack enable
pnpm install --frozen-lockfile
```

## Run with the real backend

Start the Python API in its own terminal from `gamblin-bot-back-end`:

```sh
.venv/bin/python api.py
```

It listens on `http://127.0.0.1:8000` by default. Then start Next.js here:

```sh
pnpm dev
```

Open **http://localhost:3000/dev/home** to develop the main page without an account. This renders the same `components/home-page.tsx` used by the post-login `/` route. `/dev/home` returns 404 outside development, and `/` still requires a real session.

The browser calls same-origin Next.js endpoints, never Python directly:

| Browser request | Python request | Behavior |
| --- | --- | --- |
| `GET /api/data` | `GET /data` | Board load and 30-second polling |
| `GET /api/status` | `GET /status` | Collection/freshness state with the board and manual-refresh polling |
| `GET /api/record` | `GET /record` | Loads when Record is selected, then polls every 60 seconds |
| `POST /api/refresh` | `POST /refresh` | Queues or joins one manual collection; returns its accepted state or cooldown |

The proxy permits anonymous requests only when `NODE_ENV` is exactly `development`. Production proxy requests independently validate the session, require `BACKEND_API_KEY`, and use an HTTPS `BACKEND_API_URL`; only localhost HTTP is allowed in development. Fixed backend paths are requested once with a 10-second timeout, explicit bearer/request-ID headers, and no forwarded client query, cookies, or headers. Zod recursively strips every non-allowlisted backend field before any response reaches the browser. Responses are private and not cached; backend failures return generic errors. The board retains its last good data during later request failures.

The three data proxies export GET only; `/api/refresh` exports POST only. Manual refresh additionally requires an Origin exactly matching `BETTER_AUTH_URL` or `BETTER_AUTH_TRUSTED_ORIGINS`, rejects query parameters, and ignores the incoming body rather than forwarding it. Its allowlisted 202 response contains only `accepted` and `requestedAt`; a 429 contains only `retryAfterSeconds` and `Retry-After`. The button polls the existing status endpoint every two seconds for at most 90 seconds, then reuses the normal board/status and selected Record refresh paths.

The Python payload can still contain private local-board settings and ledger data. Do not expose the Python server directly or deploy this unversioned local API as a public production service; the Next.js proxy is the sanitizing boundary.

## Configuration

`BACKEND_API_URL` is used by the server-only proxy and defaults to `http://127.0.0.1:8000` only in development. Set it in `.env.local` if the local backend uses another address. Production requires a valid HTTPS URL and a nonempty `BACKEND_API_KEY`, sent only as `Authorization: Bearer <key>` to the configured backend. Neither value is sent to the browser as configuration.

For local Postgres development, select the Neon `dev` branch and pull only its Postgres settings:

```sh
neon checkout dev
neon env pull --service postgres --branch dev
```

This writes two server-only connection strings to `.env.local`:

- `DATABASE_URL_UNPOOLED`: direct connection used by local development and Drizzle Kit migrations.
- `DATABASE_URL`: pooled connection used in production and reserved for the deployed Lambda/serverless runtime.

The database environment is validated with Zod when the lazy client is first used; importing modules and running a build do not contact Neon. Only use the `dev` branch locally. Neon provides Postgres only for this app; do not enable Neon Auth, the Data API, Functions, Object Storage, AI Gateway, or Realtime.

The app uses `@neondatabase/serverless` with Drizzle's `neon-serverless` WebSocket adapter and a bounded `Pool`, supporting Better Auth's interactive transactions. Local development selects the direct URL; production selects the pooled URL for AWS Lambda. Drizzle migrations always use the direct URL.

Self-hosted Better Auth uses email/password only, disabled public sign-up, database-backed rate limiting, httpOnly/SameSite=Lax cookies, Secure cookies in production, and a five-minute signed session cookie cache. Its `user`, `session`, `account`, `verification`, and `rateLimit` tables are applied to the Neon `dev` branch. The auth environment requires:

- `BETTER_AUTH_SECRET`: server-only random secret of at least 32 characters.
- `BETTER_AUTH_URL`: application base URL.
- `BETTER_AUTH_TRUSTED_ORIGINS`: comma-separated exact origins.

Localhost HTTP is accepted only outside production. Production configuration requires HTTPS and secure cookies. No users are created automatically. Public sign-up remains disabled. Never commit `.env.local`.

`SENTRY_DSN` is reserved for the observability phase. There is no `ORIGIN_SECRET`.

## User administration

The admin script uses Better Auth's server-side internals rather than the disabled public sign-up endpoint. Passwords are generated securely and shown once; never pass a password as an argument.

```sh
pnpm users create --email user@example.com --name "Example User"
pnpm users reset-password --email user@example.com
pnpm users disable --email user@example.com
```

Password reset revokes existing sessions. Disable clears the credential hash and revokes sessions while retaining the user; reset-password restores access. Signed cookie-cache entries expire within five minutes.

After schema changes, generate SQL with `pnpm db:generate` and inspect it. Apply migrations only after confirming `NEON_BRANCH=dev` in `.env.local`, then run `pnpm exec drizzle-kit migrate`. Never run this against production without separate explicit approval.

Run the real auth integration check against the dev branch with `pnpm test:auth:dev`. It refuses other branches, creates a unique throwaway `.invalid` user through the admin script, checks sign-up rejection/sign-in/cookies/session storage/generic errors, and deletes the user and sessions afterwards. Secrets and passwords are never printed by the test runner.

## Main board

- To place, Placed, and Record tabs, including singles, parlays, results, P&L, and daily/league summaries.
- LocalStorage-backed tab selection, bankroll stake scaling, and alert dismissal.
- Enabled sportsbook app/browser links; write actions remain disabled because the API is read-only.
- Responsive desktop/mobile layout and system light/dark colors recreated with Tailwind/shadcn.
- Admin is not part of this port.

## Lambda Web Function packaging

Build the standalone application and assemble `lambda-package/` with:

```sh
pnpm build:lambda
```

The package contains the standalone ES-module server, a flat self-contained production `node_modules`, static assets, `public/` when present, and an `index.js` launcher with `@aws-sdk/client-ssm` bundled into it. Production modules are installed in an isolated staging directory with pnpm's hoisted linker, `--frozen-lockfile`, `--ignore-scripts`, and no optional dependencies, preserving the exact lockfile versions without pnpm symlinks or a runtime `.pnpm` directory. Environment files, tests, `.neon`, repository metadata, and installation metadata are not packaged. The final self-check rejects every symlink, every hidden entry other than `.next/`, files skipped by the deploy tool, and native binaries not built for Linux arm64; it also requires `next` to resolve from the package root. The command prints the package size and rejects anything over AWS Lambda Web Functions' 512 MB unzipped revision limit.

The launcher maps `AWS_LAMBDA_HTTP_ENDPOINT` to Next.js standalone's `HOSTNAME` and `PORT`, defaulting to `0.0.0.0:3000` only when the Lambda variable is absent. Supply non-secret environment values through the deployment runtime, never files in the package:

| Variable | Required in Lambda | Secret | Purpose |
| --- | --- | --- | --- |
| `AWS_LAMBDA_HTTP_ENDPOINT` | Supplied by Lambda | No | Runtime listen address. |
| `SECRETS_PARAMETER_PREFIX` | Yes for deployed secrets | No | SSM path such as `/gamblinbot/prod/`; unset for local runs. |
| `AWS_REGION` | No | No | SSM Region; defaults to `us-east-1`. |
| `DATABASE_URL` | Loaded from SSM | **Yes** | Pooled Neon connection for the limited production role. |
| `BETTER_AUTH_SECRET` | Loaded from SSM | **Yes** | Auth signing secret. |
| `BETTER_AUTH_URL` | Yes | No | Public HTTPS application origin used by Better Auth. |
| `BETTER_AUTH_TRUSTED_ORIGINS` | Yes | No | Comma-separated exact HTTPS origins. |
| `BACKEND_API_URL` | Yes | No | Valid server-only HTTPS backend origin; no Lambda localhost fallback. |
| `BACKEND_API_KEY` | Loaded from SSM | **Yes** | Required bearer key for the secured production backend. |
| `HOSTNAME`, `PORT` | Set by launcher | No | Next.js listen settings derived from the Lambda endpoint. |
| `NODE_ENV` | Set by launcher | No | Production mode by default. |

When `SECRETS_PARAMETER_PREFIX` is set, the launcher uses the AWS SDK default credential chain to call recursive, decrypted `GetParametersByPath` until all pages are loaded. Only the final path segments `DATABASE_URL`, `BETTER_AUTH_SECRET`, and `BACKEND_API_KEY` are accepted; unexpected names are ignored with names-only warnings. All three are required. Requests time out after five seconds and the client makes at most two attempts. Missing required secrets or SSM failures stop startup before Next.js loads, without printing parameter values. With no prefix, local startup and tests retain the previous environment-based behavior, but production still requires all three values in the process environment.

`DATABASE_URL_UNPOOLED` is also **secret**, but is used for local development and migrations rather than the production runtime. `SENTRY_DSN` remains reserved and unread. There are no `NEXT_PUBLIC_*` variables. In production the launcher reports missing required variables by name and exits before loading Next.js. Invalid or partial auth configuration remains unavailable, and protected pages continue to require an authoritative server-side session. Middleware and Better Auth both build authentication redirects from the configured `BETTER_AUTH_URL`; neither derives a public redirect from the Lambda Host header. Other application redirects remain relative.

The execution role needs only `ssm:GetParametersByPath` on `arn:aws:ssm:<region>:<account-id>:parameter/gamblinbot/prod/*` (substitute the configured path; parameter ARNs omit its leading slash). If SecureString parameters use a customer-managed KMS key, also grant `kms:Decrypt` on `arn:aws:kms:<region>:<account-id>:key/<key-id>`. The AWS-managed `aws/ssm` key normally needs no additional KMS grant. No parameter-write, `DescribeParameters`, or broad wildcard permissions are required.

All rendered HTML and `/api/*` responses use `Cache-Control: private, no-store`; static framework assets remain cacheable. Security headers include HSTS, `nosniff`, a strict-origin referrer policy, and a per-request nonce-based CSP with `frame-ancestors 'none'`. Production CSP does not allow inline scripts or eval. `/api/health` returns `{"status":"ok"}` without contacting auth, the database, or the Python backend.

For a local package smoke test, provide synthetic production-shaped values directly in the process environment and run:

```sh
AWS_LAMBDA_HTTP_ENDPOINT=127.0.0.1:3100 node lambda-package/index.js
```

`pnpm test:lambda:headers` rebuilds and audits the package, copies it to a temporary directory while applying the deploy tool's symlink/hidden-directory/file exclusions, and starts the copy's actual `index.js` on port 3100 with synthetic environment values. It asserts exact security and cache headers on `/api/health`, `/login`, and `/api/auth/get-session`, plus 200 responses for health, login, CSS, and JavaScript. A temporary local HTTPS backend and synthetic signed Better Auth cookies verify authenticated `/api/data` sanitization at multiple depths, exact bearer/request-ID behavior, no forwarded query/cookies/client headers, anonymous 401 rejection, and POST 405 rejection without backend access. TLS verification stays enabled through a command-scoped test CA. The test does not read `.env.local`, contact SSM, use a database, or use real credentials; it stops both child servers and removes all temporary files after the test. `make check` includes this deployment simulation.

Production auth requires HTTPS origins and Secure cookies. Do not weaken those settings to test sign-in over plain HTTP. The health response proves only that the HTTP server is running.

Next.js optionally uses platform-specific SWC and Sharp binaries during builds/image optimization. Both are omitted from the runtime as optional dependencies. Because the app does not use `next/image`, the unused Sharp/libvips pipeline is excluded rather than shipping its Darwin arm64 binaries; adding Next image optimization later requires a Linux arm64 packaging review. The package audit rejects any remaining non-Linux-arm64 native artifacts. Neon Serverless, Drizzle, Better Auth, and the app's WebSocket path are JavaScript. Tailwind, Lightning CSS, Rollup, esbuild, Vite, and Vitest native tooling is development-only and excluded from the package.

## Checks

```sh
pnpm lint                 # ESLint
pnpm typecheck            # strict TypeScript
pnpm run check:versions   # actual resolved Next/React security floors
pnpm test                 # Vitest unit/component tests
pnpm exec playwright install chromium
pnpm run test:e2e         # build, package standalone assets, run browser smoke tests
pnpm test:lambda:headers  # build, audit, and smoke-test a deploy-filtered copy
make check                # complete check wrapper
```

`pnpm db:generate` regenerates local SQL after schema edits and `pnpm db:check` checks migration consistency. Neither command applies a migration. Do not run `drizzle-kit migrate` against shared or production infrastructure without explicit approval.

For a manual standalone run:

```sh
pnpm build
pnpm run prepare:standalone
node .next/standalone/server.js
```

The preparation step copies `.next/static` and `public/` into the standalone output. Playwright starts this packaged server on port 3100 with auth/backend variables cleared; production smoke tests confirm anonymous proxy rejection and preview 404 behavior without needing Python.

## Later phases

A pinned backend OpenAPI release will replace the current local payload types with generated TypeScript/Zod types and move the proxy to versioned endpoints. Real account provisioning, admin/write workflows, Sentry, CloudFront configuration, remote production migrations, and deployment remain later phases. Lambda packaging is implemented, but no AWS resources are managed by this phase.

See `AGENTS.md`, `docs/plan.md`, and `plans/03-main-board.md` for implementation rules and task records.
