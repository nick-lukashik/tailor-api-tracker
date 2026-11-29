import { describe, expect, it } from 'vitest'
import { addDays, dayOf, instantOf, isTimeZone, startOfDay, weekday, weekStart } from './zoned.js'

describe('zoned days', () => {
    it('finds the day of an instant in a zone', () => {
        expect(dayOf(new Date('2026-11-24T21:30:00Z'), 'Asia/Tbilisi')).toBe('2026-11-25')
        expect(dayOf(new Date('2026-11-24T21:30:00Z'), 'UTC')).toBe('2026-11-24')
    })

    it('makes the instant of a local time, across a change of offset', () => {
        expect(instantOf('2026-11-16', '13:30', 'Asia/Tbilisi').toISOString()).toBe('2026-11-16T09:30:00.000Z')
        expect(instantOf('2026-03-29', '12:00', 'Europe/Berlin').toISOString()).toBe('2026-03-29T10:00:00.000Z')
        expect(instantOf('2026-03-28', '12:00', 'Europe/Berlin').toISOString()).toBe('2026-03-28T11:00:00.000Z')
        expect(startOfDay('2026-11-25', 'UTC').toISOString()).toBe('2026-11-25T00:00:00.000Z')
    })

    it('counts weeks from Monday', () => {
        expect(weekday('2026-11-23')).toBe(1)
        expect(weekday('2026-11-29')).toBe(7)
        expect(weekStart('2026-11-12')).toBe('2026-11-09')
        expect(weekStart('2026-11-16')).toBe('2026-11-16')
        expect(addDays('2026-12-28', 6)).toBe('2027-01-03')
    })

    it('knows a zone from a typo', () => {
        expect(isTimeZone('Asia/Tbilisi')).toBe(true)
        expect(isTimeZone('Asia/Tbilis')).toBe(false)
    })
})
