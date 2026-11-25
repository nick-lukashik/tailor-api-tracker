import { Inject, Injectable } from '@nestjs/common'
import {
    and,
    asc,
    desc,
    eq,
    gte,
    inArray,
    isNotNull,
    isNull,
    lt,
    lte,
    ne,
    notExists,
    or,
    type SQL,
    sql,
} from 'drizzle-orm'
import { DB } from '../common/database/database.js'
import { uuidv7 } from '../common/ids.js'
import {
    applicationEvents,
    applications,
    funnelRecords,
    interviews,
    settings,
    tasks,
    vacancySnapshots,
} from '../db/schema.js'
import type {
    ApplicationRow,
    Db,
    FunnelRecordRow,
    InterviewRow,
    NewInterview,
    NewTask,
    SettingsRow,
    SnapshotRow,
    TaskRow,
    Tx,
} from '../db/types.js'

type Executor = Db | Tx

export type WithApplication<T> = {
    row: T
    application: ApplicationRow
    vacancy: SnapshotRow | null
}

/** SQL of interviews, tasks, funnel records and settings, and the agenda's reads of the pool. */
@Injectable()
export class AgendaRepository {
    constructor(@Inject(DB) private readonly db: Db) {}

    async settings(userId: string, tx: Executor = this.db): Promise<SettingsRow | undefined> {
        const [row] = await tx.select().from(settings).where(eq(settings.userId, userId))
        return row
    }

    async putSettings(tx: Tx, row: Omit<SettingsRow, 'revision' | 'updatedAt'>): Promise<SettingsRow> {
        const [saved] = await tx
            .insert(settings)
            .values(row)
            .onConflictDoUpdate({
                target: settings.userId,
                set: {
                    ...row,
                    revision: sql`${settings.revision} + 1`,
                    updatedAt: sql`now()`,
                },
            })
            .returning()
        if (!saved) throw new Error('settings were not saved')
        return saved
    }

    async insertInterview(tx: Tx, values: Omit<NewInterview, 'id'>): Promise<InterviewRow> {
        const [row] = await tx
            .insert(interviews)
            .values({
                id: uuidv7(),
                ...values,
            })
            .returning()
        if (!row) throw new Error('interview was not created')
        return row
    }

    async updateInterview(tx: Tx, id: string, values: Partial<NewInterview>): Promise<InterviewRow> {
        const [row] = await tx
            .update(interviews)
            .set({
                ...values,
                revision: sql`${interviews.revision} + 1`,
                updatedAt: sql`now()`,
            })
            .where(eq(interviews.id, id))
            .returning()
        if (!row) throw new Error(`interview ${id} is gone`)
        return row
    }

    async lockInterview(tx: Tx, userId: string, id: string): Promise<InterviewRow | undefined> {
        const [row] = await tx
            .select()
            .from(interviews)
            .where(and(eq(interviews.id, id), eq(interviews.userId, userId)))
            .for('update')
        return row
    }

    async interviewByRef(tx: Tx, userId: string, ref: string): Promise<InterviewRow | undefined> {
        const [row] = await tx
            .select()
            .from(interviews)
            .where(and(eq(interviews.userId, userId), eq(interviews.externalRef, ref)))
            .for('update')
        return row
    }

    async interviews(
        userId: string,
        filter: {
            fromDay?: string
            toDay?: string
            applicationId?: string
            limit: number
            withoutResult?: boolean
        },
    ): Promise<WithApplication<InterviewRow>[]> {
        const where: SQL[] = [
            eq(interviews.userId, userId),
        ]
        if (filter.fromDay) where.push(gte(interviews.day, filter.fromDay))
        if (filter.toDay) where.push(lte(interviews.day, filter.toDay))
        if (filter.applicationId) where.push(eq(interviews.applicationId, filter.applicationId))
        const rows = await this.db
            .select({
                row: interviews,
                application: applications,
                vacancy: vacancySnapshots,
            })
            .from(interviews)
            .innerJoin(applications, eq(applications.id, interviews.applicationId))
            .leftJoin(vacancySnapshots, eq(vacancySnapshots.vacancyId, applications.vacancyId))
            .where(and(...where))
            .orderBy(asc(interviews.day), sql`${interviews.startsAt} asc nulls last`, asc(interviews.id))
            .limit(filter.limit)
        return rows
    }

    async insertTask(tx: Tx, values: Omit<NewTask, 'id'>): Promise<TaskRow> {
        const [row] = await tx
            .insert(tasks)
            .values({
                id: uuidv7(),
                ...values,
            })
            .returning()
        if (!row) throw new Error('task was not created')
        return row
    }

    async updateTask(tx: Tx, id: string, values: Partial<NewTask>): Promise<TaskRow> {
        const [row] = await tx
            .update(tasks)
            .set({
                ...values,
                revision: sql`${tasks.revision} + 1`,
                updatedAt: sql`now()`,
            })
            .where(eq(tasks.id, id))
            .returning()
        if (!row) throw new Error(`task ${id} is gone`)
        return row
    }

    async lockTask(tx: Tx, userId: string, id: string): Promise<TaskRow | undefined> {
        const [row] = await tx
            .select()
            .from(tasks)
            .where(and(eq(tasks.id, id), eq(tasks.userId, userId)))
            .for('update')
        return row
    }

    async taskByRef(tx: Tx, userId: string, ref: string): Promise<TaskRow | undefined> {
        const [row] = await tx
            .select()
            .from(tasks)
            .where(and(eq(tasks.userId, userId), eq(tasks.externalRef, ref)))
            .for('update')
        return row
    }

    async tasks(
        userId: string,
        filter: {
            status?: string[]
            applicationId?: string
            standalone?: boolean
            limit: number
        },
    ) {
        const where: SQL[] = [
            eq(tasks.userId, userId),
        ]
        if (filter.status)
            where.push(
                inArray(tasks.status, [
                    ...filter.status,
                ]),
            )
        if (filter.applicationId) where.push(eq(tasks.applicationId, filter.applicationId))
        if (filter.standalone === true) where.push(isNull(tasks.applicationId))
        if (filter.standalone === false) where.push(isNotNull(tasks.applicationId))
        return this.db
            .select({
                row: tasks,
                application: applications,
                vacancy: vacancySnapshots,
            })
            .from(tasks)
            .leftJoin(applications, eq(applications.id, tasks.applicationId))
            .leftJoin(vacancySnapshots, eq(vacancySnapshots.vacancyId, applications.vacancyId))
            .where(and(...where))
            .orderBy(sql`${tasks.receivedOn} asc nulls last`, asc(tasks.id))
            .limit(filter.limit)
    }

    /** Status changes the person made (not an import's, not an interview's), for the funnel. */
    async funnelEvents(userId: string) {
        return this.db
            .select({
                applicationId: applicationEvents.applicationId,
                to: applicationEvents.to,
                at: applicationEvents.at,
            })
            .from(applicationEvents)
            .innerJoin(applications, eq(applications.id, applicationEvents.applicationId))
            .where(
                and(
                    eq(applications.userId, userId),
                    inArray(applicationEvents.kind, [
                        'created',
                        'status',
                    ]),
                    isNull(applicationEvents.cause),
                ),
            )
    }

    async funnelInterviews(userId: string) {
        return this.db
            .select({
                applicationId: interviews.applicationId,
                day: interviews.day,
                stage: interviews.stage,
                result: interviews.result,
            })
            .from(interviews)
            .where(
                and(eq(interviews.userId, userId), or(isNull(interviews.result), ne(interviews.result, 'cancelled'))),
            )
    }

    async funnelRecords(userId: string): Promise<FunnelRecordRow[]> {
        return this.db
            .select()
            .from(funnelRecords)
            .where(eq(funnelRecords.userId, userId))
            .orderBy(asc(funnelRecords.fromDay))
    }

    /** One record per person and range: the same row imported again replaces its figures. */
    async putRecord(
        tx: Tx,
        values: Omit<FunnelRecordRow, 'id' | 'createdAt' | 'updatedAt'>,
    ): Promise<{
        created: boolean
    }> {
        const [row] = await tx
            .insert(funnelRecords)
            .values({
                id: uuidv7(),
                ...values,
            })
            .onConflictDoUpdate({
                target: [
                    funnelRecords.userId,
                    funnelRecords.fromDay,
                    funnelRecords.toDay,
                ],
                set: {
                    ...values,
                    updatedAt: sql`now()`,
                },
            })
            .returning({
                created: sql<boolean>`(xmax = 0)`,
            })
        return {
            created: Boolean(row?.created),
        }
    }

    /** Applications to apply to: new or to apply, with an open vacancy, not the same as another. */
    async candidates(userId: string) {
        return this.db
            .select({
                application: applications,
                vacancy: vacancySnapshots,
            })
            .from(applications)
            .innerJoin(vacancySnapshots, eq(vacancySnapshots.vacancyId, applications.vacancyId))
            .where(
                and(
                    eq(applications.userId, userId),
                    inArray(applications.status, [
                        'new',
                        'to_apply',
                    ]),
                    isNull(applications.sameAs),
                    ne(vacancySnapshots.state, 'closed'),
                ),
            )
    }

    /** Applications the person moved to `applied` in [from, to), with their groups. */
    async appliedBetween(userId: string, from: Date, to: Date) {
        return this.db
            .selectDistinct({
                applicationId: applications.id,
                group: applications.group,
                matchGroup: sql<string | null>`${applications.match}->>'group'`,
            })
            .from(applicationEvents)
            .innerJoin(applications, eq(applications.id, applicationEvents.applicationId))
            .where(
                and(
                    eq(applications.userId, userId),
                    inArray(applicationEvents.kind, [
                        'created',
                        'status',
                    ]),
                    eq(applicationEvents.to, 'applied'),
                    isNull(applicationEvents.cause),
                    gte(applicationEvents.at, from),
                    lt(applicationEvents.at, to),
                ),
            )
    }

    /**
     * "No answer?": the employer's move (applied up to final), nothing for
     * `before`, no interview from `today` on.
     */
    async silent(userId: string, before: Date, today: string) {
        const activity = sql`coalesce(${applications.activityAt}, ${applications.statusChangedAt})`
        return this.db
            .select({
                application: applications,
                vacancy: vacancySnapshots,
            })
            .from(applications)
            .leftJoin(vacancySnapshots, eq(vacancySnapshots.vacancyId, applications.vacancyId))
            .where(
                and(
                    eq(applications.userId, userId),
                    inArray(applications.status, [
                        'applied',
                        'hr',
                        'tech',
                        'final',
                    ]),
                    isNull(applications.sameAs),
                    sql`${activity} < ${before}`,
                    notExists(
                        this.db
                            .select({
                                one: sql`1`,
                            })
                            .from(interviews)
                            .where(and(eq(interviews.applicationId, applications.id), gte(interviews.day, today))),
                    ),
                ),
            )
            .orderBy(sql`${activity} asc`, asc(applications.id))
    }

    /** Every application of the person with its company, for matching a sheet's company. */
    async withCompanies(tx: Tx, userId: string) {
        return tx
            .select({
                application: applications,
                company: vacancySnapshots.company,
            })
            .from(applications)
            .leftJoin(vacancySnapshots, eq(vacancySnapshots.vacancyId, applications.vacancyId))
            .where(and(eq(applications.userId, userId), isNull(applications.sameAs)))
            .orderBy(desc(applications.statusChangedAt))
    }
}
