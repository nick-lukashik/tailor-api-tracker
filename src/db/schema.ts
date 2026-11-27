import { sql } from 'drizzle-orm'
import {
    bigint,
    boolean,
    date,
    index,
    integer,
    jsonb,
    pgTable,
    real,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

// Platform tables every service with events carries: outbox and inbox.
export { inbox, outbox } from '../common/messaging/outbox.schema.js'

/** Millisecond precision, so an ISO string from JSON round-trips exactly. */
const at = (name: string) =>
    timestamp(name, {
        withTimezone: true,
        precision: 3,
    })

/** What the removed sheet import brought along (D-166); not written any more. */
export type Imported = {
    source: string
    ref: string
    columns: Record<string, string | number | boolean | null>
}

/** The latest match of tailor-api-generator, as `generator.match.ready.v1` carried it. */
export type MatchSummary = {
    matchId: string
    vacancyVersion: number
    profileVersion: number
    group: 'A' | 'B' | 'C' | 'D'
    fit: 'strong' | 'partial' | 'weak'
    score: number
    baseCvCoversMusts: boolean
    missingSkills: string[]
    redFlags: string[]
    finishedAt: string
}

/**
 * A copy of what this service needs of a vacancy of tailor-api-catalog, kept
 * by `catalog.vacancy.upserted.v1` / `closed.v1` (or asked once when a person
 * adds a vacancy the copy has not seen yet).
 */
export const vacancySnapshots = pgTable(
    'vacancy_snapshots',
    {
        vacancyId: uuid('vacancy_id').primaryKey(),
        version: integer('version').notNull(),
        state: text('state').notNull(),
        url: text('url'),
        title: text('title'),
        company: text('company'),
        /** `companyKey(company)`: "applied to this company before" compares by it. */
        companyKey: text('company_key'),
        role: text('role').notNull(),
        primaryTech: text('primary_tech'),
        remote: text('remote').notNull(),
        location: text('location'),
        aiRequirements: boolean('ai_requirements').notNull(),
        technologies: text('technologies').array().notNull(),
        duplicateOf: uuid('duplicate_of'),
        updatedAt: at('updated_at').notNull().defaultNow(),
    },
    t => [
        index('vacancy_snapshots_company_key_idx').on(t.companyKey),
    ],
)

/**
 * One application: a person and a vacancy of the base, once per pair. An
 * application whose link is still being read waits with `raw_id` and no
 * vacancy; the vacancy comes with `catalog.vacancy.upserted.v1` of that raw
 * item. One that turns out to be a vacancy the person already has points at
 * that application (`same_as`) and keeps no vacancy of its own.
 */
export const applications = pgTable(
    'applications',
    {
        id: uuid('id').primaryKey(),
        userId: uuid('user_id').notNull(),
        vacancyId: uuid('vacancy_id'),
        /** The raw item of tailor-api-sources its link became, until it is a vacancy. */
        rawId: uuid('raw_id'),
        /** What to call it before there is a vacancy (the row's own text). */
        label: text('label'),
        status: text('status').notNull(),
        group: text('group'),
        /** 1 is the most urgent. */
        priority: integer('priority'),
        notes: text('notes').notNull().default(''),
        /** Unused since there is no AI split of CVs (D-161); to be dropped by a later migration. */
        cvVariant: text('cv_variant'),
        /** The person's own key of it (`queue:86`), once per person. */
        externalRef: text('external_ref'),
        /** Unused since the import went (D-166); to be dropped by a later migration. */
        imported: jsonb('imported').$type<Imported>(),
        sameAs: uuid('same_as'),
        match: jsonb('match').$type<MatchSummary>(),
        /** Bumped by every change: `baseVersion` of a PATCH must name it. */
        revision: integer('revision').notNull().default(1),
        createdAt: at('created_at').notNull().defaultNow(),
        updatedAt: at('updated_at').notNull().defaultNow(),
        statusChangedAt: at('status_changed_at').notNull().defaultNow(),
        /**
         * The last time something happened on the application: a status, an
         * interview, a task, a follow-up. "No answer?" counts from it; null
         * (rows before it existed): `status_changed_at`.
         */
        activityAt: at('activity_at'),
    },
    t => [
        uniqueIndex('applications_user_vacancy_key').on(t.userId, t.vacancyId).where(sql`${t.vacancyId} is not null`),
        uniqueIndex('applications_user_external_ref_key')
            .on(t.userId, t.externalRef)
            .where(sql`${t.externalRef} is not null`),
        index('applications_raw_id_idx').on(t.rawId).where(sql`${t.rawId} is not null`),
        index('applications_user_status_idx').on(t.userId, t.status, t.id),
    ],
)

/** What happened to an application, oldest first; never changed. */
export const applicationEvents = pgTable(
    'application_events',
    {
        id: uuid('id').primaryKey(),
        /** The order of events: ids made in one millisecond do not sort by time. */
        seq: bigint('seq', {
            mode: 'number',
        }).generatedAlwaysAsIdentity(),
        applicationId: uuid('application_id')
            .notNull()
            .references(() => applications.id, {
                onDelete: 'cascade',
            }),
        /** `created`, `status`, `group`, `priority`, `notes`, `linked`, `same_as`, `imported`, `match`, `follow_up`. */
        kind: text('kind').notNull(),
        from: text('from'),
        to: text('to'),
        /** Who did it: a person, or null for this service itself (a link, a match). */
        by: uuid('by'),
        /** Why a status changed when the person did not set it directly: `interview` (an interview's stage or result). */
        cause: text('cause'),
        at: at('at').notNull().defaultNow(),
    },
    t => [
        index('application_events_application_idx').on(t.applicationId, t.seq),
    ],
)

/**
 * An interview of an application: when (an instant with the zone it was
 * agreed in, or only a day), the stage, the result and what the person wrote
 * after it (sheet «Собеседования»).
 */
export const interviews = pgTable(
    'interviews',
    {
        id: uuid('id').primaryKey(),
        userId: uuid('user_id').notNull(),
        applicationId: uuid('application_id')
            .notNull()
            .references(() => applications.id, {
                onDelete: 'cascade',
            }),
        /** The day in `time_zone`; always set, also when the time is not known. */
        day: date('day', {
            mode: 'string',
        }).notNull(),
        startsAt: at('starts_at'),
        endsAt: at('ends_at'),
        timeZone: text('time_zone').notNull(),
        stage: text('stage').notNull(),
        result: text('result'),
        /** «Где просел, какие вопросы». */
        issues: text('issues').notNull().default(''),
        /** «Причина отказа». */
        reason: text('reason').notNull().default(''),
        /** «Следующий шаг»: what was agreed, links, who. */
        next: text('next').notNull().default(''),
        externalRef: text('external_ref'),
        revision: integer('revision').notNull().default(1),
        createdAt: at('created_at').notNull().defaultNow(),
        updatedAt: at('updated_at').notNull().defaultNow(),
    },
    t => [
        index('interviews_user_day_idx').on(t.userId, t.day),
        index('interviews_application_idx').on(t.applicationId),
        uniqueIndex('interviews_user_external_ref_key')
            .on(t.userId, t.externalRef)
            .where(sql`${t.externalRef} is not null`),
    ],
)

/**
 * Something an employer asked for by mail (a test, a video interview, a
 * form): of an application, or on its own with the company as written
 * (sheet «Почта: тесты и интервью»).
 */
export const tasks = pgTable(
    'tasks',
    {
        id: uuid('id').primaryKey(),
        userId: uuid('user_id').notNull(),
        applicationId: uuid('application_id').references(() => applications.id, {
            onDelete: 'set null',
        }),
        /** The company and role as the mail named them, for a task of no application. */
        company: text('company'),
        kind: text('kind').notNull(),
        /** «Что просят». */
        ask: text('ask').notNull(),
        /** «Что делать». */
        todo: text('todo').notNull().default(''),
        status: text('status').notNull(),
        /** The day of the mail. */
        receivedOn: date('received_on', {
            mode: 'string',
        }),
        dueOn: date('due_on', {
            mode: 'string',
        }),
        link: text('link'),
        externalRef: text('external_ref'),
        revision: integer('revision').notNull().default(1),
        createdAt: at('created_at').notNull().defaultNow(),
        updatedAt: at('updated_at').notNull().defaultNow(),
    },
    t => [
        index('tasks_user_status_idx').on(t.userId, t.status),
        index('tasks_application_idx').on(t.applicationId),
        uniqueIndex('tasks_user_external_ref_key').on(t.userId, t.externalRef).where(sql`${t.externalRef} is not null`),
    ],
)

/**
 * Funnel figures the person counted by hand before Tailor (sheet «Воронка»):
 * a week or a longer period, each figure null where the cell was empty.
 */
export const funnelRecords = pgTable(
    'funnel_records',
    {
        id: uuid('id').primaryKey(),
        userId: uuid('user_id').notNull(),
        label: text('label').notNull(),
        fromDay: date('from_day', {
            mode: 'string',
        }).notNull(),
        toDay: date('to_day', {
            mode: 'string',
        }).notNull(),
        estimate: boolean('estimate').notNull().default(false),
        applied: integer('applied'),
        hr: integer('hr'),
        tech: integer('tech'),
        passed: integer('passed'),
        offers: integer('offers'),
        source: text('source').notNull(),
        createdAt: at('created_at').notNull().defaultNow(),
        updatedAt: at('updated_at').notNull().defaultNow(),
    },
    t => [
        uniqueIndex('funnel_records_user_range_key').on(t.userId, t.fromDay, t.toDay),
    ],
)

/** A person's settings of the tracker; defaults where there is no row. */
export const settings = pgTable('settings', {
    userId: uuid('user_id').primaryKey(),
    timeZone: text('time_zone').notNull(),
    followUpDays: integer('follow_up_days').notNull(),
    goalAppliedToHr: real('goal_applied_to_hr').notNull(),
    goalHrToTech: real('goal_hr_to_tech').notNull(),
    goalTechPassed: real('goal_tech_passed').notNull(),
    /** At most this many applications a day per group; a missing group has no limit. */
    dailyLimits: jsonb('daily_limits').$type<Partial<Record<'A' | 'B' | 'C' | 'D', number>>>().notNull(),
    /** At most this many applications on a weekday and on Saturday or Sunday; null: no limit. */
    weekdayTotal: integer('weekday_total'),
    weekendTotal: integer('weekend_total'),
    revision: integer('revision').notNull().default(1),
    updatedAt: at('updated_at').notNull().defaultNow(),
})
