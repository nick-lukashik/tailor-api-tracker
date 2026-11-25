# tailor-api-tracker

A service of Tailor (a CV per vacancy) that keeps **a person's pool**: which vacancies of the shared base the person took, one application per person and vacancy, its status with history, notes, the owner's triage group (A/B/C/D) and priority, and the latest match of `tailor-api-generator`. "Applied to this company before" is answered here. So are the rest of the owner's old spreadsheet: interviews, tasks from mail, "no answer?", the weekly funnel and the day's list. The base of vacancies itself belongs to `tailor-api-catalog`; this service keeps a copy of what it needs from the catalog's events.

Built from [`nest-starter`](https://github.com/nick-lukashik/nest-starter) (`.template-version`) with RabbitMQ (outbox, inbox, consumers) from [`nest-example`](https://github.com/nick-lukashik/nest-example). No pg-boss: every change is made in the request's or the consumer's own transaction.

## Getting started

```sh
pnpm install
pnpm infra:up        # Postgres :5432 and RabbitMQ :5672 (app/app)
pnpm env:local       # .env from .env.example: port 4005
pnpm db:migrate
pnpm dev
pnpm verify          # lint + typecheck + build + test (Docker, or TEST_DATABASE_URL and TEST_RABBITMQ_URL)
```

## Environment

| Variable                                                                                                | Default                              | What                                                                    |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------- |
| `DATABASE_URL`, `RABBITMQ_URL`                                                                          | none (secrets)                       | this service's Postgres, the platform's RabbitMQ                        |
| `ACCESS_MODE`, `ID_JWKS_URL`, `TOKEN_ISSUER`, `TOKEN_AUDIENCE`                                          | `token`, the platform's              | as in tailor-api-profile                                                |
| `CATALOG_URL`                                                                                           | `http://tailor-api-catalog.prod.svc` | tailor-api-catalog, for a vacancy the copies have not seen yet          |
| `CATALOG_TOKEN`                                                                                         | required                             | the `INTERNAL_API_TOKEN` of tailor-api-catalog (at least 32 characters) |
| `NODE_ENV`, `PORT`, `LOG_LEVEL`, `APP_VERSION`, `METRICS_PORT`, `TRUST_PROXY_HOPS`, `SHUTDOWN_DELAY_MS` | as in nest-starter                   | `PORT` 4005 locally                                                     |

## The pool

- **An application** is a person and a vacancy of the base, once per pair (`409` with `applicationId` on a second add). Its status is one of `new`, `to_apply`, `applied`, `hr`, `tech`, `final`, `offer`, `rejected`, `ghosted`, `skipped`; every change of status, group, priority, notes or CV variant is a row of its history, and a new status is announced. A change may name `baseRevision`; a stale one is a `409` with `currentRevision`.
- **Copies of vacancies** (`vacancy_snapshots`) come with `catalog.vacancy.upserted.v1` and `closed.v1` (which carry the summary); a vacancy added before this service listened is asked once from the catalog's internal card route.
- **The latest match** comes with `generator.match.ready.v1`: group, fit, score, whether the base CV covers the musts, missing skills, red flags. The list filters by it (`fit`).
- **Applied before**: the person's applications to the same company (`companyKey`: no legal form, no punctuation, as the catalog's soft duplicates) with a status at or past `applied`.

## The import of the queue sheet

`POST /api/v1/applications/imports/queue` takes the rows of the owner's sheet «Очередь» after the gateway sent their links to `tailor-api-sources` (each row with the `rawId` its link became). One application per row number (`externalRef = queue:<№>`):

- group A–D (`?` and others go to the notes), priority, status (`Не начато` → `new`, `Отправлено` → `applied`, `Пропущено` → `skipped`; an unknown one stays in the notes), «Что учесть» as notes, «Резюме» `С …` / `Без …` (with or without the CV's AI-only part) as the CV variant, and every other column kept as it was (`imported.columns`);
- a row with a raw item waits (`rawId`, no vacancy); `catalog.vacancy.upserted.v1` of that raw item gives it the vacancy and announces `tracker.application.created.v1`;
- a row whose vacancy the person already has points at that application (`sameAs`) and keeps no vacancy of its own;
- a second import refreshes the sheet's columns and links what became a vacancy; status, group, priority and notes stay as the person set them.

## The agenda

What the spreadsheet did besides the queue (`src/agenda/`):

- **Interviews** are events of an application: a day, the start and end as instants with the zone they were agreed in (or only the day), a stage (`hr`, `tech`, `live_coding`, `test_task`, `final`, `offer`), a result (`waiting`, `passed`, `rejected`, `ghosted`, `cancelled`), where it went wrong, the reason of a no, the next step. Adding one, or changing its stage or result, moves the application on if it is behind (`hr` → `hr`, skills stages → `tech`, `final`, `offer`; `rejected` / `ghosted` from any live status): a status change with `cause: interview`, announced as any.
- **Tasks** from mail (a test, a video or AI interview, a form, a homework; the sheet's «Живой процесс» and «Осторожно» too): of an application or on their own with the company, with what they ask, what to do, `todo` / `done` / `skipped`.
- **"No answer?"**: an application at `applied` … `final` with nothing for `followUpDays` (default 10; a status, an interview, a task, a follow-up count as something, `activity_at`) and no interview from today on. It is a list in the day; Tailor never changes the status. `POST …/follow-up` records that the person wrote and starts the clock again.
- **The funnel** by week, Monday to Sunday in the person's zone: applications, HR screens, tech interviews, tech passed, offers, with conversions against the goals (default 8 %, 50 %, 50 %). Each application counts once per figure, in the week it first got there: a status change the person made counts every figure up to its status (`final` is "tech passed"), and only it counts as an application; an interview counts from its own day every figure from HR up to its stage (a passed skills stage is "tech passed"). Status changes of an import or of an interview are not counted again. A week takes the figure the person recorded by hand (the sheet's import) where its cell was filled, else Tailor's count; both are in the response. A record longer than a week (the sheet's estimate of months) is a period of its own, outside the weeks and the total.
- **The day** (`GET /today`): what to apply to (new or to apply, an open vacancy, a group: the person's, else the match's), group A first, then priority, then fit, then the oldest, each group up to its daily limit after today's applications (default C 2, D 0, the others none; Saturday and Sunday up to 10 in all); "no answer?"; interviews today and tomorrow; open tasks.
- **Settings** per person: zone, `followUpDays`, goals, daily limits, a total for weekdays and for the weekend. Defaults until the first change.

## The import of the other sheets

`POST /api/v1/imports/sheets` takes «Воронка», «Собеседования» and «Почта: тесты и интервью» as JSON, in one transaction:

- the funnel's goals into the settings; each row by its period (`12–15.11`, `30.11–06.12`, `28.12–03.01` into the next year, `Сен–ноя (оценка)` as whole months and an estimate); the «Итого» row is not stored; a second import replaces a period's figures;
- an interview finds its application by company (the cell's part before `—`, compared as the catalog does), one at or past `applied` first; with none, a new application with no vacancy and the cell as its label; its time is the row's, else the first `13:30–14:15` its «Следующий шаг» names, in the file's zone;
- a task goes to the application only when exactly one at that company got as far as `applied`, else it stays on its own with the company;
- interviews and tasks are found again by day, company and stage or ask, and a second import keeps them as they are. A stage or a period it cannot read is in `problems`; «Скинуть описание» is not imported: the needs-text links are the sources' items in `needs_text` (the gateway lists them).

## API

Every route needs the `tailor` role. The web reaches them through `tailor-api-gateway` (`/api/v1/pool`).

| Method and path                                                                                                            | Response                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/applications`                                                                                                 | the pool, `sort` `queue` (group A first, then priority, then the oldest; default), `newest`, `status_changed`; filters `status`, `group` (`none` too), `fit` (`none` too), `waiting`, `sameAs=true`, `q`; `limit` (1–200, 50), `cursor`, `total` |
| `POST /api/v1/applications` `{ vacancyId, status?, group?, priority?, notes?, cvVariant? }`                                | 201 the application; 404 for a vacancy the catalog does not have; 409 when it is in the pool                                                                                                                                                     |
| `GET /api/v1/applications/:id`                                                                                             | the application, its history, the person's applications to the same company at or past `applied`, the rows that are the same as it                                                                                                               |
| `PATCH /api/v1/applications/:id` `{ baseRevision?, status?, group?, priority?, notes?, cvVariant? }`                       | the application                                                                                                                                                                                                                                  |
| `GET /api/v1/applications/applied-before?company=…` or `?vacancyId=…`                                                      | `{ companyKey, items }`                                                                                                                                                                                                                          |
| `POST /api/v1/applications/imports/queue` `{ source, rows }`                                                               | `{ created, updated, outcomes: { linked, waiting, same_as, no_vacancy }, items }`                                                                                                                                                                |
| `POST /api/v1/applications/:id/interviews`, `PATCH /api/v1/interviews/:id`, `GET /api/v1/interviews?from&to&applicationId` | an interview (the application moves on, see "The agenda"); the list by day with each interview's application                                                                                                                                     |
| `POST /api/v1/tasks`, `PATCH /api/v1/tasks/:id`, `GET /api/v1/tasks?status&applicationId&standalone`                       | a task from mail; the list, the oldest mail first                                                                                                                                                                                                |
| `POST /api/v1/applications/:id/follow-up` `{ note? }`                                                                      | the application; a `follow_up` event, "no answer?" counts from now                                                                                                                                                                               |
| `GET /api/v1/today?day&limit`, `GET /api/v1/funnel?from&to`                                                                | the day; the weekly funnel with conversions and goals                                                                                                                                                                                            |
| `GET /api/v1/settings`, `PATCH /api/v1/settings`                                                                           | zone, `followUpDays`, goals, daily limits                                                                                                                                                                                                        |
| `POST /api/v1/imports/sheets` `{ source, timeZone?, year?, funnel?, interviews?, tasks? }`                                 | outcomes per sheet (`created`, `updated`, `kept`, `total`, `refused`), applications made, tasks linked, statuses moved, `problems`                                                                                                               |
| `GET /api/v1/me`, `GET /health/live`, `GET /health/ready`                                                                  | ready: 503 without Postgres; RabbitMQ reported, not required                                                                                                                                                                                     |

## Events

| Type                                                       | Direction                                               | Payload                                                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `catalog.vacancy.upserted.v1`, `catalog.vacancy.closed.v1` | consumed (queue `tailor-api-tracker.catalog-vacancies`) | the catalog's, with the vacancy summary                                                                                 |
| `generator.match.ready.v1`                                 | consumed (queue `tailor-api-tracker.matches`)           | the generator's summary of a match                                                                                      |
| `tracker.application.created.v1`                           | published (exchange `tailor-tracker.events`)            | `{ applicationId, userId, vacancyId, status, group, priority, origin: person \| import }`: an application got a vacancy |
| `tracker.application.status-changed.v1`                    | published                                               | `{ applicationId, userId, vacancyId, from, to, at }`; also when an interview moved the status                           |

The status event is `status-changed`, not `status_changed`: the platform's event names are lowercase words with hyphens (`EVENT_TYPE`).

## Database

| Table                | What                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applications`       | person, vacancy (or the raw item it waits for, or the application it is the same as), label, status, group, priority, notes, CV variant, import key and columns, the latest match, revision, times |
| `application_events` | the history, never changed, in order (`seq`); `cause` `interview` for a status an interview moved                                                                                                  |
| `interviews`         | an application's interviews: day, start and end, zone, stage, result, notes, import key                                                                                                            |
| `tasks`              | tasks from mail, of an application or of a company                                                                                                                                                 |
| `funnel_records`     | funnel figures recorded by hand, per person and period                                                                                                                                             |
| `settings`           | a person's zone, follow-up days, goals and limits                                                                                                                                                  |
| `vacancy_snapshots`  | the copy of a vacancy's summary and its company key                                                                                                                                                |
| `outbox`, `inbox`    | the platform's event tables                                                                                                                                                                        |

## Time budgets

A dependency that hangs fails the request fast instead of filling the pool (service contract, "Time budgets"):

| Budget                               | Value                      | Where                                                                                               | When exceeded                                                                                           |
| ------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Whole request                        | 10 s                       | `RequestTimeoutInterceptor` via `RouteBudgetInterceptor` (`src/request-budget.ts`)                  | 504 `TIMEOUT`; `http_server_request_timeouts_total`                                                     |
| SQL statement                        | 5 s                        | `statement_timeout`, a startup parameter of every pool connection (`DATABASE_TIMEOUTS`)             | 503 `UNAVAILABLE`                                                                                       |
| Waiting for a lock                   | 2 s                        | `lock_timeout` (row and table locks, e.g. a migration's `ALTER TABLE`)                              | 503 `UNAVAILABLE`                                                                                       |
| Transaction idle without a statement | 10 s                       | `idle_in_transaction_session_timeout`: the server ends a leaked transaction                         | the connection is closed and replaced                                                                   |
| Waiting for a pool connection        | 2 s                        | `connectionTimeoutMillis`; the pool is bounded by `DATABASE_POOL_MAX` (10)                          | 503 `UNAVAILABLE` ("Database is busy")                                                                  |
| Request body                         | 1 MiB                      | the JSON and urlencoded body parsers (`BODY_LIMIT` in `src/app.setup.ts`), also chunked             | 413 `PAYLOAD_TOO_LARGE`                                                                                 |
| Migration waiting for a lock         | 1 s per run, up to 10 runs | `lock_timeout` of the migration connection (`MIGRATION_LOCKS` in `src/common/database/database.ts`) | the run is rolled back and repeated after 1–10 s; after about 1 min the Job fails and the rollout stops |

503s from Postgres are logged with the reason only (never the SQL) and counted in `http_server_database_failures_total{reason}`; `db_pool_connections{state=total|idle|waiting}` shows the pool. Postgres also has a 6 s client reply deadline: a connection whose server never replies is closed and removed from the pool.


## Migrations

`node dist/db/migrate.js` runs in the migrate Job before the new pods, while the old pods keep serving. So:

- **Compatible with the running code.** The old version runs during the Job, during the rollout and after a rollback. Add first (a column, a table, an index), switch the code in the next release, remove the old in the release after that. Never rename or drop in the same release that stops using it.
- **Forward only.** There are no down migrations; a rollback in gitops brings back the old image, which works with the new schema because of the rule above.
- **Short locks.** A DDL statement waiting for a lock holds up every later query on that table. The migration connection waits at most 1 s, below the app's 2 s, so the app's queries get through; the run (one transaction for every pending migration) is then rolled back and repeated, up to 10 times (`MIGRATION_LOCKS`, each retry logged). Once a statement holds its lock, it holds it until the end: a rewrite of a big table or an index on it is planned on its own, not mixed into a feature migration.
- **Data in batches.** Backfilling existing rows is a job, in batches, not an `UPDATE` of the whole table in the migration.


## Docker

```sh
# @nick-lukashik/auth needs the GitHub Packages token: the user-level ~/.npmrc as the secret `npmrc`
docker build --secret id=npmrc,src=$HOME/.npmrc --build-arg APP_VERSION=$(git rev-parse HEAD) -t tailor-api-tracker .
docker run --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --user 10001:10001 -p 4000:3000 -p 9464:9464 -e DATABASE_URL=... -e RABBITMQ_URL=... tailor-api-tracker
```

Base `node:26.13.1-trixie-slim`, stages `deps` → `build` and `prod-deps` → `runtime`, `APP_VERSION` the only build arg, uid `10001`, read-only root filesystem with `/tmp` writable, `PORT` 3000 in the image, metrics on 9464, `node dist/main.js` as PID 1 with the 25 s shutdown deadline of `main.ts`; as in `nest-starter`.

## CI

`.github/workflows/ci.yml` calls the org reusable workflows from `nick-lukashik/.github` by the moving major tag `@v1`, never `@master`:

- job `ci`: `build.yml@v1.1.0` with `kind: api`, `services: postgres,rabbitmq` and `github-packages: true` (the token for `@nick-lukashik/auth`, passed to the image build as the secret `npmrc`). It exports the service containers as `TEST_DATABASE_URL` and `TEST_RABBITMQ_URL`, runs `pnpm verify` and builds the image with `APP_VERSION=<full SHA>`; on `master` it pushes the image to GHCR and outputs its digest. A change to docs only skips all of it. The required check is `ci / verify`.
- job `deploy`: on `master`, when an image was pushed: `deploy-pr.yml@v1` opens the gitops PR with the new digest. Secrets are passed explicitly, never `secrets: inherit`.

`test/global-setup.ts` uses `TEST_DATABASE_URL` and `TEST_RABBITMQ_URL` when both are set, else starts Postgres and RabbitMQ in Testcontainers. Plain `DATABASE_URL` and `RABBITMQ_URL` are never used, because the tests truncate tables and purge queues.

## Deploy

As every api of the platform ([service runtime contract](https://github.com/nick-lukashik/.github/blob/master/docs/service-contract.md), kind **api**): `apps/tailor-api-tracker/prod` in gitops with `components/service`, `components/api` and `components/internal`: no route. Two pods (`maxReplicas: 2`, D-128).

- Image: `build.yml@v1.1.0` with `github-packages: true` (`@nick-lukashik/auth`), `ghcr.io/nick-lukashik/tailor-api-tracker`, deployed by digest; the deploy PR updates the digest.
- Callers listed in its folder (NetworkPolicy): `tailor-api-gateway`. It calls `tailor-api-catalog` and `id-api` (JWKS): each of those lists it.
- ConfigMap `tailor-api-tracker-config`: `LOG_LEVEL`, `DATABASE_POOL_MAX=3`, `CATALOG_URL`. Everything else has its production value as the default; `ACCESS_MODE` stays `token`.
- SealedSecret `tailor-api-tracker-secrets`: `DATABASE_URL`, `RABBITMQ_URL`, `CATALOG_TOKEN`. Sealed by the owner with `scripts/seal-tailor-v1.sh` of infra.
- Data: database and role `tailor_tracker`; RabbitMQ user `tailor-api-tracker`, exchange `tailor-tracker.events`, queues `tailor-api-tracker.catalog-vacancies` and `tailor-api-tracker.matches`.
- Migrations: the Sync-hook Job `node dist/db/migrate.js` (wave 0) before the Deployment; the rules of a migration are in "Migrations".

Conventions for agents and people: `AGENTS.md`; library rules: `.claude/rules/`.
