import { companyKey } from '../pool/company-key.js'
import {
    type InterviewResult,
    type InterviewStage,
    sheetResults,
    sheetStages,
    sheetTaskKinds,
    sheetTaskStatuses,
    type TaskKind,
    type TaskStatus,
} from './kinds.js'
import { addDays, instantOf } from './zoned.js'

/** Rows of the owner's sheets in this service's terms: pure functions, no database. */

const MONTHS: Record<string, number> = {
    янв: 1,
    фев: 2,
    мар: 3,
    апр: 4,
    май: 5,
    мая: 5,
    июн: 6,
    июл: 7,
    авг: 8,
    сен: 9,
    окт: 10,
    ноя: 11,
    дек: 12,
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
}

const day = (year: number, month: number, date: number) =>
    `${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`

const lastDate = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

export type Period = {
    fromDay: string
    toDay: string
    estimate: boolean
}

/**
 * A row label of «Воронка»: `12–15.11`, `30.11–06.12`, `28.12–03.01` (into
 * the next year), `Сен–ноя (оценка)` (whole months). `total` for the sum row
 * («Итого …»), null for a label it cannot read. `year` is the year of the
 * first day.
 */
export function parsePeriod(label: string, year: number): Period | 'total' | null {
    const text = label.trim().toLowerCase()
    if (/^(итого|всего|total)(\s|$)/.test(text)) return 'total'
    const estimate = /оценк|estimate|≈/.test(text)
    const days = /^(\d{1,2})(?:\.(\d{1,2}))?\s*[–—-]\s*(\d{1,2})\.(\d{1,2})\b/.exec(text)
    if (days) {
        const toMonth = Number(days[4])
        const fromMonth = days[2] ? Number(days[2]) : toMonth
        const fromDate = Number(days[1])
        const toDate = Number(days[3])
        if (fromMonth < 1 || fromMonth > 12 || toMonth < 1 || toMonth > 12) return null
        const toYear = toMonth < fromMonth ? year + 1 : year
        if (fromDate < 1 || fromDate > lastDate(year, fromMonth) || toDate < 1 || toDate > lastDate(toYear, toMonth))
            return null
        return {
            fromDay: day(year, fromMonth, fromDate),
            toDay: day(toYear, toMonth, toDate),
            estimate,
        }
    }
    const months = /^([a-zа-яё]{3})[a-zа-яё]*\.?\s*[–—-]\s*([a-zа-яё]{3})/.exec(text)
    const from = months ? MONTHS[months[1] ?? ''] : undefined
    const to = months ? MONTHS[months[2] ?? ''] : undefined
    if (from && to) {
        const toYear = to < from ? year + 1 : year
        return {
            fromDay: day(year, from, 1),
            toDay: day(toYear, to, lastDate(toYear, to)),
            estimate,
        }
    }
    return null
}

/** The company of a sheet's «Компания» cell: the part before ` — `, `, через`, ` (`. */
export function companyOf(text: string): string {
    const head = text.split(/\s+[—–-]\s+|,\s*через\s|\s+\(/)[0] ?? text
    return head.trim()
}

const TIME_RANGE = /\b(\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})\b/
const ONE_TIME = /\b(\d{1,2}:\d{2})\b/

/**
 * When an interview starts and ends: the row's own times, else the first
 * `13:30–14:15` (or `13:30`) its text names, in `zone`. An end before the
 * start is on the next day.
 */
export function interviewTimes(
    on: string,
    zone: string,
    given: {
        time?: string | null
        endTime?: string | null
        text?: string | null
    },
): {
    startsAt: Date | null
    endsAt: Date | null
} {
    let start = given.time ?? null
    let end = given.endTime ?? null
    if (!start && given.text) {
        const range = TIME_RANGE.exec(given.text)
        if (range) {
            start = range[1] ?? null
            end = range[2] ?? null
        } else start = ONE_TIME.exec(given.text)?.[1] ?? null
    }
    const valid = (time: string | null) => {
        const match = time ? /^(\d{1,2}):(\d{2})$/.exec(time) : null
        return Boolean(match && Number(match[1]) < 24 && Number(match[2]) < 60)
    }
    if (!start || !valid(start))
        return {
            startsAt: null,
            endsAt: null,
        }
    const startsAt = instantOf(on, start, zone)
    if (!end || !valid(end))
        return {
            startsAt,
            endsAt: null,
        }
    let endsAt = instantOf(on, end, zone)
    if (endsAt <= startsAt) endsAt = instantOf(addDays(on, 1), end, zone)
    return {
        startsAt,
        endsAt,
    }
}

const lower = (value: string | null | undefined) => (value ?? '').trim().toLowerCase()

export const stageOf = (value: string | null | undefined): InterviewStage | null => sheetStages[lower(value)] ?? null

export const resultOf = (value: string | null | undefined): InterviewResult | null => sheetResults[lower(value)] ?? null

export const taskKindOf = (value: string | null | undefined, ask: string): TaskKind => {
    const named = sheetTaskKinds[lower(value)]
    if (named) return named
    const text = lower(ask)
    if (/видео/.test(text)) return 'video_interview'
    if (/ai-интервью|ai interview/.test(text)) return 'ai_interview'
    if (/анкет|форм/.test(text)) return 'form'
    if (/домашн/.test(text)) return 'homework'
    if (/тест|квиз|quiz/.test(text)) return 'test'
    return 'other'
}

export const taskStatusOf = (value: string | null | undefined): TaskStatus | null =>
    sheetTaskStatuses[lower(value)] ?? null

/** Import keys: the same row imported again changes what the first import made. */
export const interviewRef = (on: string, company: string, stage: InterviewStage) =>
    `interview:${on}:${companyKey(company) ?? '-'}:${stage}`.slice(0, 300)

export const taskRef = (on: string | null, company: string, ask: string) =>
    `mail:${on ?? '-'}:${companyKey(company) ?? '-'}:${companyKey(ask) ?? '-'}`.slice(0, 300)
