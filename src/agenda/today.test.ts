import { describe, expect, it } from 'vitest'
import { applyToday } from './today.js'

describe('what to apply to today', () => {
    const candidates = [
        {
            id: '01',
            group: 'C' as const,
            priority: 1,
            fit: 'strong' as const,
        },
        {
            id: '02',
            group: 'B' as const,
            priority: 1,
            fit: 'weak' as const,
        },
        {
            id: '03',
            group: 'B' as const,
            priority: 1,
            fit: 'strong' as const,
        },
        {
            id: '04',
            group: 'A' as const,
            priority: 2,
            fit: null,
        },
        {
            id: '05',
            group: 'C' as const,
            priority: 2,
            fit: 'strong' as const,
        },
        {
            id: '06',
            group: 'C' as const,
            priority: 3,
            fit: 'strong' as const,
        },
        {
            id: '07',
            group: 'D' as const,
            priority: 1,
            fit: 'strong' as const,
        },
        {
            id: '08',
            group: null,
            priority: 1,
            fit: 'strong' as const,
        },
    ]

    it('orders by group, priority and fit, and keeps each group to its limit', () => {
        const result = applyToday(
            candidates,
            {
                C: 1,
            },
            {
                perGroup: {
                    C: 2,
                    D: 0,
                },
                total: null,
            },
        )
        expect(result.items.map(item => item.id)).toEqual([
            '04',
            '03',
            '02',
            '01',
        ])
        expect(result.left).toEqual({
            A: null,
            B: null,
            C: 1,
            D: 0,
        })
        expect(result.overLimit).toBe(3)
        expect(result.untriaged).toBe(1)
    })

    it('stops at the day total, counting what was sent today', () => {
        const result = applyToday(
            candidates,
            {
                A: 8,
            },
            {
                perGroup: {},
                total: 10,
            },
        )
        expect(result.items.map(item => item.id)).toEqual([
            '04',
            '03',
        ])
        expect(result.dayLeft).toBe(2)
    })

    it('counts toward the day total what was sent today with no group', () => {
        const result = applyToday(
            candidates,
            {
                A: 8,
            },
            {
                perGroup: {},
                total: 10,
            },
            9,
        )
        expect(result.items.map(item => item.id)).toEqual([
            '04',
        ])
        expect(result.dayLeft).toBe(1)
    })
})
