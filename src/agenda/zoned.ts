/** Days and times in a person's time zone, with Intl only: `YYYY-MM-DD` days, `HH:MM` times. */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** Whether `zone` is an IANA time zone this runtime knows. */
export function isTimeZone(zone: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', {
            timeZone: zone,
        })
        return true
    } catch {
        return false
    }
}

const parts = (instant: Date, zone: string) => {
    const format = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    })
    const out: Record<string, number> = {}
    for (const part of format.formatToParts(instant))
        if (part.type !== 'literal') out[part.type] = Number.parseInt(part.value, 10)
    return out as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>
}

/** The day an instant is in `zone`. */
export function dayOf(instant: Date, zone: string): string {
    const p = parts(instant, zone)
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

/** How far `zone` is ahead of UTC at `instant`, in milliseconds. */
function offsetAt(instant: Date, zone: string): number {
    const p = parts(instant, zone)
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
    return asUtc - Math.floor(instant.getTime() / 1000) * 1000
}

/** The instant of `day` at `time` (`HH:MM`) in `zone`. */
export function instantOf(day: string, time: string, zone: string): Date {
    const d = DAY.exec(day)
    const t = /^(\d{1,2}):(\d{2})$/.exec(time)
    if (!d || !t) throw new Error(`not a day and time: ${day} ${time}`)
    const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]))
    // Two passes: the offset of the guess, then of the result (a change of offset between them).
    let guess = wall - offsetAt(new Date(wall), zone)
    guess = wall - offsetAt(new Date(guess), zone)
    return new Date(guess)
}

/** The first instant of `day` in `zone`. */
export const startOfDay = (day: string, zone: string) => instantOf(day, '00:00', zone)

/** `day` moved by `days` (negative: back). */
export function addDays(day: string, days: number): string {
    const d = DAY.exec(day)
    if (!d) throw new Error(`not a day: ${day}`)
    return new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]) + days)).toISOString().slice(0, 10)
}

/** 1 Monday … 7 Sunday. */
export function weekday(day: string): number {
    const d = DAY.exec(day)
    if (!d) throw new Error(`not a day: ${day}`)
    const sunday0 = new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]))).getUTCDay()
    return sunday0 === 0 ? 7 : sunday0
}

/** The Monday of the week `day` is in. */
export const weekStart = (day: string) => addDays(day, 1 - weekday(day))

export const isWeekend = (day: string) => weekday(day) >= 6

/** The wall time (`HH:MM`) of an instant in `zone`. */
export function timeOf(instant: Date, zone: string): string {
    const p = parts(instant, zone)
    return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`
}

const validTime = (time: string | null | undefined): time is string => {
    const match = time ? /^(\d{1,2}):(\d{2})$/.exec(time) : null
    return Boolean(match && Number(match[1]) < 24 && Number(match[2]) < 60)
}

/** When an interview on `on` starts and ends in `zone`; an end before the start is on the next day. */
export function interviewTimes(
    on: string,
    zone: string,
    given: {
        time?: string | null
        endTime?: string | null
    },
): {
    startsAt: Date | null
    endsAt: Date | null
} {
    if (!validTime(given.time))
        return {
            startsAt: null,
            endsAt: null,
        }
    const startsAt = instantOf(on, given.time, zone)
    if (!validTime(given.endTime))
        return {
            startsAt,
            endsAt: null,
        }
    let endsAt = instantOf(on, given.endTime, zone)
    if (endsAt <= startsAt) endsAt = instantOf(addDays(on, 1), given.endTime, zone)
    return {
        startsAt,
        endsAt,
    }
}
