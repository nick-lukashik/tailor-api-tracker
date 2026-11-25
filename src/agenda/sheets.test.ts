import { describe, expect, it } from 'vitest'
import { companyOf, interviewTimes, parsePeriod, resultOf, stageOf, taskKindOf, taskStatusOf } from './sheets.js'

describe('the sheets', () => {
    it.for([
        [
            '12–15.11',
            '2026-11-12',
            '2026-11-15',
            false,
        ],
        [
            '30.11–06.12',
            '2026-11-30',
            '2026-12-06',
            false,
        ],
        [
            '28.12–03.01',
            '2026-12-28',
            '2027-01-03',
            false,
        ],
        [
            'Сен–ноя (оценка)',
            '2026-09-01',
            '2026-11-30',
            true,
        ],
    ] as const)('reads the period %s', ([label, fromDay, toDay, estimate]) => {
        expect(parsePeriod(label, 2026)).toEqual({
            fromDay,
            toDay,
            estimate,
        })
    })

    it('knows the total row and refuses what it cannot read', () => {
        expect(parsePeriod('Итого с 12.11', 2026)).toBe('total')
        expect(parsePeriod('Неделя', 2026)).toBeNull()
        expect(parsePeriod('31–32.11', 2026)).toBeNull()
    })

    it('takes the company from the cell', () => {
        expect(companyOf('Rounds — Full Stack Developer')).toBe('Rounds')
        expect(companyOf('GoFasti — Senior Full-Stack, через HeyMilo')).toBe('GoFasti')
        expect(companyOf('micro1 и Gramian (Backend & AI Code Evaluation)')).toBe('micro1 и Gramian')
        expect(companyOf('Cal.com')).toBe('Cal.com')
    })

    it('finds the time of an interview in its text, in the zone', () => {
        const times = interviewTimes('2026-11-16', 'Asia/Tbilisi', {
            text: '13:30–14:15 по Тбилиси (подтверждено), Google Meet',
        })
        expect(times.startsAt?.toISOString()).toBe('2026-11-16T09:30:00.000Z')
        expect(times.endsAt?.toISOString()).toBe('2026-11-16T10:15:00.000Z')
        expect(
            interviewTimes('2026-11-16', 'UTC', {
                time: '23:30',
                endTime: '00:15',
            }).endsAt?.toISOString(),
        ).toBe('2026-11-17T00:15:00.000Z')
        expect(
            interviewTimes('2026-11-16', 'UTC', {
                text: 'Подготовка 15.11',
            }),
        ).toEqual({
            startsAt: null,
            endsAt: null,
        })
    })

    it('maps the sheets words', () => {
        expect(stageOf('HR-скрин')).toBe('hr')
        expect(stageOf('Лайвкодинг')).toBe('live_coding')
        expect(stageOf('Звонок')).toBeNull()
        expect(resultOf('Жду ответа')).toBe('waiting')
        expect(resultOf(null)).toBeNull()
        expect(taskKindOf('AI-интервью', '')).toBe('ai_interview')
        expect(taskKindOf(null, 'Анкета на Breezy')).toBe('form')
        expect(taskKindOf('', 'Домашнее задание')).toBe('homework')
        expect(taskStatusOf('Не начато')).toBe('todo')
    })
})
