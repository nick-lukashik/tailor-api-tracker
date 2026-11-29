import { type Fit, type Group, groups } from '../pool/statuses.js'

export type Candidate = {
    id: string
    group: Group | null
    priority: number | null
    fit: Fit | null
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
 * What to apply to today: the candidates with a group, in triage order, with
 * no daily limit (D-158). Without a group a candidate waits for triage and is
 * not in the list.
 */
export function applyToday(candidates: Candidate[]) {
    return {
        items: candidates.filter(candidate => candidate.group).sort(byTriage),
        untriaged: candidates.filter(candidate => !candidate.group).length,
    }
}
