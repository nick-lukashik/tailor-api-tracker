import { z } from 'zod'
import type { InterviewRow, TaskRow } from '../db/types.js'
import {
    type InterviewResult,
    type InterviewStage,
    interviewResults,
    interviewStages,
    type TaskKind,
    type TaskStatus,
    taskKinds,
    taskStatuses,
} from './kinds.js'

/** Interviews and tasks as an application's detail and the agenda show them. */

const day = z.iso.date()

export const interviewSchema = z
    .object({
        id: z.uuid(),
        applicationId: z.uuid(),
        /** The day in `timeZone`. */
        day,
        /** Null when only the day is known. */
        startsAt: z.iso.datetime().nullable(),
        endsAt: z.iso.datetime().nullable(),
        timeZone: z.string(),
        stage: z.enum(interviewStages),
        /** Null while it is ahead. */
        result: z.enum(interviewResults).nullable(),
        /** Where it went wrong, which questions. */
        issues: z.string(),
        /** Why they said no. */
        reason: z.string(),
        /** What was agreed next: links, who, the time as written. */
        next: z.string(),
        externalRef: z.string().nullable(),
        revision: z.int(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({
        id: 'Interview',
    })
export type Interview = z.output<typeof interviewSchema>

export const taskSchema = z
    .object({
        id: z.uuid(),
        /** Null for a task of no application yet (the company is in `company`). */
        applicationId: z.uuid().nullable(),
        company: z.string().nullable(),
        kind: z.enum(taskKinds),
        /** What they ask. */
        ask: z.string(),
        /** What to do about it. */
        todo: z.string(),
        status: z.enum(taskStatuses),
        /** The day of the mail. */
        receivedOn: day.nullable(),
        dueOn: day.nullable(),
        link: z.string().nullable(),
        externalRef: z.string().nullable(),
        revision: z.int(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({
        id: 'Task',
    })
export type Task = z.output<typeof taskSchema>

export const toInterview = (row: InterviewRow): Interview => ({
    id: row.id,
    applicationId: row.applicationId,
    day: row.day,
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    timeZone: row.timeZone,
    stage: row.stage as InterviewStage,
    result: row.result as InterviewResult | null,
    issues: row.issues,
    reason: row.reason,
    next: row.next,
    externalRef: row.externalRef,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

export const toTask = (row: TaskRow): Task => ({
    id: row.id,
    applicationId: row.applicationId,
    company: row.company,
    kind: row.kind as TaskKind,
    ask: row.ask,
    todo: row.todo,
    status: row.status as TaskStatus,
    receivedOn: row.receivedOn,
    dueOn: row.dueOn,
    link: row.link,
    externalRef: row.externalRef,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})
