import { describe, expect, it } from 'vitest'
import { firstDays, funnel } from './funnel.js'

const goals = {
    appliedToHr: 0.08,
    hrToTech: 0.5,
    techPassed: 0.5,
}

const base = {
    events: [],
    interviews: [],
    records: [],
    zone: 'Asia/Tbilisi',
    goals,
    today: '2026-11-25',
}

const none = {
    applied: null,
    hr: null,
    tech: null,
    passed: null,
    offers: null,
}

describe('the funnel', () => {
    it('counts each application once per figure, in the week it first got there', () => {
        const result = funnel({
            ...base,
            events: [
                {
                    applicationId: 'a',
                    to: 'applied',
                    at: new Date('2026-11-23T08:00:00Z'),
                },
                {
                    applicationId: 'a',
                    to: 'tech',
                    at: new Date('2026-11-24T08:00:00Z'),
                },
                {
                    applicationId: 'a',
                    to: 'tech',
                    at: new Date('2026-11-25T08:00:00Z'),
                },
                {
                    applicationId: 'b',
                    to: 'rejected',
                    at: new Date('2026-11-24T08:00:00Z'),
                },
            ],
        })
        expect(result.weeks).toHaveLength(1)
        expect(result.weeks[0]).toMatchObject({
            start: '2026-11-23',
            end: '2026-11-29',
            figures: {
                applied: 1,
                hr: 1,
                tech: 1,
                passed: 0,
                offers: 0,
            },
            conversions: {
                appliedToHr: 1,
                hrToTech: 1,
                techPassed: 0,
            },
            belowGoal: [
                'techPassed',
            ],
        })
    })

    it('withdraws what a corrected status gave, and counts a mark made again from its own day', () => {
        const at = (iso: string) => new Date(iso)
        const event = (applicationId: string, to: string, iso: string) => ({
            applicationId,
            to,
            at: at(iso),
        })
        const days = firstDays(
            [
                // Marked and undone: nothing.
                event('undone', 'new', '2026-11-23T08:00:00Z'),
                event('undone', 'applied', '2026-11-25T08:00:00Z'),
                event('undone', 'new', '2026-11-25T08:05:00Z'),
                // Marked, undone, marked again the next day: applied on that day.
                event('again', 'applied', '2026-11-25T08:00:00Z'),
                event('again', 'to_apply', '2026-11-25T08:05:00Z'),
                event('again', 'applied', '2026-11-26T09:00:00Z'),
                // Tech by mistake, back to HR: HR stays, tech goes.
                event('fixed', 'applied', '2026-11-20T08:00:00Z'),
                event('fixed', 'tech', '2026-11-24T08:00:00Z'),
                event('fixed', 'hr', '2026-11-24T08:10:00Z'),
                // A rejection keeps what was reached.
                event('ended', 'hr', '2026-11-21T08:00:00Z'),
                event('ended', 'rejected', '2026-11-26T08:00:00Z'),
            ],
            [
                {
                    applicationId: 'fixed',
                    day: '2026-11-27',
                    stage: 'tech',
                    result: null,
                },
            ],
            'UTC',
        )
        expect(days.get('undone')).toEqual({})
        expect(days.get('again')).toEqual({
            applied: '2026-11-26',
        })
        expect(days.get('fixed')).toEqual({
            applied: '2026-11-20',
            hr: '2026-11-24',
            tech: '2026-11-27',
        })
        expect(days.get('ended')).toEqual({
            applied: '2026-11-21',
            hr: '2026-11-21',
        })
    })

    it('counts an interview from its day, never as an application', () => {
        const result = funnel({
            ...base,
            interviews: [
                {
                    applicationId: 'u',
                    day: '2026-11-16',
                    stage: 'hr',
                    result: null,
                },
                {
                    applicationId: 'f',
                    day: '2026-11-19',
                    stage: 'tech',
                    result: 'waiting',
                },
                {
                    applicationId: 'p',
                    day: '2026-11-20',
                    stage: 'live_coding',
                    result: 'passed',
                },
            ],
            from: '2026-11-16',
            to: '2026-11-22',
        })
        expect(result.weeks[0]?.figures).toEqual({
            applied: 0,
            hr: 3,
            tech: 2,
            passed: 1,
            offers: 0,
        })
        expect(result.weeks[0]?.conversions.appliedToHr).toBeNull()
    })

    it('takes the figures recorded by hand where the cell was filled, and keeps longer periods apart', () => {
        const result = funnel({
            ...base,
            interviews: [
                {
                    applicationId: 'u',
                    day: '2026-11-13',
                    stage: 'hr',
                    result: null,
                },
            ],
            records: [
                {
                    ...none,
                    // A database row carries more than the figures: only they are recorded.
                    ...({
                        id: 'not a figure',
                    } as object),
                    label: '12–15.11',
                    fromDay: '2026-11-12',
                    toDay: '2026-11-15',
                    estimate: false,
                    applied: 10,
                },
                {
                    label: 'Сен–ноя (оценка)',
                    fromDay: '2026-09-01',
                    toDay: '2026-11-30',
                    estimate: true,
                    applied: 400,
                    hr: 30,
                    tech: 10,
                    passed: 4,
                    offers: 0,
                },
            ],
        })
        expect(result.weeks.map(week => week.start)).toEqual([
            '2026-11-09',
            '2026-11-16',
            '2026-11-23',
        ])
        expect(result.weeks[0]?.recorded).toEqual({
            ...none,
            applied: 10,
        })
        expect(result.weeks[0]).toMatchObject({
            recordLabels: [
                '12–15.11',
            ],
            counted: {
                hr: 1,
            },
            figures: {
                applied: 10,
                hr: 1,
            },
        })
        expect(result.total.figures).toEqual({
            applied: 10,
            hr: 1,
            tech: 0,
            passed: 0,
            offers: 0,
        })
        expect(result.periods).toEqual([
            expect.objectContaining({
                label: 'Сен–ноя (оценка)',
                estimate: true,
                conversions: {
                    appliedToHr: 0.075,
                    hrToTech: 1 / 3,
                    techPassed: 0.4,
                },
                belowGoal: [
                    'appliedToHr',
                    'hrToTech',
                    'techPassed',
                ],
            }),
        ])
    })

    it('shows the current week when there is nothing', () => {
        const result = funnel(base)
        expect(result.weeks).toHaveLength(1)
        expect(result.total.conversions).toEqual({
            appliedToHr: null,
            hrToTech: null,
            techPassed: null,
        })
    })
})
