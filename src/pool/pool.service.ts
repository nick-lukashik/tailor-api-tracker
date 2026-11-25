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
    cvVariants,
    importOutcomes,
    QueueImport,
    QueueRow,
    UpdateApplication,
} from './pool.schemas.js'
import { appliedStatuses, type Group, groups, movesOn, queueStatuses, type Status } from './statuses.js'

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
    cvVariant: row.cvVariant as (typeof cvVariants)[number] | null,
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
    imported: row.imported ?? null,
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

/** The queue sheet's row in this service's terms. */
export function fromQueueRow(row: QueueRow) {
    const statusText = (row.status ?? '').trim()
    const status = queueStatuses[statusText.toLowerCase()] ?? 'new'
    const group = (groups as readonly string[]).includes((row.group ?? '').trim()) ? (row.group?.trim() as Group) : null
    const priorityNumber = typeof row.priority === 'string' ? Number.parseInt(row.priority, 10) : row.priority
    const priority =
        typeof priorityNumber === 'number'
        && Number.isInteger(priorityNumber)
        && priorityNumber >= 1
        && priorityNumber <= 100
            ? priorityNumber
            : null
    // «Резюме» names the CV by its AI-only part: «С …» (with it) or «Без …» (without it).
    const cv = typeof row.cv === 'string' ? row.cv.trim().toLowerCase() : ''
    const cvVariant: (typeof cvVariants)[number] | null = /^без\s/.test(cv)
        ? 'without_ai_only'
        : /^с\s/.test(cv)
          ? 'with_ai_only'
          : null
    const notes = [
        row.notes?.trim(),
        statusText && !queueStatuses[statusText.toLowerCase()] ? `Status in the sheet: ${statusText}` : undefined,
        row.group && !group ? `Group in the sheet: ${row.group}` : undefined,
    ]
        .filter(Boolean)
        .join('\n')
    return {
        ref: `queue:${row.number}`,
        label: row.vacancy?.trim() || null,
        status,
        group,
        priority,
        notes,
        cvVariant,
        columns: {
            number: row.number,
            vacancy: row.vacancy ?? null,
            url: row.url ?? null,
            cv: row.cv ?? null,
            check: row.check ?? null,
            status: row.status ?? null,
            group: row.group ?? null,
            baseCv: row.baseCv ?? null,
            missing: row.missing ?? null,
            textNeeded: row.textNeeded ?? null,
            intakeError: row.intakeError ?? null,
        },
    }
}

type Outcome = (typeof importOutcomes)[number]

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

    async create(userId: string, input: CreateApplication): Promise<Application> {
        const snapshot = await this.snapshotFor(input.vacancyId)
        const row = await this.db.transaction(async tx => {
            await this.repository.lockKey(tx, `pool:${userId}:${input.vacancyId}`)
            const existing = await this.repository.byVacancy(tx, userId, input.vacancyId)
            if (existing)
                throw new AppError('CONFLICT', 'This vacancy is already in the pool', undefined, {
                    extra: {
                        applicationId: existing.id,
                    },
                })
            await this.repository.putSnapshot(tx, snapshot)
            const created = await this.repository.insert(tx, {
                userId,
                vacancyId: input.vacancyId,
                status: input.status,
                group: input.group,
                priority: input.priority,
                notes: input.notes,
                cvVariant: input.cvVariant,
            })
            await this.repository.addEvents(tx, [
                {
                    applicationId: created.id,
                    kind: 'created',
                    to: created.status,
                    by: userId,
                },
            ])
            await this.announceCreated(tx, created, 'person')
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
            const change = <K extends 'status' | 'group' | 'priority' | 'notes' | 'cvVariant'>(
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
            change('cvVariant', 'cv')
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

    /**
     * Rows of the owner's queue sheet, after the gateway sent their links to
     * intake. A row is one application, found again by its number: a second
     * import refreshes the sheet's columns and links what became a vacancy,
     * and leaves status, group, priority and notes to the person.
     */
    async importQueue(userId: string, input: QueueImport) {
        const items: {
            ref: string
            applicationId: string
            created: boolean
            outcome: Outcome
        }[] = []
        for (const row of input.rows) {
            const vacancy = row.vacancyId ? await this.snapshotFor(row.vacancyId).catch(() => undefined) : undefined
            items.push(await this.importRow(userId, input.source, row, vacancy))
        }
        this.relay.kick()
        const outcomes: Record<Outcome, number> = {
            linked: 0,
            waiting: 0,
            same_as: 0,
            no_vacancy: 0,
        }
        for (const item of items) outcomes[item.outcome] += 1
        return {
            created: items.filter(item => item.created).length,
            updated: items.filter(item => !item.created).length,
            outcomes,
            items,
        }
    }

    private async importRow(userId: string, source: string, row: QueueRow, vacancy: NewSnapshot | undefined) {
        const mapped = fromQueueRow(row)
        return this.db.transaction(async tx => {
            await this.repository.lockKey(tx, `pool:${userId}:${mapped.ref}`)
            if (vacancy) {
                await this.repository.lockKey(tx, `pool:${userId}:${vacancy.vacancyId}`)
                await this.repository.putSnapshot(tx, vacancy)
            }
            const imported = {
                source,
                ref: mapped.ref,
                columns: mapped.columns,
            }
            let application = await this.repository.byRef(tx, userId, mapped.ref)
            const created = !application
            if (!application) {
                application = await this.repository.insert(tx, {
                    userId,
                    rawId: row.rawId ?? null,
                    label: mapped.label,
                    status: mapped.status,
                    group: mapped.group,
                    priority: mapped.priority,
                    notes: mapped.notes,
                    cvVariant: mapped.cvVariant,
                    externalRef: mapped.ref,
                    imported,
                })
                await this.repository.addEvents(tx, [
                    {
                        applicationId: application.id,
                        kind: 'imported',
                        to: application.status,
                        by: userId,
                    },
                ])
            } else {
                application = await this.repository.update(tx, application.id, {
                    imported,
                    label: mapped.label,
                    ...(application.vacancyId === null && application.sameAs === null && row.rawId
                        ? {
                              rawId: row.rawId,
                          }
                        : {}),
                })
            }
            let outcome: Outcome
            if (application.sameAs) outcome = 'same_as'
            else if (application.vacancyId) outcome = 'linked'
            else if (vacancy) {
                const linked = await this.link(tx, application, vacancy.vacancyId, 'import')
                outcome = linked.sameAs ? 'same_as' : 'linked'
            } else outcome = application.rawId ? 'waiting' : 'no_vacancy'
            return {
                ref: mapped.ref,
                applicationId: application.id,
                created,
                outcome,
            }
        })
    }

    /** `catalog.vacancy.upserted.v1`: the copy, and the imported links of that raw item become applications of it. */
    async onUpserted(tx: Tx, payload: Payload<typeof vacancyUpsertedV1>): Promise<number> {
        await this.repository.putSnapshot(tx, snapshotOf(payload.vacancy))
        if (!payload.rawId) return 0
        const waiting = await this.repository.waitingFor(tx, payload.rawId)
        for (const application of waiting) {
            await this.repository.lockKey(tx, `pool:${application.userId}:${payload.vacancyId}`)
            await this.link(tx, application, payload.vacancyId, 'import')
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
    private async link(tx: Tx, application: ApplicationRow, vacancyId: string, origin: 'person' | 'import') {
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
        await this.announceCreated(tx, linked, origin)
        return linked
    }

    private async announceCreated(tx: Tx, application: ApplicationRow, origin: 'person' | 'import') {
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
                    origin,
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
