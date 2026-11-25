import { z } from 'zod'
import { interviewSchema, taskSchema } from '../agenda/records.schemas.js'
import { fits, groups, statuses } from './statuses.js'

/** Which CV to send: the base CV with its AI-only parts or without them (D-137). */
export const cvVariants = [
    'with_ai_only',
    'without_ai_only',
] as const

const csv = <
    T extends readonly [
        string,
        ...string[],
    ],
>(
    values: T,
) =>
    z
        .string()
        .transform(value =>
            value
                .split(',')
                .map(part => part.trim())
                .filter(Boolean),
        )
        .pipe(z.array(z.enum(values)).min(1))

export const vacancySnapshotSchema = z
    .object({
        id: z.uuid(),
        version: z.int(),
        state: z.string(),
        url: z.string().nullable(),
        title: z.string().nullable(),
        company: z.string().nullable(),
        role: z.string(),
        primaryTech: z.string().nullable(),
        remote: z.string(),
        location: z.string().nullable(),
        aiRequirements: z.boolean(),
        technologies: z.array(z.string()),
        duplicateOf: z.uuid().nullable(),
    })
    .meta({
        id: 'PoolVacancy',
    })

export const matchSummarySchema = z
    .object({
        matchId: z.uuid(),
        vacancyVersion: z.int(),
        profileVersion: z.int(),
        /** The group the rules give (the owner's triage, applied by tailor-api-generator). */
        group: z.enum(groups),
        fit: z.enum(fits),
        /** Share of must requirements closed by cases (a partial counts half), 0–1. */
        score: z.number(),
        /** Whether the base CV (D-137) closes every must requirement and names every required technology. */
        baseCvCoversMusts: z.boolean(),
        missingSkills: z.array(z.string()),
        redFlags: z.array(z.string()),
        finishedAt: z.iso.datetime(),
    })
    .meta({
        id: 'MatchSummary',
    })

export const applicationSchema = z
    .object({
        id: z.uuid(),
        /** Null while an imported link is still being read and parsed, and for a row that is the same as another. */
        vacancyId: z.uuid().nullable(),
        rawId: z.uuid().nullable(),
        /** What the application is called before there is a vacancy (an imported row's text). */
        label: z.string().nullable(),
        status: z.enum(statuses),
        group: z.enum(groups).nullable(),
        priority: z.int().nullable(),
        notes: z.string(),
        cvVariant: z.enum(cvVariants).nullable(),
        externalRef: z.string().nullable(),
        /** The application this one turned out to be (an imported row of a vacancy the person already has). */
        sameAs: z.uuid().nullable(),
        vacancy: vacancySnapshotSchema.nullable(),
        match: matchSummarySchema.nullable(),
        imported: z
            .object({
                source: z.string(),
                ref: z.string(),
                columns: z.record(
                    z.string(),
                    z.union([
                        z.string(),
                        z.number(),
                        z.boolean(),
                        z.null(),
                    ]),
                ),
            })
            .nullable(),
        /** Pass as `baseRevision` with a change. */
        revision: z.int(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
        statusChangedAt: z.iso.datetime(),
        /** When something last happened on it (a status, an interview, a task, a follow-up). */
        activityAt: z.iso.datetime(),
    })
    .meta({
        id: 'Application',
    })
export type Application = z.output<typeof applicationSchema>

export const applicationEventSchema = z
    .object({
        id: z.uuid(),
        /** `created`, `status`, `group`, `priority`, `notes`, `cv`, `linked`, `same_as`, `imported`, `match`, `follow_up` (`to`: what was sent). */
        kind: z.string(),
        from: z.string().nullable(),
        to: z.string().nullable(),
        by: z.uuid().nullable(),
        /** Why a status changed when the person did not set it directly: `interview`. */
        cause: z.string().nullable(),
        at: z.iso.datetime(),
    })
    .meta({
        id: 'ApplicationEvent',
    })

export const applicationDetailSchema = z
    .object({
        application: applicationSchema,
        /** Oldest first. */
        history: z.array(applicationEventSchema),
        /** The person's other applications to the same company that got as far as `applied`. */
        appliedBefore: z.array(applicationSchema),
        /** Other applications that are the same as this one (imported twice). */
        sameAs: z.array(applicationSchema),
        /** Its interviews, by day. */
        interviews: z.array(interviewSchema),
        /** What its employer asked for by mail, the oldest first. */
        tasks: z.array(taskSchema),
    })
    .meta({
        id: 'ApplicationDetail',
    })

export const sorts = [
    /** Group A first, then by priority, then the oldest. The owner's queue order. */
    'queue',
    'newest',
    'status_changed',
] as const

export const applicationListQuerySchema = z.object({
    /** One status or several, comma-separated. */
    status: csv(statuses).optional(),
    /** One group or several; `none` for applications without one. */
    group: csv([
        ...groups,
        'none',
    ]).optional(),
    /** The fit of the latest match; `none` for applications not matched yet. */
    fit: csv([
        ...fits,
        'none',
    ]).optional(),
    /** `true`: only imported links that are not a vacancy yet; `false`: only those with a vacancy. */
    waiting: z.stringbool().optional(),
    /** Applications that are the same as another are left out unless `true`. */
    sameAs: z.stringbool().default(false),
    /** Words to find in the title, company, label and notes; every word must be there. */
    q: z.string().trim().min(1).max(200).optional(),
    sort: z.enum(sorts).default('queue'),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.string().max(200).optional(),
})
export type ApplicationListQuery = z.output<typeof applicationListQuerySchema>

export const applicationListSchema = z
    .object({
        items: z.array(applicationSchema),
        /** Every application that matches the filters, on all pages. */
        total: z.int(),
        nextCursor: z.string().nullable(),
    })
    .meta({
        id: 'ApplicationList',
    })

const notes = z.string().max(20_000)

export const createApplicationSchema = z
    .strictObject({
        vacancyId: z.uuid(),
        status: z.enum(statuses).default('new'),
        group: z.enum(groups).nullable().default(null),
        priority: z.int().min(1).max(100).nullable().default(null),
        notes: notes.default(''),
        cvVariant: z.enum(cvVariants).nullable().default(null),
    })
    .meta({
        id: 'CreateApplication',
    })
export type CreateApplication = z.output<typeof createApplicationSchema>

export const updateApplicationSchema = z
    .strictObject({
        /** The `revision` the change was made on; a 409 when it is not the current one. */
        baseRevision: z.int().min(1).optional(),
        status: z.enum(statuses).optional(),
        group: z.enum(groups).nullable().optional(),
        priority: z.int().min(1).max(100).nullable().optional(),
        notes: notes.optional(),
        cvVariant: z.enum(cvVariants).nullable().optional(),
    })
    .refine(value => Object.keys(value).some(key => key !== 'baseRevision'), {
        error: 'Nothing to change',
    })
    .meta({
        id: 'UpdateApplication',
    })
export type UpdateApplication = z.output<typeof updateApplicationSchema>

export const appliedBeforeQuerySchema = z
    .object({
        /** The company as any posting writes it (`Acme, Inc.` and `ACME` are one). */
        company: z.string().trim().min(1).max(300).optional(),
        /** Or a vacancy of the base: its company. */
        vacancyId: z.uuid().optional(),
    })
    .refine(value => Boolean(value.company) !== Boolean(value.vacancyId), {
        error: 'Give either company or vacancyId',
    })
export type AppliedBeforeQuery = z.output<typeof appliedBeforeQuerySchema>

export const appliedBeforeSchema = z
    .object({
        /** The company key compared by; null when the vacancy has no company. */
        companyKey: z.string().nullable(),
        items: z.array(applicationSchema),
    })
    .meta({
        id: 'AppliedBefore',
    })

const cell = z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
])

/** One row of the owner's queue sheet («Очередь»), as the gateway sends it after the link went to intake. */
export const queueRowSchema = z.looseObject({
    number: z.int().min(1),
    group: z.string().nullable().optional(),
    priority: z
        .union([
            z.int(),
            z.string(),
            z.null(),
        ])
        .optional(),
    vacancy: z.string().max(2_000).nullable().optional(),
    url: z.string().max(4_000).nullable().optional(),
    cv: cell.optional(),
    notes: z.string().max(20_000).nullable().optional(),
    check: cell.optional(),
    status: z.string().max(200).nullable().optional(),
    baseCv: cell.optional(),
    missing: cell.optional(),
    textNeeded: cell.optional(),
    /** The raw item the link became in tailor-api-sources; null without a link or when intake refused it. */
    rawId: z.uuid().nullable().optional(),
    /** The vacancy that raw item already is, if the catalog has it. */
    vacancyId: z.uuid().nullable().optional(),
    /** Why intake refused the link, if it did. */
    intakeError: z.string().max(500).nullable().optional(),
})
export type QueueRow = z.output<typeof queueRowSchema>

export const queueImportSchema = z
    .strictObject({
        /** Which sheet (and when), kept with every row. */
        source: z.string().trim().min(1).max(200).default('queue'),
        rows: z.array(queueRowSchema).min(1).max(1_000),
    })
    .meta({
        id: 'QueueImport',
    })
export type QueueImport = z.output<typeof queueImportSchema>

export const importOutcomes = [
    /** The row's vacancy is in the pool. */
    'linked',
    /** The link is being read and parsed; the vacancy comes with its event. */
    'waiting',
    /** The vacancy is already another application of the person: this row points at it. */
    'same_as',
    /** No link, or intake refused it: an application with the row's text only. */
    'no_vacancy',
] as const

export const queueImportResultSchema = z
    .object({
        created: z.int(),
        updated: z.int(),
        outcomes: z.strictObject(
            Object.fromEntries(
                importOutcomes.map(outcome => [
                    outcome,
                    z.int(),
                ]),
            ) as Record<(typeof importOutcomes)[number], z.ZodInt>,
        ),
        items: z.array(
            z.object({
                ref: z.string(),
                applicationId: z.uuid(),
                created: z.boolean(),
                outcome: z.enum(importOutcomes),
            }),
        ),
    })
    .meta({
        id: 'QueueImportResult',
    })
