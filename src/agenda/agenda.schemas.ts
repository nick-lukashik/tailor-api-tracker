import { z } from 'zod'
import { applicationSchema } from '../pool/pool.schemas.js'
import { groups } from '../pool/statuses.js'
import { conversionNames, metrics } from './funnel.js'
import { interviewResults, interviewStages, taskKinds, taskStatuses } from './kinds.js'
import { interviewSchema, taskSchema } from './records.schemas.js'
import { isTimeZone } from './zoned.js'

/**
 * An object with exactly these keys, each of `value`: OpenAPI then lists them
 * as `properties` (a `z.record` over an enum would be an open map to a client).
 */
const keyed = <K extends string, V extends z.ZodType>(keys: readonly K[], value: V) =>
    z.strictObject(
        Object.fromEntries(
            keys.map(key => [
                key,
                value,
            ]),
        ) as Record<K, V>,
    )

const timeZone = z.string().max(64).refine(isTimeZone, {
    error: 'an IANA time zone, such as Europe/Berlin',
})
const day = z.iso.date()
const time = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, {
    error: 'HH:MM',
})
const text = (max: number) => z.string().max(max)
/** The person's own key of a record (a row of their list): a second one with it is a 409 with the first one's id. */
const externalRef = z.string().trim().min(1).max(300)

const interviewFields = {
    /** The day; with `time` the start in `timeZone`. */
    day,
    time: time.nullable().optional(),
    endTime: time.nullable().optional(),
    /** By default the person's (settings). */
    timeZone: timeZone.optional(),
    stage: z.enum(interviewStages),
    result: z.enum(interviewResults).nullable().optional(),
    issues: text(20_000).optional(),
    reason: text(20_000).optional(),
    next: text(20_000).optional(),
}

export const createInterviewSchema = z
    .strictObject({
        ...interviewFields,
        externalRef: externalRef.optional(),
    })
    .meta({
        id: 'CreateInterview',
    })
export type CreateInterview = z.output<typeof createInterviewSchema>

export const updateInterviewSchema = z
    .strictObject({
        baseRevision: z.int().min(1).optional(),
        day: day.optional(),
        time: time.nullable().optional(),
        endTime: time.nullable().optional(),
        timeZone: timeZone.optional(),
        stage: z.enum(interviewStages).optional(),
        result: z.enum(interviewResults).nullable().optional(),
        issues: text(20_000).optional(),
        reason: text(20_000).optional(),
        next: text(20_000).optional(),
    })
    .refine(value => Object.keys(value).some(key => key !== 'baseRevision'), {
        error: 'Nothing to change',
    })
    .meta({
        id: 'UpdateInterview',
    })
export type UpdateInterview = z.output<typeof updateInterviewSchema>

export const interviewListQuerySchema = z
    .object({
        /** Days in the person's zone, both included. */
        from: day.optional(),
        to: day.optional(),
        applicationId: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(500).default(200),
    })
    .refine(value => !(value.from && value.to) || value.from <= value.to, {
        error: '`from` after `to`',
        path: [
            'to',
        ],
    })
export type InterviewListQuery = z.output<typeof interviewListQuerySchema>

/** An interview with what it is of, for lists outside the application. */
export const interviewItemSchema = interviewSchema
    .extend({
        application: applicationSchema,
    })
    .meta({
        id: 'InterviewItem',
    })

export const interviewListSchema = z
    .object({
        items: z.array(interviewItemSchema),
    })
    .meta({
        id: 'InterviewList',
    })

const link = z.httpUrl().max(4_000)

export const createTaskSchema = z
    .strictObject({
        applicationId: z.uuid().nullable().default(null),
        /** Required without `applicationId`. */
        company: text(300).trim().min(1).nullable().default(null),
        kind: z.enum(taskKinds).default('other'),
        ask: text(2_000).trim().min(1),
        todo: text(20_000).default(''),
        status: z.enum(taskStatuses).default('todo'),
        receivedOn: day.nullable().default(null),
        dueOn: day.nullable().default(null),
        link: link.nullable().default(null),
        externalRef: externalRef.optional(),
    })
    .refine(value => value.applicationId !== null || value.company !== null, {
        error: 'Name the application or the company',
        path: [
            'company',
        ],
    })
    .meta({
        id: 'CreateTask',
    })
export type CreateTask = z.output<typeof createTaskSchema>

export const updateTaskSchema = z
    .strictObject({
        baseRevision: z.int().min(1).optional(),
        applicationId: z.uuid().nullable().optional(),
        company: text(300).trim().min(1).nullable().optional(),
        kind: z.enum(taskKinds).optional(),
        ask: text(2_000).trim().min(1).optional(),
        todo: text(20_000).optional(),
        status: z.enum(taskStatuses).optional(),
        receivedOn: day.nullable().optional(),
        dueOn: day.nullable().optional(),
        link: link.nullable().optional(),
    })
    .refine(value => Object.keys(value).some(key => key !== 'baseRevision'), {
        error: 'Nothing to change',
    })
    .meta({
        id: 'UpdateTask',
    })
export type UpdateTask = z.output<typeof updateTaskSchema>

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

export const taskListQuerySchema = z.object({
    /** One status or several, comma-separated. */
    status: csv(taskStatuses).optional(),
    applicationId: z.uuid().optional(),
    /** `true`: only tasks of no application. */
    standalone: z.stringbool().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
})
export type TaskListQuery = z.output<typeof taskListQuerySchema>

export const taskItemSchema = taskSchema
    .extend({
        application: applicationSchema.nullable(),
    })
    .meta({
        id: 'TaskItem',
    })

export const taskListSchema = z
    .object({
        items: z.array(taskItemSchema),
    })
    .meta({
        id: 'TaskList',
    })

export const followUpSchema = z
    .strictObject({
        /** What was sent or asked; goes into the notes' history as a fact, not the notes. */
        note: text(2_000).optional(),
    })
    .meta({
        id: 'FollowUp',
    })
export type FollowUp = z.output<typeof followUpSchema>

const limit = z.int().min(0).max(100)
const limits = keyed(groups, limit.optional())

export const settingsSchema = z
    .object({
        timeZone: z.string(),
        /** An application with no news for this many days is "no answer?". */
        followUpDays: z.int(),
        goals: keyed(conversionNames, z.number()),
        /** At most this many applications a day per group; a group not named has no limit. */
        dailyLimits: limits,
        /** At most this many applications on a weekday, on Saturday or Sunday; null: no limit. */
        weekdayTotal: z.int().nullable(),
        weekendTotal: z.int().nullable(),
        revision: z.int(),
    })
    .meta({
        id: 'TrackerSettings',
    })
export type Settings = z.output<typeof settingsSchema>

const share = z.number().min(0).max(1)

export const updateSettingsSchema = z
    .strictObject({
        timeZone: timeZone.optional(),
        followUpDays: z.int().min(1).max(90).optional(),
        goals: z
            .strictObject({
                appliedToHr: share.optional(),
                hrToTech: share.optional(),
                techPassed: share.optional(),
            })
            .optional(),
        dailyLimits: limits.optional(),
        weekdayTotal: z.int().min(0).max(200).nullable().optional(),
        weekendTotal: z.int().min(0).max(200).nullable().optional(),
    })
    .meta({
        id: 'UpdateTrackerSettings',
    })
export type UpdateSettings = z.output<typeof updateSettingsSchema>

const figures = keyed(metrics, z.int())
const maybeFigures = keyed(metrics, z.int().nullable())
const conversions = keyed(conversionNames, z.number().nullable())

export const funnelQuerySchema = z
    .object({
        /** Days in the person's zone; by default from the first week with figures to this week. */
        from: day.optional(),
        to: day.optional(),
    })
    .refine(value => !(value.from && value.to) || value.from <= value.to, {
        error: '`from` after `to`',
        path: [
            'to',
        ],
    })
    .refine(
        value =>
            !(value.from && value.to)
            || new Date(value.to).getTime() - new Date(value.from).getTime() <= 3 * 366 * 86_400_000,
        {
            error: 'at most three years',
            path: [
                'from',
            ],
        },
    )
export type FunnelQuery = z.output<typeof funnelQuerySchema>

export const funnelSchema = z
    .object({
        timeZone: z.string(),
        goals: keyed(conversionNames, z.number()),
        weeks: z.array(
            z.object({
                /** Monday and Sunday. */
                start: day,
                end: day,
                /** What Tailor counted from statuses and interviews. */
                counted: figures,
                /** What the person recorded by hand for the week (`PUT /funnel/records`); null where not recorded. */
                recorded: maybeFigures.nullable(),
                recordLabels: z.array(z.string()),
                /** Recorded where recorded, else counted. */
                figures,
                conversions,
                /** Conversions under their goal. */
                belowGoal: z.array(z.enum(conversionNames)),
            }),
        ),
        total: z.object({
            from: day,
            to: day,
            figures,
            conversions,
            belowGoal: z.array(z.enum(conversionNames)),
        }),
        /** Records longer than a week (an estimate of months): not in the weeks or the total. */
        periods: z.array(
            z.object({
                label: z.string(),
                from: day,
                to: day,
                estimate: z.boolean(),
                figures,
                conversions,
                belowGoal: z.array(z.enum(conversionNames)),
            }),
        ),
    })
    .meta({
        id: 'Funnel',
    })

export const todayQuerySchema = z.object({
    /** A day in the person's zone; by default today. */
    day: day.optional(),
    /** At most this many applications to apply to. */
    limit: z.coerce.number().int().min(1).max(200).default(20),
})
export type TodayQuery = z.output<typeof todayQuerySchema>

export const followUpItemSchema = applicationSchema
    .extend({
        /** When something last happened on it. */
        activityAt: z.iso.datetime(),
        /** Days since then. */
        silentDays: z.int(),
    })
    .meta({
        id: 'FollowUpItem',
    })

export const todaySchema = z
    .object({
        day,
        timeZone: z.string(),
        apply: z.object({
            /** In the owner's triage order: group A first, then priority, then fit. */
            items: z.array(applicationSchema),
            /** Moved to `applied` today, per group (the group of the application, else of its match). */
            appliedToday: keyed(groups, z.int()),
            /** Moved to `applied` today in all, those of no group (not triaged, not matched) too. */
            appliedTodayTotal: z.int(),
            /** What each group's limit leaves today; null: no limit. */
            left: keyed(groups, z.int().nullable()),
            /** What the day's total leaves; null: no total. */
            dayLeft: z.int().nullable(),
            /** Candidates over a limit, not in the list. */
            overLimit: z.int(),
            /** Candidates beyond `limit`. */
            more: z.int(),
            /** Candidates with no group yet: triage them first. */
            untriaged: z.int(),
        }),
        /** "No answer?": applied, no news for `followUpDays`, no interview ahead. Never changed by Tailor. */
        followUps: z.array(followUpItemSchema),
        interviews: z.object({
            today: z.array(interviewItemSchema),
            tomorrow: z.array(interviewItemSchema),
        }),
        /** Open tasks, the oldest mail first. */
        tasks: z.array(taskItemSchema),
    })
    .meta({
        id: 'Today',
    })

const recorded = z.int().min(0).max(100_000).nullable().default(null)

export const putFunnelRecordSchema = z
    .strictObject({
        /** What the person calls the period (`12–15.11`, `Sep–Nov (estimate)`). */
        label: z.string().trim().min(1).max(100),
        /** The first and the last day; one record per range, a second put replaces it. */
        from: day,
        to: day,
        /** A rough figure for months: shown apart, not in the weeks or the total. */
        estimate: z.boolean().default(false),
        /** Each figure null where the person did not count it. */
        applied: recorded,
        hr: recorded,
        tech: recorded,
        passed: recorded,
        offers: recorded,
        /** Where the figures come from (`person`, a sheet's name). */
        source: z.string().trim().min(1).max(200).default('person'),
    })
    .refine(value => value.from <= value.to, {
        error: '`from` after `to`',
        path: [
            'to',
        ],
    })
    .meta({
        id: 'PutFunnelRecord',
    })
export type PutFunnelRecord = z.output<typeof putFunnelRecordSchema>

export const funnelRecordSchema = z
    .object({
        id: z.uuid(),
        label: z.string(),
        from: day,
        to: day,
        estimate: z.boolean(),
        ...(Object.fromEntries(
            metrics.map(metric => [
                metric,
                z.int().nullable(),
            ]),
        ) as Record<(typeof metrics)[number], z.ZodNullable<z.ZodInt>>),
        source: z.string(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({
        id: 'FunnelRecord',
    })
export type FunnelRecordView = z.output<typeof funnelRecordSchema>

export const funnelRecordListSchema = z
    .object({
        /** By their first day. */
        items: z.array(funnelRecordSchema),
    })
    .meta({
        id: 'FunnelRecordList',
    })
