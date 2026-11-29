import { z } from 'zod'
import { interviewSchema, taskSchema } from '../agenda/records.schemas.js'
import { fits, groups, statuses } from './statuses.js'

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
        /** Null while its link is still being read and parsed, without a link, and for one that is the same as another. */
        vacancyId: z.uuid().nullable(),
        /** The raw item of tailor-api-sources its link became, until that is a vacancy. */
        rawId: z.uuid().nullable(),
        /** What the application is called before there is a vacancy (a company, a role). */
        label: z.string().nullable(),
        status: z.enum(statuses),
        group: z.enum(groups).nullable(),
        priority: z.int().nullable(),
        notes: z.string(),
        /** The person's own key of it (the row number of their list), once per person. */
        externalRef: z.string().nullable(),
        /** The application this one turned out to be (a link of a vacancy the person already has). */
        sameAs: z.uuid().nullable(),
        vacancy: vacancySnapshotSchema.nullable(),
        match: matchSummarySchema.nullable(),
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
        /** `created`, `status`, `group`, `priority`, `notes`, `linked`, `same_as`, `match`, `follow_up` (`to`: what was sent); `imported` and `cv` in old rows. */
        kind: z.string(),
        from: z.string().nullable(),
        to: z.string().nullable(),
        by: z.uuid().nullable(),
        /** Why a status changed when the person did not set it directly: `interview`; `entered`: an application entered afterwards that the funnel does not count. */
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
        /** Other applications that are the same as this one (added twice by their links). */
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
    /** Only these applications (comma-separated ids, at most 200). */
    ids: z
        .string()
        .transform(value =>
            value
                .split(',')
                .map(part => part.trim())
                .filter(Boolean),
        )
        .pipe(z.array(z.uuid()).min(1).max(200))
        .optional(),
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
    /** `true`: only applications whose link is not a vacancy yet (`rawId`, no vacancy); `false`: only those with a vacancy. */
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
        /** A vacancy of the base. Without it, `rawId` or `label` (or both). */
        vacancyId: z.uuid().optional(),
        /** The raw item of tailor-api-sources a link became: the application gets its vacancy when the catalog has it. */
        rawId: z.uuid().optional(),
        /** What to call the application before there is a vacancy (a company, a role). */
        label: z.string().trim().min(1).max(2_000).optional(),
        /** The person's own key (the row number of their list): a second application with it is a 409 with `applicationId`. */
        externalRef: z.string().trim().min(1).max(300).optional(),
        status: z.enum(statuses).default('new'),
        group: z.enum(groups).nullable().default(null),
        priority: z.int().min(1).max(100).nullable().default(null),
        notes: notes.default(''),
        /** When the status was reached, for an application entered afterwards; by default now. Not in the future. */
        statusAt: z.iso.datetime().optional(),
        /** `false`: the funnel does not count this status (the person recorded those weeks by hand). */
        countInFunnel: z.boolean().default(true),
    })
    .refine(value => value.vacancyId !== undefined || value.rawId !== undefined || value.label !== undefined, {
        error: 'Give vacancyId, rawId or label',
        path: [
            'vacancyId',
        ],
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
