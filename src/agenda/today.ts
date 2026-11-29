import { type Fit, type Group, groups } from '../pool/statuses.js'

export type Candidate = {
    id: string
    group: Group | null
    priority: number | null
    fit: Fit | null
}

export type Limits = {
    /** Per group, a day; a group not named has no limit. */
    perGroup: Partial<Record<Group, number>>
    /** For the whole day; null: none. */
    total: number | null
}

const fitRank: Record<Fit, number> = {
    strong: 0,
    partial: 1,
    weak: 2,
}

/** The owner's triage order: group A first, then priority, then fit, then the oldest. */
export function byTriage(a: Candidate, b: Candidate): number {
    const group = (c: Candidate) => (c.group ? groups.indexOf(c.group) : groups.length)
    const priority = (c: Candidate) => c.priority ?? Number.MAX_SAFE_INTEGER
    const fitOf = (c: Candidate) => (c.fit ? fitRank[c.fit] : 3)
    return group(a) - group(b) || priority(a) - priority(b) || fitOf(a) - fitOf(b) || a.id.localeCompare(b.id)
}

/**
 * What to apply to today: the candidates in triage order, each group up to
 * what its limit leaves after today's applications, the day up to its total.
 * Without a group a candidate waits for triage and is not in the list.
 */
export function applyToday(
    candidates: Candidate[],
    appliedToday: Partial<Record<Group, number>>,
    limits: Limits,
    /** Every application sent today, those of no group too; by default the sum of the groups. */
    appliedTotal?: number,
) {
    const done = appliedTotal ?? groups.reduce((sum, group) => sum + (appliedToday[group] ?? 0), 0)
    const left: Partial<Record<Group, number | null>> = {}
    for (const group of groups) {
        const limit = limits.perGroup[group]
        left[group] = limit === undefined ? null : Math.max(0, limit - (appliedToday[group] ?? 0))
    }
    let dayLeft = limits.total === null ? null : Math.max(0, limits.total - done)
    const taken: Candidate[] = []
    const room = {
        ...left,
    }
    let overLimit = 0
    for (const candidate of [
        ...candidates,
    ].sort(byTriage)) {
        if (!candidate.group) continue
        const groupRoom = room[candidate.group]
        if (groupRoom === 0 || dayLeft === 0) {
            overLimit += 1
            continue
        }
        taken.push(candidate)
        if (groupRoom !== null && groupRoom !== undefined) room[candidate.group] = groupRoom - 1
        if (dayLeft !== null) dayLeft -= 1
    }
    return {
        items: taken,
        left,
        dayLeft: limits.total === null ? null : Math.max(0, limits.total - done),
        overLimit,
        untriaged: candidates.filter(candidate => !candidate.group).length,
    }
}
