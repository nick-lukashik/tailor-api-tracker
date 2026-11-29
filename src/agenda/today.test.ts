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

    it('orders by group, priority and fit, every group in, and leaves the untriaged out', () => {
        const result = applyToday(candidates)
        expect(result.items.map(item => item.id)).toEqual([
            '04',
            '03',
            '02',
            '01',
            '05',
            '06',
            '07',
        ])
        expect(result.untriaged).toBe(1)
    })
})
