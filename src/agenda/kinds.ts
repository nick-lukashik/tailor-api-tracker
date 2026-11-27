import type { Status } from '../pool/statuses.js'

/** The stages of an interview. */
export const interviewStages = [
    'hr',
    'tech',
    'live_coding',
    'test_task',
    'final',
    'offer',
] as const
export type InterviewStage = (typeof interviewStages)[number]

/** How an interview ended; null while it is ahead. `cancelled`: it did not take place. */
export const interviewResults = [
    'waiting',
    'passed',
    'rejected',
    'ghosted',
    'cancelled',
] as const
export type InterviewResult = (typeof interviewResults)[number]

/** The status an application has once it has an interview of this stage. */
export const statusOfStage: Record<InterviewStage, Status> = {
    hr: 'hr',
    tech: 'tech',
    live_coding: 'tech',
    test_task: 'tech',
    final: 'final',
    offer: 'offer',
}

/** Stages that test the person's skills: passing one is "tech passed" in the funnel. */
export const techStages: readonly InterviewStage[] = [
    'tech',
    'live_coding',
    'test_task',
]

/** What an employer asked for by mail. */
export const taskKinds = [
    'live_process',
    'test',
    'ai_interview',
    'video_interview',
    'form',
    'homework',
    'caution',
    'other',
] as const
export type TaskKind = (typeof taskKinds)[number]

export const taskStatuses = [
    'todo',
    'done',
    'skipped',
] as const
export type TaskStatus = (typeof taskStatuses)[number]
