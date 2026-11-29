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

export const createInterviewSchema = z.strictObject(interviewFields).meta({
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
                /** What the person recorded by hand for the week (an import); null cells were empty. */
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

const cell = z.union([
    z.string(),
    z.number(),
    z.null(),
])
const count = z
    .union([
        z.int().min(0),
        z.null(),
        z.literal(''),
    ])
    .optional()

export const sheetsImportSchema = z
    .strictObject({
        source: z.string().trim().min(1).max(200).default('sheets'),
        /** The zone of the sheets' days and times; also the person's zone if they have none. */
        timeZone: timeZone.optional(),
        /** The year of the funnel's first day labels (`12–15.11`); by default this year. */
        year: z.int().min(2000).max(2100).optional(),
        /** Sheet «Воронка»: the goals (rows 1–3) and the weekly figures. */
        funnel: z
            .strictObject({
                goals: z
                    .strictObject({
                        appliedToHr: share.optional(),
                        hrToTech: share.optional(),
                        techPassed: share.optional(),
                    })
                    .optional(),
                rows: z
                    .array(
                        z.looseObject({
                            row: z.int().optional(),
                            week: z.string().trim().min(1).max(100),
                            applied: count,
                            hr: count,
                            tech: count,
                            passed: count,
                            offers: count,
                        }),
                    )
                    .max(200)
                    .default([]),
            })
            .optional(),
        /** Sheet «Собеседования». */
        interviews: z
            .array(
                z.looseObject({
                    row: z.int().optional(),
                    date: day,
                    time: time.nullable().optional(),
                    endTime: time.nullable().optional(),
                    company: z.string().trim().min(1).max(300),
                    stage: z.string().max(100),
                    result: z.string().max(100).nullable().optional(),
                    issues: z.string().max(20_000).nullable().optional(),
                    reason: z.string().max(20_000).nullable().optional(),
                    next: z.string().max(20_000).nullable().optional(),
                }),
            )
            .max(1_000)
            .default([]),
        /** Sheet «Почта: тесты и интервью». */
        tasks: z
            .array(
                z.looseObject({
                    row: z.int().optional(),
                    date: day.nullable().optional(),
                    company: z.string().trim().min(1).max(300),
                    ask: z.string().trim().min(1).max(2_000),
                    type: z.string().max(100).nullable().optional(),
                    todo: z.string().max(20_000).nullable().optional(),
                    status: z.string().max(100).nullable().optional(),
                    link: cell.optional(),
                }),
            )
            .max(1_000)
            .default([]),
    })
    .meta({
        id: 'SheetsImport',
    })
export type SheetsImport = z.output<typeof sheetsImportSchema>

export const sheetOutcomes = [
    /** A new record, interview or task. */
    'created',
    /** A funnel record imported before: its figures replaced by the sheet's. */
    'updated',
    /** An interview or task imported before: kept as it is (the person may have changed it since). */
    'kept',
    /** The sum row of the funnel: not stored. */
    'total',
    /** A row it cannot read: named in `problems`. */
    'refused',
] as const

export const sheetsImportResultSchema = z
    .object({
        funnel: keyed(sheetOutcomes, z.int()),
        interviews: keyed(sheetOutcomes, z.int()),
        tasks: keyed(sheetOutcomes, z.int()),
        /** Interviews of a company the pool has no applied application at: a new application with no vacancy. */
        applicationsCreated: z.int(),
        /** Tasks linked to an application (else of no application, with the company). */
        tasksLinked: z.int(),
        /** Applications whose status an imported interview moved on. */
        statusesMoved: z.int(),
        problems: z.array(
            z.object({
                sheet: z.enum([
                    'funnel',
                    'interviews',
                    'tasks',
                ]),
                row: z.int().nullable(),
                problem: z.string(),
            }),
        ),
    })
    .meta({
        id: 'SheetsImportResult',
    })
