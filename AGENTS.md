# AGENTS.md

`tailor-api-tracker`: the service of Tailor that keeps a person's pool: applications to vacancies of the base, their status with history, notes, group and priority, copies of the vacancies they point at, the latest match of each, "applied to this company before", and the agenda: interviews, tasks from mail, "no answer?", the weekly funnel with the weeks recorded by hand, the day's list and settings. Moving the owner's sheets in is done by scripts outside the repository through the normal routes (D-166). It publishes `tracker.application.created.v1` and `tracker.application.status-changed.v1`. The base of vacancies, parsing and matching belong to other services. The human-facing description is `README.md`.

## Commands

- `pnpm install`: dependencies (Node 26, pnpm 12; versions pinned exactly). `@nick-lukashik/auth` comes from GitHub Packages (`.npmrc` names the scope only; the token is user-level).
- `pnpm infra:up` / `pnpm infra:down` / `pnpm infra:reset`: Postgres 18 and RabbitMQ 4 from `compose.yaml`.
- `pnpm env:local`: `.env` from `.env.example`; `pnpm db:migrate`: build, migrations; `pnpm dev`: build, `tsc --watch` and `node --watch`.
- `pnpm verify`: lint + typecheck + build + test. It must be green before you hand work over; report the command and its actual result.
- `pnpm test:unit` (no Docker), `pnpm test:int` (Postgres and RabbitMQ in Testcontainers, or the ones at `TEST_DATABASE_URL` and `TEST_RABBITMQ_URL`; tables are truncated and the consumer's queues purged). Tests only through `vitest run`, never watch.
- `pnpm db:generate --name <what_it_changes>`: an SQL migration from `src/db/schema.ts`; read the generated SQL.
- `pnpm messaging:replay-dlq <queue> [--limit N]`: dead letters back to their queue.
- `pnpm format`: Biome with fixes.
- `pnpm openapi:write`: the OpenAPI document into `openapi.json` at the root, without Postgres or RabbitMQ. It is committed: consumers (the gateway) copy it with `pnpm contracts:pull`; a unit test fails while it differs from the code. Run it after any change to a route or schema.

## Structure

- `src/main.ts`: entry point; `src/app.module.ts`: module wiring; `src/app.setup.ts`: HTTP setup (shared with the tests).
- `src/config/`: the Zod env schema (`env.ts`) and the `registerAs` groups (`config.ts`). Nothing else reads `process.env`.
- `src/common/`: infrastructure without business logic, from `nest-example`: `http`, `database`, `health`, `metrics`, `logging`, `openapi`, `context`, `messaging` (outbox, inbox, relay, consumers). `ids.ts`: UUID v7 made in code. Change shared code in `nest-example` first, then copy it here.
- `src/request-budget.ts`, `src/access/`: copied from `tailor-api-profile`.
- `src/db/`: Drizzle schema, types, `migrate.ts`; `drizzle/`: SQL migrations and `meta/` (generated).
- `src/pool/`: `statuses.ts` (statuses, groups, fits), `company-key.ts`, `pool.events.ts` (consumed and published events), `pool.schemas.ts`, `pool.repository.ts`, `pool.service.ts` (the rules), `pool.controller.ts`, `pool.consumers.ts`.
- `src/agenda/`: `kinds.ts` (stages, results, task kinds), `zoned.ts` (days and times in a zone, Intl only; an interview's start and end), `funnel.ts` and `today.ts` (pure rules), `records.schemas.ts` (interviews and tasks, also in an application's detail), `agenda.schemas.ts`, `agenda.repository.ts`, `agenda.service.ts`, `agenda.controller.ts`. A status an interview moves goes through `PoolService.advance` (history `cause: interview`, the status event).
- `src/catalog-client/`: the catalog's internal card route.
- `test/`: integration tests; `catalog-stand-in.ts`, `fixtures/vacancy.ts`, `bus.ts`.

## Conventions

- Code style is Biome's (`biome.json`): 4 spaces, single quotes, no `;`, lines up to 120 characters, objects and arrays always expanded, operators at the start of a wrapped line, `type` over `interface`, `string[]`, kebab-case file names. Run `pnpm format` after edits.
- ESM: relative imports end in `.js`. Injectable classes are imported as values, not `import type` (DI reads `emitDecoratorMetadata`). Non-classes go through a `Symbol` token (`DB`, `PG_POOL`).
- Controllers are thin: the schema on the parameter (`@Body({ schema })`, `@Query({ schema })`), a service call. SQL lives only in `*.repository.ts`.
- The contract is described by Zod schemas in `<feature>.schemas.ts` with `.meta({ id })`; OpenAPI (`/openapi.json`) is built from them. Responses through `@ApiOkResponse({ standardSchema })`, errors through `@ApiErrors(...)`.
- Events: declared with `defineEvent` next to their feature, published only with `enqueueEvent(tx, event)` in the transaction of the change, then `relay.kick()`. A consumer's effect and its inbox row commit together (`processOnce`). An event carries ids and versions, or the document a consumer must store; anything else is asked over HTTP from its owner.
- Degradation: readiness requires Postgres only; RabbitMQ is degradable (the outbox keeps events while it is down).
- One application per person and vacancy; a person sees and changes only their own. Every change of an application is a row of `application_events`, in the same transaction.
- Vacancies are the catalog's: this service keeps a copy from its events and never edits it. A match is the generator's: only its summary is kept.
- No import in the code (D-166): data from elsewhere comes through the normal routes; `externalRef` (once per person, a 409 with the existing id) lets a script run twice.
- "No answer?" is a list, never a status Tailor sets. Days and weeks are the person's zone (`settings.time_zone`), weeks start on Monday.
- Migrations: compatible with the code that is running (add → switch → remove, over separate releases), forward only, no long-locking DDL mixed into a feature migration, backfills as batched jobs ("Migrations" in `README.md`).
- A new environment variable: `src/config/env.ts` → a group in `src/config/config.ts` → `.env.example`. Secrets have no `.default()`.
- Logs: pino JSON, only `Logger` from `@nestjs/common`; the object first, a constant message. Secrets, tokens and personal data are never logged.
- English everywhere: code, comments (short and rare) and docs.
- No secrets, real IPs or e-mail addresses in files (examples use `example.com`).

## Library rules

Short rules for each library, checked against the installed versions. Read the relevant file before changing code in that area.

- `.claude/rules/nestjs.md`: NestJS 12, @nestjs/config, terminus, swagger (NestJS llms.txt).
- `.claude/rules/rabbitmq.md`: the capability copied from nest-example (amqplib).
- `.claude/rules/zod.md`: Zod 4 (Zod llms.txt).
- `.claude/rules/drizzle.md`: Drizzle ORM 0.45 and drizzle-kit 0.31 (Drizzle llms.txt).
- `.claude/rules/pino.md`: pino 10 and nestjs-pino 5 (docs summary).
- `.claude/rules/prometheus.md`: @prometheus-io/client (docs summary).
- `.claude/rules/vitest.md`: Vitest 5 (Vitest llms.txt and its guide for AI agents).
- `.claude/rules/testcontainers.md`: Testcontainers for Node 12 (docs summary).
- `.claude/rules/biome.md`: Biome 2 (docs summary).
