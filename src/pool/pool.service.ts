import { Inject, Injectable } from '@nestjs/common'
import { z } from 'zod'
import { toInterview, toTask } from '../agenda/records.schemas.js'
import { CatalogClient } from '../catalog-client/catalog.client.js'
import { DB } from '../common/database/database.js'
import { AppError, notFound } from '../common/http/app-error.js'
import { cursorCodec } from '../common/http/cursor.js'
import { enqueueEvent } from '../common/messaging/outbox.js'
import { OutboxRelay } from '../common/messaging/outbox-relay.js'
import type {
    ApplicationEventRow,
    ApplicationRow,
    Db,
    NewApplication,
    NewSnapshot,
    SnapshotRow,
    Tx,
} from '../db/types.js'
import { companyKey } from './company-key.js'
import {
    applicationCreatedV1,
    applicationStatusChangedV1,
    type CatalogVacancy,
    type matchReadyV1,
    type vacancyClosedV1,
    type vacancyUpsertedV1,
} from './pool.events.js'
import { type NewEvent, PoolRepository } from './pool.repository.js'
import type {
    Application,
    ApplicationListQuery,
    AppliedBeforeQuery,
    CreateApplication,
    UpdateApplication,
} from './pool.schemas.js'
import { appliedStatuses, type Group, movesOn, type Status } from './statuses.js'

type Payload<
    E extends {
        schema: z.ZodType
    },
> =
    z.output<E['schema']> extends {
        payload: infer P
    }
        ? P
        : never

const cursor = cursorCodec(
    z.object({
        offset: z.int().min(0),
    }),
)

/** The copy of a vacancy this service keeps. */
export const snapshotOf = (vacancy: CatalogVacancy): NewSnapshot => ({
    vacancyId: vacancy.id,
    version: vacancy.version,
    state: vacancy.state,
    url: vacancy.url,
    title: vacancy.title,
    company: vacancy.company,
    companyKey: companyKey(vacancy.company),
    role: vacancy.role,
    primaryTech: vacancy.primaryTech,
    remote: vacancy.remote,
    location: vacancy.location,
    aiRequirements: vacancy.aiRequirements,
    technologies: vacancy.technologies,
    duplicateOf: vacancy.duplicateOf,
})

export const toApplication = (row: ApplicationRow, vacancy: SnapshotRow | null): Application => ({
    id: row.id,
    vacancyId: row.vacancyId,
    rawId: row.rawId,
    label: row.label,
    status: row.status as Status,
    group: row.group as Group | null,
    priority: row.priority,
    notes: row.notes,
    externalRef: row.externalRef,
    sameAs: row.sameAs,
    vacancy: vacancy
        ? {
              id: vacancy.vacancyId,
              version: vacancy.version,
              state: vacancy.state,
              url: vacancy.url,
              title: vacancy.title,
              company: vacancy.company,
              role: vacancy.role,
              primaryTech: vacancy.primaryTech,
              remote: vacancy.remote,
              location: vacancy.location,
              aiRequirements: vacancy.aiRequirements,
              technologies: vacancy.technologies,
              duplicateOf: vacancy.duplicateOf,
          }
        : null,
    match: row.match ?? null,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    statusChangedAt: row.statusChangedAt.toISOString(),
    activityAt: (row.activityAt ?? row.statusChangedAt).toISOString(),
})

const toEvent = (row: ApplicationEventRow) => ({
    id: row.id,
    kind: row.kind,
    from: row.from,
    to: row.to,
    by: row.by,
    cause: row.cause,
    at: row.at.toISOString(),
})

/**
 * The person's pool: applications, their statuses and history, the copies of
 * vacancies they point at, and the latest match of each.
 */
@Injectable()
export class PoolService {
    constructor(
        @Inject(DB) private readonly db: Db,
        private readonly repository: PoolRepository,
        private readonly catalog: CatalogClient,
        private readonly relay: OutboxRelay,
    ) {}

    async list(userId: string, query: ApplicationListQuery) {
        const offset = query.cursor ? (cursor.decode(query.cursor)?.offset ?? 0) : 0
        const { rows, total } = await this.repository.list(userId, query, offset)
        const page = rows.slice(0, query.limit)
        return {
            items: page.map(row => toApplication(row.application, row.vacancy)),
            total,
            nextCursor:
                rows.length > query.limit
                    ? cursor.encode({
                          offset: offset + query.limit,
                      })
                    : null,
        }
    }

    async detail(userId: string, id: string) {
        const found = await this.repository.get(userId, id)
        if (!found) throw notFound('Application')
        const key = found.vacancy?.companyKey
        const [history, before, same, interviews, tasks] = await Promise.all([
            this.repository.history(id),
            key ? this.repository.atCompany(userId, key, appliedStatuses, id) : [],
            this.repository.sameAsOf(userId, id),
            this.repository.interviewsOf(id),
            this.repository.tasksOf(id),
        ])
        return {
            application: toApplication(found.application, found.vacancy),
            history: history.map(toEvent),
            appliedBefore: before.map(row => toApplication(row.application, row.vacancy)),
            sameAs: same.map(row => toApplication(row.application, row.vacancy)),
            interviews: interviews.map(toInterview),
            tasks: tasks.map(toTask),
        }
    }

    async appliedBefore(userId: string, query: AppliedBeforeQuery) {
        let key: string | null
        if (query.vacancyId) {
            const snapshot = await this.snapshotFor(query.vacancyId)
            key = snapshot.companyKey ?? null
        } else key = companyKey(query.company)
        const rows = key ? await this.repository.atCompany(userId, key, appliedStatuses) : []
        return {
            companyKey: key,
            items: rows.map(row => toApplication(row.application, row.vacancy)),
        }
    }

    async create(userId: string, input: CreateApplication, now = new Date()): Promise<Application> {
        const at = input.statusAt ? new Date(input.statusAt) : now
        if (at.getTime() > now.getTime() + 60_000)
            throw new AppError('VALIDATION_FAILED', 'Request validation failed', [
                {
                    path: 'statusAt',
                    message: 'not in the future',
                },
            ])
        const snapshot = input.vacancyId ? await this.snapshotFor(input.vacancyId) : undefined
        const row = await this.db.transaction(async tx => {
            if (input.externalRef) {
                await this.repository.lockKey(tx, `pool:${userId}:ref:${input.externalRef}`)
                const taken = await this.repository.byRef(tx, userId, input.externalRef)
                if (taken)
                    throw new AppError('CONFLICT', 'An application with this externalRef is in the pool', undefined, {
                        extra: {
                            applicationId: taken.id,
                        },
                    })
            }
            if (snapshot) {
                await this.repository.lockKey(tx, `pool:${userId}:${snapshot.vacancyId}`)
                const existing = await this.repository.byVacancy(tx, userId, snapshot.vacancyId)
                if (existing)
                    throw new AppError('CONFLICT', 'This vacancy is already in the pool', undefined, {
                        extra: {
                            applicationId: existing.id,
                        },
                    })
                await this.repository.putSnapshot(tx, snapshot)
            }
            const created = await this.repository.insert(tx, {
                userId,
                vacancyId: snapshot?.vacancyId ?? null,
                rawId: input.rawId ?? null,
                label: input.label ?? null,
                externalRef: input.externalRef ?? null,
                status: input.status,
                group: input.group,
                priority: input.priority,
                notes: input.notes,
                statusChangedAt: at,
                activityAt: at,
            })
            await this.repository.addEvents(tx, [
                {
                    applicationId: created.id,
                    kind: 'created',
                    to: created.status,
                    by: userId,
                    cause: input.countInFunnel ? null : 'entered',
                    at,
                },
            ])
            await this.announceCreated(tx, created)
            return created
        })
        this.relay.kick()
        const found = await this.repository.get(userId, row.id)
        return toApplication(row, found?.vacancy ?? null)
    }

    async update(userId: string, id: string, patch: UpdateApplication): Promise<Application> {
        const row = await this.db.transaction(async tx => {
            const current = await this.repository.lock(tx, userId, id)
            if (!current) throw notFound('Application')
            if (patch.baseRevision !== undefined && patch.baseRevision !== current.revision)
                throw new AppError('CONFLICT', 'The application was changed since', undefined, {
                    extra: {
                        currentRevision: current.revision,
                    },
                })
            const values: Partial<NewApplication> = {}
            const events: NewEvent[] = []
            const change = <K extends 'status' | 'group' | 'priority' | 'notes'>(
                key: K,
                kind: string,
                show: (value: ApplicationRow[K]) => string | null = value => (value === null ? null : String(value)),
            ) => {
                const next = patch[key]
                if (next === undefined || next === current[key]) return
                values[key] = next as NewApplication[K]
                events.push({
                    applicationId: id,
                    kind,
                    from: show(current[key]),
                    to: show(next as ApplicationRow[K]),
                    by: userId,
                })
            }
            change('status', 'status')
            change('group', 'group')
            change('priority', 'priority')
            // The notes' text is in the application; the history says only that they changed.
            change('notes', 'notes', () => null)
            if (events.length === 0) return current
            if (values.status) {
                values.statusChangedAt = new Date()
                values.activityAt = values.statusChangedAt
            }
            const updated = await this.repository.update(tx, id, values)
            await this.repository.addEvents(tx, events)
            if (values.status)
                await enqueueEvent(
                    tx,
                    applicationStatusChangedV1.create({
                        aggregateId: id,
                        payload: {
                            applicationId: id,
                            userId,
                            vacancyId: updated.vacancyId,
                            from: current.status as Status,
                            to: updated.status as Status,
                            at: updated.statusChangedAt.toISOString(),
                        },
                    }),
                )
            return updated
        })
        this.relay.kick()
        const found = await this.repository.get(userId, row.id)
        return toApplication(row, found?.vacancy ?? null)
    }

    /**
     * Moves the application to `to` in the transaction of what caused it (an
     * interview's stage or result), recorded and announced as any status
     * change. Only forward in the funnel, or to an end from a live status.
     */
    async advance(tx: Tx, application: ApplicationRow, to: Status, userId: string, cause: 'interview') {
        const from = application.status as Status
        if (!movesOn(from, to)) return application
        const at = new Date()
        const updated = await this.repository.update(tx, application.id, {
            status: to,
            statusChangedAt: at,
            activityAt: at,
        })
        await this.repository.addEvents(tx, [
            {
                applicationId: application.id,
                kind: 'status',
                from,
                to,
                by: userId,
                cause,
            },
        ])
        await enqueueEvent(
            tx,
            applicationStatusChangedV1.create({
                aggregateId: application.id,
                payload: {
                    applicationId: application.id,
                    userId,
                    vacancyId: updated.vacancyId,
                    from,
                    to,
                    at: at.toISOString(),
                },
            }),
        )
        return updated
    }

    /** The person followed up (wrote to the recruiter): the "no answer?" clock starts again. */
    async followUp(userId: string, id: string, note: string | undefined): Promise<Application> {
        await this.db.transaction(async tx => {
            const current = await this.repository.lock(tx, userId, id)
            if (!current) throw notFound('Application')
            await this.repository.addEvents(tx, [
                {
                    applicationId: id,
                    kind: 'follow_up',
                    to: note?.trim() || null,
                    by: userId,
                },
            ])
            await this.repository.touch(tx, id)
        })
        const found = await this.repository.get(userId, id)
        if (!found) throw notFound('Application')
        return toApplication(found.application, found.vacancy)
    }

    /** `catalog.vacancy.upserted.v1`: the copy, and the applications waiting for that raw item get the vacancy. */
    async onUpserted(tx: Tx, payload: Payload<typeof vacancyUpsertedV1>): Promise<number> {
        await this.repository.putSnapshot(tx, snapshotOf(payload.vacancy))
        if (!payload.rawId) return 0
        const waiting = await this.repository.waitingFor(tx, payload.rawId)
        for (const application of waiting) {
            await this.repository.lockKey(tx, `pool:${application.userId}:${payload.vacancyId}`)
            await this.link(tx, application, payload.vacancyId)
        }
        return waiting.length
    }

    async onClosed(tx: Tx, payload: Payload<typeof vacancyClosedV1>) {
        await this.repository.putSnapshot(tx, snapshotOf(payload.vacancy))
    }

    /** `generator.match.ready.v1`: the latest match of the application, if it is newer than the one it has. */
    async onMatchReady(tx: Tx, payload: Payload<typeof matchReadyV1>): Promise<boolean> {
        const application =
            (payload.applicationId ? await this.repository.lock(tx, payload.userId, payload.applicationId) : undefined)
            ?? (await this.repository.byVacancy(tx, payload.userId, payload.vacancyId))
        if (!application || application.vacancyId !== payload.vacancyId) return false
        if (application.match && application.match.finishedAt > payload.finishedAt) return false
        await this.repository.update(tx, application.id, {
            match: {
                matchId: payload.matchId,
                vacancyVersion: payload.vacancyVersion,
                profileVersion: payload.profileVersion,
                group: payload.group,
                fit: payload.fit,
                score: payload.score,
                baseCvCoversMusts: payload.baseCvCoversMusts,
                missingSkills: payload.missingSkills,
                redFlags: payload.redFlags,
                finishedAt: payload.finishedAt,
            },
        })
        await this.repository.addEvents(tx, [
            {
                applicationId: application.id,
                kind: 'match',
                from: application.match ? `${application.match.group}/${application.match.fit}` : null,
                to: `${payload.group}/${payload.fit}`,
            },
        ])
        return true
    }

    /** The application gets the vacancy, or points at the person's application that has it already. */
    private async link(tx: Tx, application: ApplicationRow, vacancyId: string) {
        const owner = await this.repository.byVacancy(tx, application.userId, vacancyId)
        if (owner && owner.id !== application.id) {
            const same = await this.repository.update(tx, application.id, {
                sameAs: owner.id,
            })
            await this.repository.addEvents(tx, [
                {
                    applicationId: application.id,
                    kind: 'same_as',
                    to: owner.id,
                },
            ])
            return same
        }
        const linked = await this.repository.update(tx, application.id, {
            vacancyId,
        })
        await this.repository.addEvents(tx, [
            {
                applicationId: application.id,
                kind: 'linked',
                to: vacancyId,
            },
        ])
        await this.announceCreated(tx, linked)
        return linked
    }

    private async announceCreated(tx: Tx, application: ApplicationRow) {
        if (!application.vacancyId) return
        await enqueueEvent(
            tx,
            applicationCreatedV1.create({
                aggregateId: application.id,
                payload: {
                    applicationId: application.id,
                    userId: application.userId,
                    vacancyId: application.vacancyId,
                    status: application.status as Status,
                    group: application.group as Group | null,
                    priority: application.priority,
                    origin: 'person',
                },
            }),
        )
    }

    /** The copy of a vacancy; asked from the catalog when this service has not seen it. */
    private async snapshotFor(vacancyId: string): Promise<NewSnapshot> {
        const known = await this.repository.snapshot(vacancyId)
        if (known) return known
        return snapshotOf(await this.catalog.vacancy(vacancyId))
    }
}
