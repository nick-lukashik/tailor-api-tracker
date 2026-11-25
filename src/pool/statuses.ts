/** Where an application is. The order is the funnel's; `rejected`, `ghosted` and `skipped` end it. */
export const statuses = [
    'new',
    'to_apply',
    'applied',
    'hr',
    'tech',
    'final',
    'offer',
    'rejected',
    'ghosted',
    'skipped',
] as const
export type Status = (typeof statuses)[number]

/** Statuses that mean the person did apply: "applied to this company before" looks for these. */
export const appliedStatuses = [
    'applied',
    'hr',
    'tech',
    'final',
    'offer',
    'rejected',
    'ghosted',
] as const satisfies readonly Status[]

/**
 * The owner's triage groups (sheet «Режим и правила»): A fits with the base
 * CV as it is, B fits with other bullets or a missing skill, C is Python, D
 * does not fit or waits.
 */
export const groups = [
    'A',
    'B',
    'C',
    'D',
] as const
export type Group = (typeof groups)[number]

/** How well the person's cases close the must requirements, from the latest match (tailor-api-generator). */
export const fits = [
    'strong',
    'partial',
    'weak',
] as const
export type Fit = (typeof fits)[number]

/** The statuses of the owner's queue sheet; anything else is kept in the notes and becomes `new`. */
export const queueStatuses: Record<string, Status> = {
    'не начато': 'new',
    откликнуться: 'to_apply',
    отправлено: 'applied',
    'отклик отправлен': 'applied',
    hr: 'hr',
    тех: 'tech',
    'тех. интервью': 'tech',
    финал: 'final',
    оффер: 'offer',
    отказ: 'rejected',
    тишина: 'ghosted',
    пропущено: 'skipped',
}

/** The live part of the funnel, in order; the other statuses end an application. */
const funnelOrder: readonly Status[] = [
    'new',
    'to_apply',
    'applied',
    'hr',
    'tech',
    'final',
    'offer',
]
const ends: readonly Status[] = [
    'rejected',
    'ghosted',
]

/** Whether an interview may move an application from `from` to `to`: forward, or from a live status to an end. */
export function movesOn(from: Status, to: Status): boolean {
    const at = funnelOrder.indexOf(from)
    if (at === -1) return false
    if (ends.includes(to)) return true
    const next = funnelOrder.indexOf(to)
    return next > at
}
