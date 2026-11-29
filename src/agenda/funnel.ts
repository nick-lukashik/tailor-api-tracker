import type { Status } from '../pool/statuses.js'
import { type InterviewResult, type InterviewStage, techStages } from './kinds.js'
import { addDays, dayOf, weekStart } from './zoned.js'

/** The funnel's figures, in its order. */
export const metrics = [
    'applied',
    'hr',
    'tech',
    'passed',
    'offers',
] as const
export type Metric = (typeof metrics)[number]
export type Figures = Record<Metric, number>
export type MaybeFigures = Record<Metric, number | null>

export const conversionNames = [
    'appliedToHr',
    'hrToTech',
    'techPassed',
] as const
export type ConversionName = (typeof conversionNames)[number]
export type Goals = Record<ConversionName, number>
export type Conversions = Record<ConversionName, number | null>

/** How far a status got in the funnel: each figure up to it counts. */
const statusRank: Partial<Record<Status, number>> = {
    applied: 0,
    hr: 1,
    tech: 2,
    final: 3,
    offer: 4,
}

const interviewRank = (stage: InterviewStage, result: InterviewResult | null) => {
    if (stage === 'offer') return 4
    if (stage === 'final') return 3
    if (techStages.includes(stage)) return result === 'passed' ? 3 : 2
    return 1
}

export type FunnelEvent = {
    applicationId: string
    to: string | null
    at: Date
}

export type FunnelInterview = {
    applicationId: string
    day: string
    stage: InterviewStage
    result: InterviewResult | null
}

export type FunnelRecord = {
    label: string
    fromDay: string
    toDay: string
    estimate: boolean
} & MaybeFigures

const zero = (): Figures => ({
    applied: 0,
    hr: 0,
    tech: 0,
    passed: 0,
    offers: 0,
})

export const conversionsOf = (f: Figures): Conversions => ({
    appliedToHr: f.applied > 0 ? f.hr / f.applied : null,
    hrToTech: f.hr > 0 ? f.tech / f.hr : null,
    techPassed: f.tech > 0 ? f.passed / f.tech : null,
})

const below = (c: Conversions, goals: Goals): ConversionName[] =>
    conversionNames.filter(name => {
        const value = c[name]
        return value !== null && value < goals[name]
    })

/** Statuses before the funnel: going back to one withdraws even "applied". */
const beforeFunnel: readonly string[] = [
    'new',
    'to_apply',
]

/**
 * The first day each application reached each figure.
 *
 * Status changes the person made are replayed in their order (`events`, by
 * application and sequence). A change to a status of the funnel counts every
 * figure up to it, from its day; "applied" counts only so. A change back to an
 * earlier live status (`applied` → `new`, `tech` → `hr`) is a correction: the
 * figures above it that status changes gave are withdrawn, so marking and
 * undoing counts nothing, and marking again counts from the new day. An end
 * (`rejected`, `ghosted`, `skipped`) keeps what was reached.
 *
 * An interview counts from its own day every figure from HR up to its stage (a
 * passed skills stage is "tech passed"); a status correction never withdraws it.
 */
export function firstDays(events: FunnelEvent[], interviews: FunnelInterview[], zone: string) {
    const byStatus = new Map<string, Partial<Record<Metric, string>>>()
    for (const event of events) {
        const marks = byStatus.get(event.applicationId) ?? {}
        const rank = beforeFunnel.includes(event.to ?? '') ? -1 : statusRank[event.to as Status]
        if (rank === undefined) continue
        for (let index = rank + 1; index < metrics.length; index += 1) {
            const metric = metrics[index]
            if (metric) delete marks[metric]
        }
        const on = dayOf(event.at, zone)
        for (let index = 0; index <= rank; index += 1) {
            const metric = metrics[index]
            if (metric && !marks[metric]) marks[metric] = on
        }
        byStatus.set(event.applicationId, marks)
    }
    const first = new Map<string, Partial<Record<Metric, string>>>()
    for (const [applicationId, marks] of byStatus)
        first.set(applicationId, {
            ...marks,
        })
    for (const interview of interviews) {
        const seen = first.get(interview.applicationId) ?? {}
        for (let index = 1; index <= interviewRank(interview.stage, interview.result); index += 1) {
            const metric = metrics[index]
            if (!metric) continue
            const known = seen[metric]
            if (!known || interview.day < known) seen[metric] = interview.day
        }
        first.set(interview.applicationId, seen)
    }
    return first
}

const add = (a: MaybeFigures, b: MaybeFigures): MaybeFigures => {
    const out = {} as MaybeFigures
    for (const metric of metrics) {
        const x = a[metric]
        const y = b[metric]
        out[metric] = x === null && y === null ? null : (x ?? 0) + (y ?? 0)
    }
    return out
}

const figuresOf = (record: MaybeFigures): MaybeFigures => {
    const out = {} as MaybeFigures
    for (const metric of metrics) out[metric] = record[metric]
    return out
}

const merge = (recorded: MaybeFigures | null, counted: Figures): Figures => {
    const out = zero()
    for (const metric of metrics) out[metric] = recorded?.[metric] ?? counted[metric]
    return out
}

export type FunnelInput = {
    events: FunnelEvent[]
    interviews: FunnelInterview[]
    records: FunnelRecord[]
    zone: string
    goals: Goals
    today: string
    from?: string
    to?: string
}

/**
 * The weekly funnel (Monday to Sunday in the person's zone). A week's figure
 * is the one the person recorded by hand for it (sheet «Воронка»), where the
 * cell was filled, else what Tailor counted. Records longer than a week are
 * periods of their own and are not in the weeks or the total.
 */
export function funnel(input: FunnelInput) {
    const counted = new Map<string, Figures>()
    for (const days of firstDays(input.events, input.interviews, input.zone).values())
        for (const metric of metrics) {
            const on = days[metric]
            if (!on) continue
            const week = weekStart(on)
            const figures = counted.get(week) ?? zero()
            figures[metric] += 1
            counted.set(week, figures)
        }
    const weekly = new Map<
        string,
        {
            labels: string[]
            figures: MaybeFigures
        }
    >()
    const periods: FunnelRecord[] = []
    for (const record of input.records) {
        const week = weekStart(record.fromDay)
        if (week !== weekStart(record.toDay)) {
            periods.push(record)
            continue
        }
        const known = weekly.get(week)
        weekly.set(week, {
            labels: [
                ...(known?.labels ?? []),
                record.label,
            ],
            figures: known ? add(known.figures, record) : figuresOf(record),
        })
    }
    const starts = [
        ...counted.keys(),
        ...weekly.keys(),
    ].sort()
    const from = weekStart(input.from ?? starts[0] ?? input.today)
    const to = weekStart(input.to ?? input.today)
    const weeks = []
    const total = zero()
    for (let week = from; week <= to; week = addDays(week, 7)) {
        const record = weekly.get(week)
        const countedHere = counted.get(week) ?? zero()
        const figures = merge(record?.figures ?? null, countedHere)
        for (const metric of metrics) total[metric] += figures[metric]
        const conversions = conversionsOf(figures)
        weeks.push({
            start: week,
            end: addDays(week, 6),
            counted: countedHere,
            recorded: record?.figures ?? null,
            recordLabels: record?.labels ?? [],
            figures,
            conversions,
            belowGoal: below(conversions, input.goals),
        })
    }
    const totalConversions = conversionsOf(total)
    return {
        goals: input.goals,
        weeks,
        total: {
            from,
            to: addDays(to, 6),
            figures: total,
            conversions: totalConversions,
            belowGoal: below(totalConversions, input.goals),
        },
        periods: periods
            .sort((a, b) => a.fromDay.localeCompare(b.fromDay))
            .map(period => {
                const figures = merge(period, zero())
                const conversions = conversionsOf(figures)
                return {
                    label: period.label,
                    from: period.fromDay,
                    to: period.toDay,
                    estimate: period.estimate,
                    figures,
                    conversions,
                    belowGoal: below(conversions, input.goals),
                }
            }),
    }
}
