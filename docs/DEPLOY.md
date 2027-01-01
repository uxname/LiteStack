# Deploy runbook — backend + frontend

One page for every way this template gets deployed. Commands below are verified
against `backend/Taskfile.yml`, `backend/docker-compose*.yml`,
`frontend/docker-compose*.yml` and `frontend/package.json`.

## How this template deploys

- **No CI, by design.** Every gate lives in the submodules' git hooks
  (`task check` / `npm run check`, plus the push-time test suites). Nothing runs
  on a server after you push — deploying is always an explicit action.
- **Images are plain `docker build`s**, wrapped as `task docker:build` (backend)
  and `npm run docker:build` (frontend).
- **One image runs in every environment — on both sides.** Each server reads its
  configuration from the container's environment when it starts, so an image tag
  names *the code* and nothing else: promote the same tag from dev to staging to
  production and change only the variables around it.
  - The frontend's public values (`VITE_OIDC_*`, `VITE_GRAPHQL_API_URL`,
    `VITE_BASE_URL`, `VITE_SENTRY_DSN`, `VITE_APP_VERSION`, `VITE_APP_ENV`) are
    read at boot by `frontend/src/shared/config/env.ts`, which is the single list
    of them.
  - Five frontend values belong to the **build** instead, on purpose:
    `VITE_MOCK_AUTH` (fake logins must not be switchable on a running container)
    and `VITE_SENTRY_URL` / `VITE_SENTRY_ORG` / `VITE_SENTRY_PROJECT` /
    `VITE_SENTRY_AUTH_TOKEN` (they only upload source maps while building, and
    the token is a real secret that must never reach a container) — see
    [Source maps](#source-maps-for-the-error-tracker).
- **Neither production compose publishes a host port.** Both join an *external*
  network the reverse proxy already runs on, named by `PROXY_NETWORK`
  (default `dokploy-network`), and the proxy reaches the container directly —
  port 4000 on the backend, 3000 on the frontend. A published host port would
  let only one copy of each side exist per machine.
- **Neither app keeps state of its own.** Uploads go to object storage,
  authentication is a bearer token the client carries, cache and jobs live in the
  shared Redis. So the copies differ by container name and nothing else — see
  [Running more than one copy](#running-more-than-one-copy).

Why the shape is this and not another:
[ADR-0005](./adr/0005-horizontal-scaling-and-runtime-frontend-config.md), and on
the backend side `backend/docs/adr/0002-object-storage-and-trusted-client-ip.md`.

## Local development

Two equivalent paths per side — pick one.

Configuration is read from the environment; a `.env` next to the compose file is an
optional convenience, not a requirement (see [ENV-CONTRACT.md](./ENV-CONTRACT.md)). Both
dev compose files stop at `docker compose config`, naming the variable, when a required
value is missing from both — so nothing ever starts half-configured.

**Backend** (`backend/`):

```bash
cp .env.example .env      # or export the same variables — both work
docker compose up -d      # all-in-one: app + Postgres + Redis + Garage + admin dashboards
```

The dev compose is the whole environment: Postgres, Redis, a
[Garage](https://garagehq.deuxfleurs.fr) object store for uploaded files, and
pgweb / RedisInsight / Asynqmon / Garage Web UI behind a Caddy Basic-Auth proxy
(`ADMIN_USER`/`ADMIN_PASSWORD`, host ports
`DB_STUDIO_PORT`/`REDIS_STUDIO_PORT`/`ASYNQMON_PORT`/`S3_STUDIO_PORT`). Garage sets itself up on
the first `up` — a `garage-init` container writes the cluster layout, the access
key and the bucket — so there is no manual step after `up`.

> **Requires Docker Engine 27.4 or newer** for the `garage-init` mount — the reason
> is in `backend/.agents/OPERATIONS.md`.

For code work prefer hot-reload: `task start:dev` (brings up Postgres, Redis and the
Garage object store in Docker via `docker compose up -d db redis garage garage-init`,
then runs the server locally with wgo). First clone: `task setup` starts the same services
and runs codegen; the app applies the migrations itself when it starts. `POST /upload` works out of the box.

**Frontend** (`frontend/`):

```bash
cp .env.example .env      # or export the same variables — both work
docker compose up -d      # SSR container; PORT picks the HOST port, container listens on 3000
```

or the dev server: `npm run start:dev`. The GraphQL types are committed; after a schema
change see [`.agents/CROSS-PROJECT.md`](../.agents/CROSS-PROJECT.md), seam 1.

> **What `npm run gen` needs:** `VITE_GRAPHQL_API_URL` in the environment (exported, or
> in `.env`) and the backend answering at it. The script names whichever is missing.

`frontend/.env` is for local development only. It is excluded from the Docker
build context (`.dockerignore`), so it can never end up inside an image.

**Prototype** (`protokit/`, while the product keeps it — meta ADR-0011):

```bash
docker compose up -d --build   # static build, served on PROTOTYPE_PORT (default 3100)
```

It listens on `127.0.0.1` only; `PROTOTYPE_HOST=0.0.0.0` opens it to the local network,
for a phone (only on a network you trust).

No `.env`, no backend: the prototype simulates its server in the browser, and the image
needs no Node on the host. It is for looking at, never a
deployment ("no active showcase", meta ADR-0011). For work on it, the dev server
in `protokit/prototype` reloads on every edit.

After changing any value, run `scripts/doctor.sh` from the meta root to verify
the cross-project pairs (see [ENV-CONTRACT.md](./ENV-CONTRACT.md)). It reads each value
the way the apps do — exported variable first, then that side's `.env` — so it works with
or without the files.

### Project names, and a stand created before them

Each compose file fixes its project name (`liteend`, `litefront`;
`scripts/rename-project.sh` turns them into the product's own), so two checkouts
in folders called `backend` no longer share containers and volumes. A stand or a
bare server started earlier runs under the folder name (`backend`, `frontend`).
Stop those containers once before the next `up` (`docker ps` shows them;
`docker stop <name>`), or both sets run side by side. The old volumes are kept
but not picked up: to go on with the old local data, run with `-p backend`.
Check first that the volume is this product's and not another checkout's.
Dokploy sets its own project name and is not affected.

## Health probes — which URL to point what at

The backend answers two different questions at two URLs, and they are not
interchangeable. Point each consumer at the right one.

| URL | Answers | Touches | Point at it |
|---|---|---|---|
| `GET /livez` (backend) | "Is this process running?" | nothing external | The **orchestrator's restart probe**. Already the image's `HEALTHCHECK` (`server -healthcheck`) — do not override it. |
| `GET /readyz` (backend) | "Can this copy serve traffic right now?" | Postgres and Redis — **only** those decide the answer; 503 when one is unusable. The heap reading rides along in the body as diagnostics and never changes the verdict. | The **reverse proxy's** traffic gate, so a copy with a broken dependency is skipped instead of being restarted. |
| `GET /health.txt` (frontend) | "Is the SSR server up?" | nothing | Both the image `HEALTHCHECK` and the proxy. It is a static file, so probing it costs no page render. |

The difference matters the moment there is more than one copy: every orchestrator
answers a failed **liveness** probe by killing the container. If liveness pinged
the database, one database blip would restart the entire fleet at once, instead
of briefly draining traffic away from it. Both backend probes propagate the
`X-Request-Id` header (from the request or context) in responses for end-to-end trace
correlation.

**Why only the dependencies decide readiness**, and why the heap reading is reported but
never judged: [`backend/.agents/OPERATIONS.md`](../backend/.agents/OPERATIONS.md).

## Running more than one copy

Both production composes are already shaped for it — no host port, no volume, no
per-copy state — so raising the count is one flag:

```bash
cd backend  && docker compose -f docker-compose.prod.yml up -d --scale app=3
cd frontend && docker compose -f docker-compose.prod.yml up -d --scale app=2
```

The reverse proxy on `PROXY_NETWORK` load-balances across the copies by service
name; gate its traffic on `/readyz` (backend) and `/health.txt` (frontend).
Under Dokploy the same thing is the Application's *replicas* setting.

Three things to get right before you raise the number. Each one fails quietly if
you don't — the stack keeps answering, just wrongly.

### 1. The copies are not on one machine

A copy may sit on a different host from the database, the Redis, the object
storage and the other copies. Every call between them is a call over the network,
and a call over the network is slow sometimes and fails outright sometimes — the
same call between two processes on one machine is neither. So set timeouts and
expect retries on anything crossing a container boundary, and read a slow request
as a network question first. `db_query_slow` lines, and `/readyz` flapping on one
copy but not another, are the usual first symptom (see
`backend/docs/DEBUGGING.md`).

### 2. Copies share the database's connection limit

`DB_POOL_MAX` (default 10) is the pool size of **one** copy. The sizing rule
(owned by `backend/.agents/OPERATIONS.md`):

> replicas x `DB_POOL_MAX` must stay below the Postgres `max_connections` limit
> (default 100)

Leave room under it for migrations, `psql` sessions and the dashboards. Cross the
limit and new connections are refused: copies fail readiness in turn while each
one, on its own, looks perfectly healthy.

### 3. The proxy must APPEND `X-Forwarded-For`, and `TRUSTED_PROXY_HOPS` must match it

The client's address — the rate limiter's key, and the `uploader_ip` stored with every
upload — is read `TRUSTED_PROXY_HOPS` entries from the **right** of `X-Forwarded-For`.
That is a requirement on your proxy, not a property of the header: a proxy that forwards
the request untouched appends nothing, and the app then reads whatever the caller typed.

Per-proxy settings, how to count the hops, a one-request check
against a live deployment, the 5-second budget a proxy health probe must clear, and the
`X-Real-IP` limit: [`backend/.agents/PROXY.md`](../backend/.agents/PROXY.md).

### The next limits: one database, one Redis, vertical growth

Copies of the app are the cheap axis, and it is the only one this template scales
for you. Everything the copies share stays single:

- **One database host.** Every copy talks to the same Postgres. Adding copies
  adds load to it and nothing else; past its limit the next step is a bigger
  machine (vertical growth), then read replicas with the reads routed by hand,
  then splitting the data — in that order, and each step costs more than the one
  before. The connection ceiling above (`replicas x DB_POOL_MAX`) usually bites
  first, and it is a sizing problem, not a scaling one.
- **One Redis.** Cache, rate-limit counters, the Asynq queue and the pub/sub
  behind subscriptions all live in it. It is single by design: a rate limit
  counted in two places is not a rate limit, and a queue split in two loses the
  ordering that makes it a queue. Grow it vertically; cluster mode is a change to
  make deliberately, not a flag to flip. Because the queue is in it, it is **a data
  store, not a cache**: see step 1 below for its settings.
- **Object storage is the exception** — it is already an external service that
  scales on its own, which is exactly why uploads never touch a copy's disk.

So: scale copies until the shared parts are the bottleneck, then grow those
vertically. The stand in `scale/` proves only the first half — that nothing is
pinned to a copy. It says nothing about how big the database can get.

## Production — recommended path: Dokploy

[Dokploy](https://dokploy.com) is a self-hosted PaaS; one server runs the panel,
Traefik, and your containers. Recommended shape:

1. **Databases as Dokploy native services.** Create a **PostgreSQL** service and
   a **Redis** service in your Dokploy project, and configure an **S3
   destination** plus a backup schedule on the Postgres service. Do not run
   production databases from the app compose.
   > 🔒 **queue** — Redis holds the background jobs, so set it up as a database:
   > `appendonly yes`, `maxmemory-policy noeviction` and a persistent volume. The
   > stock image saves only every few minutes to an hour, so a crash there loses the jobs
   > queued since, and an eviction policy meant for caches deletes them without a
   > crash. Neither leaves an error anywhere. Check:
   > `redis-cli CONFIG GET appendonly maxmemory-policy`.
   > 🔒 **secrets** — generate the database and Redis passwords here and let
   > Dokploy hold them. They never belong in a `.env` inside the repo, in a
   > compose file, or in a chat message; `npm run secrets` (gitleaks) is what
   > stops the first two from being committed, and nothing stops the third.
   > 🔒 **bucket backup**, database half — a backup schedule that has never been
   > restored is a guess. Restore one into a scratch database before you need it
   > (see *Backups*); the bucket half is in step 2.
2. **Object storage for uploads.** The backend needs an S3-compatible bucket that
   every copy can reach and the browser can download from: a managed one (AWS S3,
   Cloudflare R2, Backblaze B2, …) or a Garage/MinIO you run yourself. The
   production compose deliberately does **not** contain one — storage is an
   external service, exactly like Postgres and Redis.
   Running your own Garage? Its web UI
   ([garage-webui](https://github.com/khairul169/garage-webui)) belongs next to that
   Garage, not in this compose: turn on `[admin]` there with a real `admin_token`, keep
   port 3903 unpublished, and serve the UI through the same authenticated reverse proxy.
   Mind that the project is archived and gets no more security fixes, while it holds the
   admin token: start it when you need it, or use the `garage` CLI instead.
   > 🔒 **files** — decide `FILE_VISIBILITY` deliberately, now. Leave it
   > `private` unless the files genuinely are public; then the bucket must refuse
   > anonymous reads (that is the default state of every managed bucket — do not
   > "fix" it with a public-read policy) and `S3_PUBLIC_BASE_URL` must be
   > `<public S3 API address>/<bucket>`. Check it from outside with an unsigned
   > request for a real object: anything but 403/404 means the door is open.
   > 🔒 **bucket backup** — the Postgres backup does not cover the bucket. Turn
   > on your provider's versioning or replication, or a scheduled copy to another
   > bucket. The app keeps no second copy of a file, so a deleted object is gone.
3. **Identity server.** Sign-in, and with it every account, lives in an external OIDC
   server (the template is written against [Logto](https://logto.io)): either its cloud or
   one you run as its own Dokploy service with its own PostgreSQL. One tenant per
   environment, never the shared public tenant of `frontend/.env.example`: that is a
   development sandbox. Register the API resource (→ `OIDC_AUDIENCE`) and the SPA
   (→ `VITE_OIDC_CLIENT_ID`, with this environment's `/callback`).
   > 🔒 **accounts backup** — if you run it yourself, back up its database and its signing
   > keys and secrets like the app's own database, and restore them once. A profile is
   > found by the account id the identity server issued (`profiles.oidc_sub`). Lose that
   > server and people who register again get new ids: everybody sees an empty profile
   > and the old data has no owner, even though the app's own backup is fine.
4. **Backend as a Dokploy Application.** Either build type *Dockerfile* pointed
   at the backend repo (Dokploy builds `backend/Dockerfile` on deploy), or
   provider *Docker image* pulling a prebuilt `liteend` image from your registry
   (see the registry flow below). Set the runtime env in Dokploy:
   `DATABASE_*` and `REDIS_*` pointing at the two Dokploy services (use their
   internal hostnames), the `S3_*` set from step 2, plus `NODE_ENV=production`,
   `CORS_ORIGIN` (the frontend origin), the `OIDC_*` set, and `ADMIN_USER` /
   `ADMIN_PASSWORD` (the Basic Auth of the dev pages, which ship in production —
   the app refuses to boot on the `admin` default). Attach a domain;
   Traefik terminates TLS.
   An Application does not read `docker-compose.prod.yml`, so set its limits here
   too: memory (512 MB) and CPU (1.5) under resources, and the **stop grace period** at
   30 seconds: the app drains requests for up to 15 s and jobs for up to 8 s, and Docker's
   default kills it after 10.
   > 🔒 **sign-in** — `OIDC_MOCK_ENABLED` must be absent or `false`: the app
   > refuses it unless `NODE_ENV` is `development` or `test`, and refuses any
   > `NODE_ENV` other than `development`, `test` or `production` (run staging as
   > `production`). That is the last line of defence, not the plan: mock auth
   > makes every anonymous request an ADMIN. `OIDC_AUDIENCE` is the **API
   > resource indicator** — never the SPA's client id (an ID token carries that
   > as its audience, and the API refuses ID tokens). Confirm `OIDC_AUDIENCE`
   > and `OIDC_ISSUER` are this environment's, not a copied staging pair.
   > 🔒 **limits** — `TRUSTED_PROXY_HOPS` must equal the number of proxies
   > actually in front of the app (Traefik alone: 1; Cloudflare in front of it:
   > 2). Too high and any caller can forge a fresh rate-limit bucket per request;
   > too low and everyone behind the proxy shares one. `DB_POOL_MAX` × replicas
   > must stay under the database's `max_connections`. Both checks are in
   > *Running more than one copy* above.
5. **Frontend as a Dokploy Application.** Build type *Dockerfile* on the frontend
   repo, or provider *Docker image* for a prebuilt `litefront` tag — the same tag
   works for every environment. Set that environment's public values as runtime
   variables: `VITE_OIDC_AUTHORITY`, `VITE_OIDC_CLIENT_ID`,
   `VITE_OIDC_REDIRECT_URI`, `VITE_OIDC_SCOPE` and `VITE_GRAPHQL_API_URL` are
   required; `VITE_OIDC_API_RESOURCE`, `VITE_BASE_URL`, `VITE_SENTRY_DSN`,
   `VITE_APP_VERSION` and `VITE_APP_ENV` are optional. Miss a required one and the server refuses to
   start, naming it in the log. Set memory and CPU limits here too, as in the frontend's
   `docker-compose.prod.yml`.
   > 🔒 **environment** — these values are what tells one environment from
   > another, and an image cannot. A staging frontend pointed at the production
   > API looks perfectly healthy while writing real users. Read the deployed
   > values back in Dokploy after the first deploy, not the ones you meant to set.
6. **Env + security checklist:** every must-match pair lives in
   [ENV-CONTRACT.md](./ENV-CONTRACT.md). Run through it before the first deploy,
   together with the 🔒 checks above — they are listed once here so nothing
   depends on reading the steps in order:

   | Check | What "done" looks like |
   |---|---|
   | **sign-in** | `NODE_ENV=production`, `OIDC_MOCK_ENABLED` off, `OIDC_AUDIENCE` is the API resource, `OIDC_*` values belong to this environment, a real login works end to end |
   | **admin** | `ADMIN_USER` / `ADMIN_PASSWORD` set to your own values (the dev pages `/playground`, `/dev`, `/docs`, `/openapi.yaml` ship in production) |
   | **files** | `FILE_VISIBILITY` chosen on purpose; in `private` an unsigned request for a real object answers 403/404 from outside |
   | **secrets** | Every password and key lives in the deployment platform, not in the repo; `npm run secrets` is clean |
   | **bucket backup** | Postgres backup scheduled *and* restored once (step 1); the bucket has versioning, replication or a scheduled copy (step 2); copies are on another machine |
   | **accounts** | The identity server is your own, separate per environment, and its database and keys are backed up *and* restored once (step 3) |
   | **queue** | Redis answers `appendonly yes` and `maxmemory-policy noeviction`, and its data is on a persistent volume (step 1) |
   | **limits** | `TRUSTED_PROXY_HOPS` matches the real chain; replicas × `DB_POOL_MAX` < `max_connections` |
   | **environment** | `CORS_ORIGIN`, `VITE_GRAPHQL_API_URL` and the database host read back from the running deployment are this environment's |

## Registry flow — build on one machine, run on another

Conventions (both sides): `IMAGE_REGISTRY` is a prefix **with a trailing
slash**, `IMAGE_TAG` defaults to `latest` for local builds only: the production compose files refuse to start without it, so a forgotten tag stops the deploy instead of pulling `latest`. Any registry works: GitHub
(`ghcr.io/acme/`), a Docker Hub namespace (`docker.io/acme/`), or self-hosted
(`registry.acme.com:5000/acme/`); empty means Docker Hub top-level. Private
registry? `docker login` on the BUILD host before pushing and on the RUN host
before pulling (pulling public images needs no login).

```bash
# Backend — produces <IMAGE_REGISTRY>liteend:<IMAGE_TAG> (<name>-api in a renamed product)
cd backend
IMAGE_REGISTRY=ghcr.io/acme/ IMAGE_TAG=v1.2.0 task docker:build
IMAGE_REGISTRY=ghcr.io/acme/ IMAGE_TAG=v1.2.0 task docker:push

# Frontend — produces <IMAGE_REGISTRY>litefront:<IMAGE_TAG> (<name>-web in a renamed product)
cd frontend
IMAGE_REGISTRY=ghcr.io/acme/ IMAGE_TAG=v1.2.0 npm run docker:build
IMAGE_REGISTRY=ghcr.io/acme/ IMAGE_TAG=v1.2.0 npm run docker:push
```

On the target host (compose reads the same two variables from `.env`; the same
tag is the right one for every environment):

```bash
cd backend
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d

cd ../frontend
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

or point a Dokploy Application's *Docker image* provider at the pushed image.
Both `docker-compose.prod.yml` files have **no `build:` on purpose** — a failed
pull fails the deploy instead of silently rebuilding from whatever source sits
on the host. Building and running on the **same** machine (no registry) is
simply `task docker:build && docker compose -f docker-compose.prod.yml up -d`
(backend) or `npm run docker:build && docker compose -f docker-compose.prod.yml
up -d` (frontend).

**Registry-flow rules (both sides):**

- **Always `pull` before `up -d`.** If the tag was not re-pushed, pull returns
  the same digest and `up -d` recreates nothing — a green-looking deploy that
  ships last week's image. Verify what actually runs:
  `docker compose -f docker-compose.prod.yml images`.
- **Tag the code, not the environment** (`v1.2.0`, a commit sha). One tag is
  meant to run everywhere, so promoting to production means pointing production
  at the tag staging already proved. **Avoid a floating `latest`:** two hosts
  pulling `latest` a week apart run different code and neither can say which, and
  rolling back needs an immutable tag to roll back *to*.
- **Roll back** by re-upping the previous tag (shell vars override `.env`):
  `IMAGE_TAG=v1.1.0 docker compose -f docker-compose.prod.yml pull &&
  IMAGE_TAG=v1.1.0 docker compose -f docker-compose.prod.yml up -d`.
  Backend caveat: migrations are forward-only (embedded goose has no down
  path), so rolling the image back does NOT roll the schema back. A release whose
  migrations only *add* can be rolled back freely. One that renames or drops something
  cannot: the old version fails on every query that names the old column while `/readyz`
  stays green. The rule that avoids it (add now, drop in the next release) is in
  [`backend/.agents/ARCHITECTURE.md`](../backend/.agents/ARCHITECTURE.md) → "A migration".
  Under Dokploy the same step is redeploying the Application with the previous image tag.
  The frontend's `VITE_APP_VERSION` is a separate variable from the image tag: set it back
  too, or errors in the error tracker are filed under the release you rolled back from.
- **Take a database backup right before a release that carries a migration.** If it has to
  be undone after all, there are two ways back: a new migration that repairs it, which
  keeps everything written since, or that backup, which loses it
  ([Restoring the database](#restoring-the-database)).
- **`up -d` recreates the containers**, so plain compose has a gap of a few seconds; a
  rolling update needs an orchestrator (Dokploy's Swarm mode).
- **A long migration runs separately.** The port opens only after the migrations, and the
  image's `HEALTHCHECK` waits ten minutes for it. An orchestrator restarts a container
  that takes longer, the database rolls the unfinished migration back, and it starts
  over. Run such a one by hand first (`task db:migrate` against the production
  `DATABASE_*`), then deploy.
- **Point every environment at its own database.** Outside production an empty
  backend `CORS_ORIGIN` allows every origin, so a stack wired to the wrong
  database looks completely healthy while recording real users into it. The
  `.env` on the host is what decides this — check it, not the image tag.
- **Config on the run host.** Both prod composes read a `.env` next to the
  compose file OR plain exported variables, and both fail loudly at
  `docker compose config` time, naming the missing variable, instead of booting
  half-configured.

## Production without Dokploy (bare VPS)

Both sides run behind one reverse proxy of your own (Caddy, Traefik, nginx). It
owns TLS and the public ports; the app containers publish nothing.

1. **Create the proxy network once** and run the proxy on it:

   ```bash
   docker network create dokploy-network     # any name; set PROXY_NETWORK to match
   ```

2. **Backend:** `backend/docker-compose.prod.yml` runs the **app only** — no
   database, no Redis, no object storage on purpose. Provide your own and point
   `DATABASE_*`, `REDIS_*` and `S3_*` at them through `.env` or exported
   variables, and set `ADMIN_USER` / `ADMIN_PASSWORD` of your own (the app
   refuses the `admin` default in production). `S3_USE_SSL=true` when the
   storage is reached over a network you do not own. The compose file pins
   `NODE_ENV: production` and `OIDC_MOCK_ENABLED: "false"` itself, so a `.env`
   copied from `.env.example` cannot turn it into a mock-auth deployment.
   Mind name resolution: a service name from a *neighboring* compose
   project (e.g. `db`) only resolves if both projects share a network — otherwise
   use the host's address.
   Redis and the identity server need the same care as in steps 1 and 3 of the Dokploy
   path above.
3. **Frontend:** `frontend/docker-compose.prod.yml` runs this environment's
   variables against any `litefront` tag. To run the source in this checkout
   instead, `frontend/docker-compose.yml` has `pull_policy: build` and rebuilds
   on every `up`.
4. **Point the proxy at `liteend:4000` and `litefront:3000`** on that network,
   and health-gate them on `/readyz` and `/health.txt`. With several copies,
   Docker's DNS returns every copy's address for the name, which is how the
   proxy load-balances across them.

   Use those two names, **not** the bare `app`. Both prod composes name their
   service `app`, so on one shared network `app` resolves to *both* sides at
   once and a proxy asking for `app:4000` can be handed the frontend container.
   Each file therefore adds a per-side network alias (`liteend` / `litefront`);
   the service's own `app` alias stays, it is simply ambiguous. In a product renamed by
   `scripts/rename-project.sh --name <name>` the two names, of the images as well as the
   aliases, are `<name>-api` and `<name>-web`. `scale/` shows
   the same shape with its own per-copy names (`backend-a`, `frontend-a`, …).

`scale/` in this repo is a working example of exactly this shape — two copies of
each side behind one Caddy. Read its `Caddyfile` as a wiring reference only, not
a starting point to copy: it runs with `NODE_ENV=development` and mock
authentication on purpose, it trusts `X-Forwarded-For` from any private range,
and it serves the object store's S3 API under the app's own origin
(`/uploads/*`, read-only there). In production, give the storage its own host
name rather than a path under the app's domain, and set `trusted_proxies` to
the addresses of the proxies you actually run.

**Content-Security-Policy.** The frontend sends a nonce-based CSP built at
runtime from its `VITE_*` values: scripts from its own origin and the per-request
nonce only; connections to `VITE_GRAPHQL_API_URL`'s origin, `VITE_OIDC_AUTHORITY`'s
origin and the Sentry DSN's origin; framing by itself only. A proxy should not add
a second, stricter `Content-Security-Policy` on top. A derived product that loads
a third-party script or calls another origin extends `src/shared/config/csp.ts`.

## Where uploaded files live

Uploads go to S3-compatible object storage — the one place every copy can reach.
Two addresses configure it, and they are almost never the same value:

- `S3_ENDPOINT` — the storage as **the app** sees it, from inside the network.
- `S3_PUBLIC_BASE_URL` — the prefix of the link **the browser** follows from
  outside. A file's address is this value plus `/` plus the object key, and that
  address is what the backend stores and signs links for. Whether it ends in the bucket
  name depends on the mode below.

Plus `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET` (default `uploads`)
and `S3_USE_SSL` (`true` only when `S3_ENDPOINT` is https).

**Who may read a file is `FILE_VISIBILITY`, and the default is `private`.**

- **`private`** — the bucket refuses anonymous readers. Every download goes
  through a link the API signs on the spot, valid for `FILE_LINK_TTL_MINUTES`
  (default 60). A link that leaks — in a chat, a cache, a screenshot — stops
  working. Shorten it for files worth more than an avatar, but keep it above the
  lifetime of any page that shows those files, or the images break with nothing
  in your logs. `S3_PUBLIC_BASE_URL` must then be `<public S3 API address>/<bucket>`,
  because that is the exact prefix a signature is made for, and a proxy in front
  of it must pass `/<bucket>/*` through **unchanged**: rewrite the path or the
  `Host` header and every file answers `SignatureDoesNotMatch`.
- **`public`** — the bucket is world-readable and links never expire. Right for
  files that genuinely are public (an avatar on a public profile), wrong for
  anything a user would expect to be private: the URL is unguessable, and
  unguessable is not access-controlled. `S3_PUBLIC_BASE_URL` is then whatever address
  serves the bucket: with Garage's web endpoint the **host** names the bucket and the
  path stays empty, and a bucket name there makes every link dead.

Changing the mode is two steps: the variable changes what the app hands out, and
`docker compose up -d` re-runs the storage init that opens or closes the bucket.
`scripts/doctor.sh` reports the mode a machine is configured for, and warns on
`public`. Why it works this way: [backend ADR-0003](../backend/docs/adr/0003-files-are-private-and-served-through-signed-links.md).

Back the bucket up with your storage provider's own tooling; the app never keeps
a second copy.

**Restoring the bucket.** Practise it once before you need it. Two ways to have
something to restore from: turn on the provider's object versioning, or copy the bucket
on a schedule to a bucket at another provider. A plain `rclone sync` is not a backup: it
also deletes from the copy whatever was deleted or overwritten in production. Keep the old
versions with `--backup-dir`, as in this script, run daily from cron like the database
dump above (set `SRC` and `DST`, for example `SRC=prod:uploads DST=backup:uploads-backup`):

```bash
#!/bin/sh
# bucket-backup.sh: DST/current mirrors SRC; what a run would delete or overwrite is moved
# to DST/old/<time of the run> and kept KEEP_DAYS days. Needs GNU date.
set -eu
rclone sync "$SRC" "$DST/current" --backup-dir "$DST/old/$(date -u +%F_%H%M%S)"

# By folder name, not --min-age: a moved object keeps the date it was uploaded.
cutoff=$(date -u -d "${KEEP_DAYS:-30} days ago" +%F)
rclone mkdir "$DST/old"
rclone lsf --dirs-only "$DST/old" | while read -r dir; do
  if [ "$dir" \< "$cutoff" ]; then rclone purge "$DST/old/$dir"; fi
done
```

To restore:

1. Stop the backend copies (as in "Restoring the database", step 1), so nothing writes
   while you copy. Pause the backup job too: after a loss, its next runs only count down
   the retention of the old versions.
2. Copy the last backup back: `rclone copy "$DST/current" "$SRC"`.
3. A file deleted or overwritten before that backup is under `old/`. Find it with
   `rclone lsf -R "$DST/old"` and copy it to its key:
   `rclone copyto "$DST/old/<time>/<key>" "$SRC/<key>"`. To return everything to the moment
   of a database dump, copy every `old/<time>` folder newer than the dump over the bucket,
   newest first: `rclone copy "$DST/old/<time>" "$SRC"`.
   With provider versioning instead of the script, restore the previous version of each lost
   object in the provider's console.
4. Check one file: ask the API for a signed link to a known file (an avatar is the easiest)
   and open it; a 200 with the right image means the keys and the rows still agree.
5. Start the backend copies again and resume the backup job.

Restore the database and the bucket from the same moment when you can: a row that points
at a missing object shows as a broken file, and an object with no row is an orphan (see
the known limit below).

**Known limit: orphaned objects, and nothing collects them.** An upload is two
steps — write the object to the bucket, then insert the row that points at it —
and the two cannot be one transaction; object storage has no transaction to join.
Two ways an object ends up with no row pointing at it:

1. **The gap between the steps.** A failed insert does trigger a best-effort
   delete of the object just written, but "best effort" is the whole guarantee:
   kill the process, or lose the network to the storage, in that gap and the
   object stays.
2. **A write that fails after it succeeded.** The storage can time out *after*
   the bytes have landed — the app is told "failed" about an object that exists.
   It is left alone deliberately: deleting it would mean one more call, with one
   more timeout, against the same storage that is already not answering, on
   every single failing upload.

What does hold on every failure path is the invariant that matters: **no row
ever points at an object that is not there.** A leftover object is invisible and
costs storage; a row pointing into nothing would be a broken image in somebody's
profile.

The app deletes one kind of file itself: an avatar its owner replaced or removed
(backend ADR-0006). If that deletion fails, the file stays and the log says
`replaced avatar was not deleted`.

There is no sweeper in the app and no lifecycle rule on the bucket, so the cost
is storage and only storage — an unreferenced key is a UUID nobody has. If a
bucket ever grows in a way the row count cannot explain, the two ways out are a
lifecycle rule on the storage side (expire objects under a prefix) or a scan
that lists keys and looks each one up in the column holding the file URLs.
Neither is set up for you.

## Observability

Errors, logs, metrics, traces, product analytics and alerts go to one shared
observability server (OpenObserve + GlitchTip + Rybbit). How to deploy it, and how
a derived project connects to it: [observability/](./observability/README.md).
The template itself needs only `VITE_SENTRY_DSN` (the GlitchTip project's DSN) and
`VITE_APP_ENV` on the frontend to start reporting errors.

### Source maps for the error tracker

A production build emits no source maps unless it is given an upload token. With
one, `npm run build` emits *hidden* maps (no `sourceMappingURL` in the shipped JS),
uploads them to the error tracker as a debug-ID artifact bundle — verified against
GlitchTip 6.1 — and deletes the browser maps before anything is packaged:

```bash
VITE_SENTRY_URL=https://glitchtip.example.com \
VITE_SENTRY_ORG=<org-slug> VITE_SENTRY_PROJECT=<project-slug> \
VITE_SENTRY_AUTH_TOKEN=… \
NODE_ENV=production npm run build
```

The token comes from GlitchTip → Profile → Auth Tokens with the `project:releases`
scope. It is a real secret: never put it in `.env.example`, a compose file or an image.

The Docker image takes the same four values as build args of its *build* stage
(from `frontend/`):

```bash
docker build \
  --build-arg VITE_SENTRY_URL=https://glitchtip.example.com \
  --build-arg VITE_SENTRY_ORG=<org-slug> --build-arg VITE_SENTRY_PROJECT=<project-slug> \
  --build-arg VITE_SENTRY_AUTH_TOKEN="$VITE_SENTRY_AUTH_TOKEN" \
  -t "${IMAGE_REGISTRY:-}litefront:${IMAGE_TAG:-latest}" .
```

The pushed image carries none of them — its runtime stage starts from a fresh `FROM`
— but the token stays in the build machine's local Docker cache, so build on a machine
you trust and prune the cache if it is shared. (A BuildKit secret would avoid even
that, but Docker without buildx rejects `RUN --mount`, and the image must build
there.) `npm run docker:build` passes no args, so its images report minified stacks.

## Backups

Three things hold data people cannot get back: the app's database, the bucket, and the
identity server's database with its keys. Before you go live, decide two numbers and
write them down here for your product: how much data you may lose (it sets how often you
back up) and how long you may be down (it sets how well you must have practised).

- **A copy on the same server is not a backup.** Send it to another machine or an S3
  bucket at another provider.
- **Keep the settings too.** If all secrets live only in Dokploy, they die with it: back
  up Dokploy itself (it has a backup of its own web server) or keep a copy of every variable in
  a password manager.

Dokploy's Postgres backups do the first by themselves (step 1). Without Dokploy, put this
in a file and let cron run **the file**: in a crontab line `%` means a line break, so a
`$(date +%F)` written there breaks the command, and cron does not have your `DATABASE_*`
either.

```bash
#!/bin/sh
# /opt/backup/db.sh, run daily: 15 3 * * * /opt/backup/db.sh || echo "backup FAILED"
# The "|| echo" only helps when cron can send mail. For a silent failure, set
# HEARTBEAT_URL (below): a monitor that expects a ping each day alerts when none comes.
set -eu
umask 077                              # the dump is personal data: readable by its owner only
set -a; . /opt/backup/env; set +a      # DATABASE_*, see below
mkdir -p /var/backups/app
out="/var/backups/app/backup-$(date +%F).dump"
# PGPASSWORD + discrete flags, not a postgres:// URI: a password with #, @, / or
# spaces breaks the URI form. Custom format compresses itself.
PGPASSWORD="$DATABASE_PASSWORD" pg_dump \
  -h "$DATABASE_HOST" -p "$DATABASE_PORT" -U "$DATABASE_USER" -d "$DATABASE_NAME" \
  -F c -f "$out.part"
mv "$out.part" "$out"                  # a half-written dump never looks finished
# Off this machine; replace with your own target.
rsync -a "$out" backup@other-host:app/
find /var/backups/app -name 'backup-*.dump' -mtime +14 -delete
# Last line on purpose: the ping only goes out when every step above succeeded.
[ -z "${HEARTBEAT_URL:-}" ] || curl -fsS -m 10 "$HEARTBEAT_URL" >/dev/null
```

`/opt/backup/env` is read by the shell, so put **every value in single quotes**; without
them a `$`, a `#` or a space in a password changes it or stops the script. (A single quote
inside a value is written `'\''`.) Then `chmod 600 /opt/backup/env`.

```sh
DATABASE_HOST='db.internal'
DATABASE_PORT='5432'
DATABASE_USER='postgres'
DATABASE_PASSWORD='p#s$w d'
DATABASE_NAME='postgres'
HEARTBEAT_URL=''   # optional: a ping URL from a cron monitor (healthchecks.io or similar)
```

### Restoring the database

Everything written after the backup is lost. The steps go in this order, in one shell; if a
command fails, stop there and do not go on to the next step.

**1. Stop every copy of the backend** and leave it stopped until step 6. A running copy
writes into a half-restored database. Without Dokploy, in `backend/` (in Dokploy, press
*Stop* on the Application):

```bash
docker compose -f docker-compose.prod.yml stop
```

**2. Choose the backup and prove that it can be read**, before anything is deleted:

```bash
umask 077
set -a; . /opt/backup/env; set +a
export PGHOST="$DATABASE_HOST" PGPORT="$DATABASE_PORT" PGUSER="$DATABASE_USER" \
  PGPASSWORD="$DATABASE_PASSWORD" PGDATABASE="$DATABASE_NAME"
good=/var/backups/app/backup-2026-08-13.dump      # <- the one you want back
pg_restore -f /dev/null "$good" && echo "backup is readable"
```

**3. Save the broken state.** It is the way back from a mistake in the next steps, and it
holds what was written since the backup:

```bash
broken="/var/backups/app/broken-$(date +%F-%H%M%S).dump"
pg_dump -F c -f "$broken" && pg_restore -f /dev/null "$broken" && ls -l "$broken"
```

**4. Empty the database.** Go on only if step 3 listed the file. Without this step the
restore fails or leaves the new release's tables behind: `pg_restore --clean` removes only
what the backup knows about.

```bash
psql -v ON_ERROR_STOP=1 -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public'
```

**5. Restore**, all or nothing, and look at the result: the migration version and the
number of users.

```bash
pg_restore --single-transaction --exit-on-error -d "$PGDATABASE" "$good" && echo "restored"
psql -c 'SELECT (SELECT max(version_id) FROM goose_db_version) AS version, (SELECT count(*) FROM profiles) AS users'
```

If it failed, the database is empty: repeat this step. To return to where you were instead,
also after a restore that worked, run steps 4 and 5 with `"$broken"` in place of `"$good"`
and start the newer version in step 6.

**6. Start the version that made the backup**, not the one you are undoing: that one would
run its migration again. At least five minutes must have passed since step 1, so that no
profile cached in Redis outlives the restore.

```bash
IMAGE_TAG=v1.1.0 docker compose -f docker-compose.prod.yml up -d --wait
```

**7. Check:** `/readyz` answers 200, an existing user can sign in and sees their profile,
and one uploaded image opens. Keep the `broken-…` file until you are sure; the script above
never deletes it.

Whatever tool you restore with, a Dokploy button included, steps 1, 3 and 4 come first. On a
new, empty server skip steps 1, 3 and 4.

### When the whole server is gone

Bring things back in this order: the identity server
(its database and keys), Postgres, the bucket, an empty Redis (queued jobs and caches are
lost), the backend, the frontend. Then sign in as an existing user and open one uploaded
image: that one check crosses all of them. If the bucket is older than the database, some
links point at missing files; if it is newer, some files are unreferenced, which is
harmless, and avatars replaced or removed since the database backup are gone from it. Rehearse it once before you need it.

How to delete one person's data, backups included:
[`backend/.agents/OPERATIONS.md`](../backend/.agents/OPERATIONS.md) → "Personal data".

Migrations run themselves when the backend starts, under a Postgres advisory
lock, so several copies booting at once against an empty database queue up
behind one another instead of racing.
