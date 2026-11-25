import { sql } from 'drizzle-orm'
import {
    bigint,
    boolean,
    index,
    integer,
    jsonb,
    pgTable,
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

/** What an import brought along that has no column of its own: the sheet's row as it was. */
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
 * imported row whose link is still being read waits with `raw_id` and no
 * vacancy; the vacancy comes with `catalog.vacancy.upserted.v1` of that raw
 * item. A row that turns out to be a vacancy the person already has points at
 * that application (`same_as`) and keeps no vacancy of its own.
 */
export const applications = pgTable(
    'applications',
    {
        id: uuid('id').primaryKey(),
        userId: uuid('user_id').notNull(),
        vacancyId: uuid('vacancy_id'),
        /** The raw item of tailor-api-sources an imported link became, until it is a vacancy. */
        rawId: uuid('raw_id'),
        /** What to call it before there is a vacancy (the row's own text). */
        label: text('label'),
        status: text('status').notNull(),
        group: text('group'),
        /** 1 is the most urgent. */
        priority: integer('priority'),
        notes: text('notes').notNull().default(''),
        /** Which CV version to send (`with_ai_only`, `without_ai_only`), when the person chose one. */
        cvVariant: text('cv_variant'),
        /** An import's key of the row (`queue:86`): the same row imported again changes this application. */
        externalRef: text('external_ref'),
        imported: jsonb('imported').$type<Imported>(),
        sameAs: uuid('same_as'),
        match: jsonb('match').$type<MatchSummary>(),
        /** Bumped by every change: `baseVersion` of a PATCH must name it. */
        revision: integer('revision').notNull().default(1),
        createdAt: at('created_at').notNull().defaultNow(),
        updatedAt: at('updated_at').notNull().defaultNow(),
        statusChangedAt: at('status_changed_at').notNull().defaultNow(),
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
        /** `created`, `status`, `group`, `priority`, `notes`, `cv`, `linked`, `same_as`, `imported`, `match`. */
        kind: text('kind').notNull(),
        from: text('from'),
        to: text('to'),
        /** Who did it: a person, or null for this service itself (a link, a match). */
        by: uuid('by'),
        at: at('at').notNull().defaultNow(),
    },
    t => [
        index('application_events_application_idx').on(t.applicationId, t.seq),
    ],
)
