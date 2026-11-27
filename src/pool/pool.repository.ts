import { Inject, Injectable } from '@nestjs/common'
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, type SQL, sql } from 'drizzle-orm'
import { DB } from '../common/database/database.js'
import { uuidv7 } from '../common/ids.js'
import { applicationEvents, applications, interviews, tasks, vacancySnapshots } from '../db/schema.js'
import type {
    ApplicationEventRow,
    ApplicationRow,
    Db,
    NewApplication,
    NewSnapshot,
    SnapshotRow,
    Tx,
} from '../db/types.js'
import type { ApplicationListQuery } from './pool.schemas.js'

type Executor = Db | Tx

export type ApplicationWithVacancy = {
    application: ApplicationRow
    vacancy: SnapshotRow | null
}

/** `%word%` for LIKE, with the pattern characters escaped. */
const like = (word: string) => `%${word.toLowerCase().replace(/[\\%_]/g, char => `\\${char}`)}%`

export type NewEvent = {
    applicationId: string
    kind: string
    from?: string | null
    to?: string | null
    by?: string | null
    cause?: string | null
    at?: Date
}

@Injectable()
export class PoolRepository {
    constructor(@Inject(DB) private readonly db: Db) {}

    async putSnapshot(tx: Executor, snapshot: NewSnapshot) {
        await tx
            .insert(vacancySnapshots)
            .values(snapshot)
            .onConflictDoUpdate({
                target: vacancySnapshots.vacancyId,
                set: {
                    ...snapshot,
                    updatedAt: sql`now()`,
                },
                // An older event arriving late does not undo a newer copy.
                setWhere: sql`${vacancySnapshots.version} <= excluded.version`,
            })
    }

    async snapshot(vacancyId: string, tx: Executor = this.db): Promise<SnapshotRow | undefined> {
        const [row] = await tx.select().from(vacancySnapshots).where(eq(vacancySnapshots.vacancyId, vacancyId))
        return row
    }

    async insert(tx: Tx, values: Omit<NewApplication, 'id'>): Promise<ApplicationRow> {
        const [row] = await tx
            .insert(applications)
            .values({
                id: uuidv7(),
                ...values,
            })
            .returning()
        if (!row) throw new Error('application was not created')
        return row
    }

    async update(tx: Tx, id: string, values: Partial<NewApplication>): Promise<ApplicationRow> {
        const [row] = await tx
            .update(applications)
            .set({
                ...values,
                revision: sql`${applications.revision} + 1`,
                updatedAt: sql`now()`,
            })
            .where(eq(applications.id, id))
            .returning()
        if (!row) throw new Error(`application ${id} is gone`)
        return row
    }

    async addEvents(tx: Tx, events: NewEvent[]) {
        if (events.length === 0) return
        await tx.insert(applicationEvents).values(
            events.map(event => ({
                id: uuidv7(),
                ...event,
            })),
        )
    }

    /** One at a time per person and vacancy (or per person and own key): two requests cannot both create. */
    async lockKey(tx: Tx, key: string) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
    }

    async lock(tx: Tx, userId: string, id: string): Promise<ApplicationRow | undefined> {
        const [row] = await tx
            .select()
            .from(applications)
            .where(and(eq(applications.id, id), eq(applications.userId, userId)))
            .for('update')
        return row
    }

    async byVacancy(tx: Executor, userId: string, vacancyId: string): Promise<ApplicationRow | undefined> {
        const [row] = await tx
            .select()
            .from(applications)
            .where(and(eq(applications.userId, userId), eq(applications.vacancyId, vacancyId)))
        return row
    }

    async byRef(tx: Executor, userId: string, ref: string): Promise<ApplicationRow | undefined> {
        const [row] = await tx
            .select()
            .from(applications)
            .where(and(eq(applications.userId, userId), eq(applications.externalRef, ref)))
            .for('update')
        return row
    }

    /** Applications of a raw item's link that wait for its vacancy, of every person. */
    async waitingFor(tx: Tx, rawId: string): Promise<ApplicationRow[]> {
        return tx
            .select()
            .from(applications)
            .where(and(eq(applications.rawId, rawId), isNull(applications.vacancyId), isNull(applications.sameAs)))
            .orderBy(asc(applications.id))
            .for('update')
    }

    async get(userId: string, id: string): Promise<ApplicationWithVacancy | undefined> {
        const [row] = await this.withVacancy()
            .where(and(eq(applications.userId, userId), eq(applications.id, id)))
            .limit(1)
        return row
    }

    async history(applicationId: string): Promise<ApplicationEventRow[]> {
        return this.db
            .select()
            .from(applicationEvents)
            .where(eq(applicationEvents.applicationId, applicationId))
            .orderBy(asc(applicationEvents.seq))
    }

    /** Something happened on it: the "no answer?" clock starts again. Not a change of the application itself. */
    async touch(tx: Tx, id: string) {
        await tx
            .update(applications)
            .set({
                activityAt: sql`now()`,
            })
            .where(eq(applications.id, id))
    }

    async interviewsOf(applicationId: string) {
        return this.db
            .select()
            .from(interviews)
            .where(eq(interviews.applicationId, applicationId))
            .orderBy(asc(interviews.day), sql`${interviews.startsAt} asc nulls last`, asc(interviews.id))
    }

    async tasksOf(applicationId: string) {
        return this.db
            .select()
            .from(tasks)
            .where(eq(tasks.applicationId, applicationId))
            .orderBy(sql`${tasks.receivedOn} asc nulls last`, asc(tasks.id))
    }

    async sameAsOf(userId: string, id: string): Promise<ApplicationWithVacancy[]> {
        return this.withVacancy()
            .where(and(eq(applications.userId, userId), eq(applications.sameAs, id)))
            .orderBy(asc(applications.id))
    }

    /** The person's applications at `companyKey` with one of `statuses`, but `exceptId`. */
    async atCompany(
        userId: string,
        companyKey: string,
        statusList: readonly string[],
        exceptId?: string,
    ): Promise<ApplicationWithVacancy[]> {
        const where = [
            eq(applications.userId, userId),
            eq(vacancySnapshots.companyKey, companyKey),
            inArray(applications.status, [
                ...statusList,
            ]),
        ]
        if (exceptId) where.push(ne(applications.id, exceptId))
        return this.withVacancy()
            .where(and(...where))
            .orderBy(desc(applications.statusChangedAt))
    }

    async list(
        userId: string,
        query: ApplicationListQuery,
        offset: number,
    ): Promise<{
        rows: ApplicationWithVacancy[]
        total: number
    }> {
        const where: SQL[] = [
            eq(applications.userId, userId),
        ]
        if (query.status)
            where.push(
                inArray(applications.status, [
                    ...query.status,
                ]),
            )
        if (query.group) {
            const named = query.group.filter(group => group !== 'none')
            const parts: SQL[] = []
            if (named.length) parts.push(inArray(applications.group, named))
            if (query.group.includes('none')) parts.push(isNull(applications.group))
            const part = or(...parts)
            if (part) where.push(part)
        }
        if (query.fit) {
            const named = query.fit.filter(fit => fit !== 'none')
            const parts: SQL[] = []
            if (named.length) parts.push(sql`${applications.match}->>'fit' in ${named}`)
            if (query.fit.includes('none')) parts.push(isNull(applications.match))
            const part = or(...parts)
            if (part) where.push(part)
        }
        if (query.ids) where.push(inArray(applications.id, query.ids))
        if (query.waiting === true) where.push(isNull(applications.vacancyId), isNotNull(applications.rawId))
        if (query.waiting === false) where.push(isNotNull(applications.vacancyId))
        if (!query.sameAs) where.push(isNull(applications.sameAs))
        for (const word of query.q?.split(/\s+/).filter(Boolean) ?? [])
            where.push(
                sql`lower(concat_ws(' ', ${vacancySnapshots.title}, ${vacancySnapshots.company}, ${applications.label}, ${applications.notes})) like ${like(word)}`,
            )

        const order =
            query.sort === 'newest'
                ? [
                      desc(applications.id),
                  ]
                : query.sort === 'status_changed'
                  ? [
                        desc(applications.statusChangedAt),
                        desc(applications.id),
                    ]
                  : [
                        sql`${applications.group} asc nulls last`,
                        sql`${applications.priority} asc nulls last`,
                        asc(applications.id),
                    ]
        const condition = and(...where)
        const [rows, [count]] = await Promise.all([
            this.withVacancy()
                .where(condition)
                .orderBy(...order)
                .limit(query.limit + 1)
                .offset(offset),
            this.db
                .select({
                    total: sql<number>`count(*)::int`,
                })
                .from(applications)
                .leftJoin(vacancySnapshots, eq(vacancySnapshots.vacancyId, applications.vacancyId))
                .where(condition),
        ])
        return {
            rows,
            total: count?.total ?? 0,
        }
    }

    private withVacancy() {
        return this.db
            .select({
                application: applications,
                vacancy: vacancySnapshots,
            })
            .from(applications)
            .leftJoin(vacancySnapshots, eq(vacancySnapshots.vacancyId, applications.vacancyId))
            .$dynamic()
    }
}
