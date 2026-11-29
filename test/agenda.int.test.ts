import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addDays, dayOf } from '../src/agenda/zoned.js'
import { catalogVacancy } from './fixtures/vacancy.js'
import { OWNER, startApp, type TestApp } from './harness.js'

const OTHER = '019a5f00-0000-7000-8000-00000000b003'

describe('the agenda', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })
    beforeEach(async () => {
        await t.db.execute(
            sql`truncate applications, application_events, vacancy_snapshots, interviews, tasks, funnel_records, settings cascade`,
        )
    })

    const as = (userId = OWNER) => t.as(userId)
    const add = async (
        overrides: Parameters<typeof catalogVacancy>[0] = {},
        body: Record<string, unknown> = {},
        userId = OWNER,
    ) => {
        const vacancy = catalogVacancy(overrides)
        t.catalog.put(vacancy)
        const res = await (await as(userId)).post('/api/v1/applications').send({
            vacancyId: vacancy.id,
            ...body,
        })
        expect(res.status).toBe(201)
        return res.body as {
            id: string
            revision: number
        }
    }
    const today = () => dayOf(new Date(), 'UTC')

    it('keeps interviews of an application and moves it on to their stage', async () => {
        const application = await add(
            {},
            {
                status: 'applied',
            },
        )
        const person = await as()
        const interview = await person.post(`/api/v1/applications/${application.id}/interviews`).send({
            day: '2026-11-16',
            time: '13:30',
            endTime: '14:15',
            timeZone: 'Asia/Tbilisi',
            stage: 'hr',
            next: 'Google Meet, the recruiter',
        })
        expect(interview.status).toBe(201)
        expect(interview.body).toMatchObject({
            applicationId: application.id,
            day: '2026-11-16',
            startsAt: '2026-11-16T09:30:00.000Z',
            endsAt: '2026-11-16T10:15:00.000Z',
            stage: 'hr',
            result: null,
            revision: 1,
        })
        const changed = await t.events.next(
            event => event.type === 'tracker.application.status-changed.v1' && event.aggregateId === application.id,
        )
        expect(changed.payload).toMatchObject({
            from: 'applied',
            to: 'hr',
        })

        const detail = await person.get(`/api/v1/applications/${application.id}`)
        expect(detail.body.application.status).toBe('hr')
        expect(detail.body.interviews).toHaveLength(1)
        expect(detail.body.history.at(-1)).toMatchObject({
            kind: 'status',
            from: 'applied',
            to: 'hr',
            cause: 'interview',
        })

        const moved = await person.patch(`/api/v1/interviews/${interview.body.id}`).send({
            baseRevision: 1,
            day: '2026-11-17',
            result: 'rejected',
            reason: 'They chose someone with more Go',
        })
        expect(moved.status).toBe(200)
        expect(moved.body).toMatchObject({
            day: '2026-11-17',
            startsAt: '2026-11-17T09:30:00.000Z',
            result: 'rejected',
            revision: 2,
        })
        expect((await person.get(`/api/v1/applications/${application.id}`)).body.application.status).toBe('rejected')
        const stale = await person.patch(`/api/v1/interviews/${interview.body.id}`).send({
            baseRevision: 1,
            issues: 'system design',
        })
        expect(stale.status).toBe(409)
        expect(stale.body.currentRevision).toBe(2)

        const listed = await person.get('/api/v1/interviews?from=2026-11-17&to=2026-11-17')
        expect(listed.body.items).toHaveLength(1)
        expect(listed.body.items[0].application.id).toBe(application.id)
        expect(
            (
                await (await as(OTHER)).patch(`/api/v1/interviews/${interview.body.id}`).send({
                    issues: 'x',
                })
            ).status,
        ).toBe(404)
        expect(
            (
                await person.post(`/api/v1/applications/${application.id}/interviews`).send({
                    day: '2026-11-18',
                    stage: 'tech',
                    timeZone: 'Mars/Olympus',
                })
            ).status,
        ).toBe(400)
    })

    it('keeps tasks from mail with an application or on their own', async () => {
        const application = await add()
        const person = await as()
        const linked = await person.post('/api/v1/tasks').send({
            applicationId: application.id,
            kind: 'test',
            ask: 'An online test before the team call',
            receivedOn: '2026-10-30',
            link: 'https://tests.example.com/abc',
        })
        expect(linked.status).toBe(201)
        expect(linked.body).toMatchObject({
            applicationId: application.id,
            status: 'todo',
            kind: 'test',
        })
        const alone = await person.post('/api/v1/tasks').send({
            company: 'Example Studio — Frontend Engineer',
            kind: 'video_interview',
            ask: 'A video screening',
        })
        expect(alone.status).toBe(201)
        expect(
            (
                await person.post('/api/v1/tasks').send({
                    ask: 'Nobody’s',
                })
            ).status,
        ).toBe(400)

        const done = await person.patch(`/api/v1/tasks/${linked.body.id}`).send({
            status: 'done',
        })
        expect(done.body.status).toBe('done')
        expect(
            (
                await person.patch(`/api/v1/tasks/${alone.body.id}`).send({
                    company: null,
                })
            ).status,
        ).toBe(400)

        const open = await person.get('/api/v1/tasks?status=todo')
        expect(open.body.items.map((item: { id: string }) => item.id)).toEqual([
            alone.body.id,
        ])
        expect((await person.get(`/api/v1/applications/${application.id}`)).body.tasks).toHaveLength(1)
        expect((await (await as(OTHER)).get('/api/v1/tasks')).body.items).toEqual([])
    })

    it('has default settings and changes them', async () => {
        const person = await as()
        expect((await person.get('/api/v1/settings')).body).toEqual({
            timeZone: 'UTC',
            followUpDays: 10,
            goals: {
                appliedToHr: 0.08,
                hrToTech: 0.5,
                techPassed: 0.5,
            },
            dailyLimits: {
                C: 2,
                D: 0,
            },
            weekdayTotal: null,
            weekendTotal: 10,
            revision: 0,
        })
        const changed = await person.patch('/api/v1/settings').send({
            followUpDays: 7,
            goals: {
                hrToTech: 0.6,
            },
            weekdayTotal: 15,
        })
        expect(changed.body).toMatchObject({
            followUpDays: 7,
            goals: {
                appliedToHr: 0.08,
                hrToTech: 0.6,
            },
            weekdayTotal: 15,
            revision: 1,
        })
        expect(
            (
                await person.patch('/api/v1/settings').send({
                    timeZone: 'Nowhere/City',
                })
            ).status,
        ).toBe(400)
    })

    it('lists what to apply to today in triage order, each group within its limit', async () => {
        const a = await add(
            {},
            {
                group: 'A',
                priority: 3,
            },
        )
        const b = await add(
            {},
            {
                group: 'B',
                priority: 1,
            },
        )
        const c1 = await add(
            {},
            {
                group: 'C',
                priority: 1,
            },
        )
        await add(
            {},
            {
                group: 'C',
                priority: 2,
            },
        )
        const sent = await add(
            {},
            {
                group: 'C',
                priority: 3,
            },
        )
        await add(
            {},
            {
                group: 'D',
                priority: 1,
            },
        )
        await add({}, {})
        await add(
            {
                state: 'closed',
            },
            {
                group: 'A',
            },
        )
        const person = await as()
        await person.patch(`/api/v1/applications/${sent.id}`).send({
            status: 'applied',
        })

        const day = await person.get('/api/v1/today')
        expect(day.status).toBe(200)
        expect(day.body.apply.items.map((item: { id: string }) => item.id)).toEqual([
            a.id,
            b.id,
            c1.id,
        ])
        expect(day.body.apply).toMatchObject({
            appliedToday: {
                A: 0,
                B: 0,
                C: 1,
                D: 0,
            },
            appliedTodayTotal: 1,
            left: {
                A: null,
                B: null,
                C: 1,
                D: 0,
            },
            overLimit: 2,
            untriaged: 1,
            more: 0,
        })
        expect((await person.get('/api/v1/today?limit=1')).body.apply.more).toBe(2)
    })

    it('lists "no answer?" after the silent days and never changes the status', async () => {
        const silent = await add(
            {},
            {
                status: 'applied',
            },
        )
        const busy = await add(
            {},
            {
                status: 'applied',
            },
        )
        await add(
            {},
            {
                status: 'applied',
            },
        )
        await t.db.execute(
            sql`update applications set activity_at = now() - interval '11 days' where id in (${silent.id}, ${busy.id})`,
        )
        const person = await as()
        await person.post(`/api/v1/applications/${busy.id}/interviews`).send({
            day: addDays(today(), 2),
            stage: 'hr',
        })
        await t.db.execute(sql`update applications set activity_at = now() - interval '11 days' where id = ${busy.id}`)

        const day = await person.get('/api/v1/today')
        expect(day.body.followUps.map((item: { id: string }) => item.id)).toEqual([
            silent.id,
        ])
        expect(day.body.followUps[0]).toMatchObject({
            status: 'applied',
            silentDays: 11,
        })
        expect(day.body.interviews.tomorrow).toEqual([])

        const followed = await person.post(`/api/v1/applications/${silent.id}/follow-up`).send({
            note: 'Asked the recruiter on LinkedIn',
        })
        expect(followed.status).toBe(200)
        expect(followed.body.status).toBe('applied')
        expect((await person.get('/api/v1/today')).body.followUps).toEqual([])
        const history = (await person.get(`/api/v1/applications/${silent.id}`)).body.history
        expect(history.at(-1)).toMatchObject({
            kind: 'follow_up',
            to: 'Asked the recruiter on LinkedIn',
        })
    })

    it('shows interviews today and tomorrow', async () => {
        const application = await add(
            {},
            {
                status: 'applied',
            },
        )
        const person = await as()
        for (const [day, stage] of [
            [
                today(),
                'hr',
            ],
            [
                addDays(today(), 1),
                'tech',
            ],
            [
                addDays(today(), 2),
                'final',
            ],
        ])
            await person.post(`/api/v1/applications/${application.id}/interviews`).send({
                day,
                stage,
            })
        const day = await person.get('/api/v1/today')
        expect(day.body.interviews.today.map((item: { stage: string }) => item.stage)).toEqual([
            'hr',
        ])
        expect(day.body.interviews.tomorrow.map((item: { stage: string }) => item.stage)).toEqual([
            'tech',
        ])
    })

    it('counts the funnel from status changes and interviews, by week', async () => {
        const application = await add()
        const person = await as()
        await person.patch(`/api/v1/applications/${application.id}`).send({
            status: 'applied',
        })
        await person.post(`/api/v1/applications/${application.id}/interviews`).send({
            day: today(),
            stage: 'hr',
        })
        const funnel = await person.get('/api/v1/funnel')
        expect(funnel.status).toBe(200)
        expect(funnel.body.weeks.at(-1)).toMatchObject({
            counted: {
                applied: 1,
                hr: 1,
                tech: 0,
            },
            recorded: null,
            conversions: {
                appliedToHr: 1,
                hrToTech: 0,
            },
            belowGoal: [
                'hrToTech',
            ],
        })
        expect((await person.get('/api/v1/funnel?from=2026-11-30&to=2026-11-01')).status).toBe(400)
    })

    it('counts nothing for a mark undone, and a mark made again once', async () => {
        const application = await add(
            {},
            {
                group: 'A',
            },
        )
        const person = await as()
        const counts = async () => {
            const [funnel, day] = await Promise.all([
                person.get('/api/v1/funnel'),
                person.get('/api/v1/today'),
            ])
            return {
                week: funnel.body.weeks.at(-1).counted.applied,
                today: day.body.apply.appliedTodayTotal,
                todayA: day.body.apply.appliedToday.A,
            }
        }
        const marked = await person.patch(`/api/v1/applications/${application.id}`).send({
            baseRevision: application.revision,
            status: 'applied',
        })
        expect(await counts()).toEqual({
            week: 1,
            today: 1,
            todayA: 1,
        })
        const undone = await person.patch(`/api/v1/applications/${application.id}`).send({
            baseRevision: marked.body.revision,
            status: 'new',
        })
        expect(undone.status).toBe(200)
        expect(await counts()).toEqual({
            week: 0,
            today: 0,
            todayA: 0,
        })
        await person.patch(`/api/v1/applications/${application.id}`).send({
            baseRevision: undone.body.revision,
            status: 'applied',
        })
        expect(await counts()).toEqual({
            week: 1,
            today: 1,
            todayA: 1,
        })
    })

    it('imports the sheets: the funnel, interviews and tasks, once', async () => {
        const known = await add({
            company: 'Bitwise Example',
        })
        await add({
            company: 'Quizly',
        })
        const file = {
            source: 'sheets 2026-11-25',
            timeZone: 'Asia/Tbilisi',
            year: 2026,
            funnel: {
                goals: {
                    appliedToHr: 0.08,
                    hrToTech: 0.5,
                    techPassed: 0.5,
                },
                rows: [
                    {
                        row: 6,
                        week: 'Сен–ноя (оценка)',
                        applied: 400,
                        hr: 30,
                        tech: 10,
                        passed: 4,
                        offers: 0,
                    },
                    {
                        row: 7,
                        week: '12–15.11',
                        applied: 10,
                        hr: null,
                    },
                    {
                        row: 8,
                        week: '16–22.11',
                    },
                    {
                        row: 9,
                        week: '28.12–03.01',
                    },
                    {
                        row: 15,
                        week: 'Итого с 12.11',
                        applied: 10,
                    },
                    {
                        row: 16,
                        week: 'Неделя',
                    },
                ],
            },
            interviews: [
                {
                    row: 2,
                    date: '2026-11-16',
                    company: 'Example Pay',
                    stage: 'HR-скрин',
                    next: '13:30–14:15 по Тбилиси, Google Meet',
                },
                {
                    row: 3,
                    date: '2026-11-19',
                    company: 'Bitwise Example',
                    stage: 'Тех',
                    result: 'Жду ответа',
                },
                {
                    row: 4,
                    date: '2026-11-20',
                    company: 'Example Pay',
                    stage: 'Звонок',
                },
            ],
            tasks: [
                {
                    row: 2,
                    date: '2026-10-30',
                    company: 'Bitwise Example',
                    ask: 'Онлайн-тест и видеоинтервью',
                    type: 'Живой процесс',
                    todo: 'Пройти первым',
                    status: 'Не начато',
                },
                {
                    row: 3,
                    date: '2026-10-12',
                    company: 'Quizly',
                    ask: 'Технический квиз',
                    type: 'Тест',
                    status: 'Сделано',
                },
            ],
        }
        const person = await as()
        const first = await person.post('/api/v1/imports/sheets').send(file)
        expect(first.status).toBe(200)
        expect(first.body).toMatchObject({
            funnel: {
                created: 4,
                total: 1,
                refused: 1,
            },
            interviews: {
                created: 2,
                refused: 1,
            },
            tasks: {
                created: 2,
            },
            applicationsCreated: 1,
            tasksLinked: 1,
            statusesMoved: 2,
        })
        expect(first.body.problems).toEqual([
            {
                sheet: 'funnel',
                row: 16,
                problem: 'cannot read the period "Неделя"',
            },
            {
                sheet: 'interviews',
                row: 4,
                problem: 'unknown stage "Звонок"',
            },
        ])
        expect((await person.get(`/api/v1/applications/${known.id}`)).body.application.status).toBe('tech')
        const made = (await person.get('/api/v1/applications?q=Example%20Pay')).body.items
        expect(made).toMatchObject([
            {
                label: 'Example Pay',
                vacancyId: null,
                status: 'hr',
            },
        ])
        const interviews = (await person.get('/api/v1/interviews?from=2026-11-16&to=2026-11-16')).body.items
        expect(interviews[0]).toMatchObject({
            startsAt: '2026-11-16T09:30:00.000Z',
            timeZone: 'Asia/Tbilisi',
        })
        const tasks = (await person.get('/api/v1/tasks')).body.items
        expect(tasks).toMatchObject([
            {
                receivedOn: '2026-10-12',
                applicationId: null,
                company: 'Quizly',
                kind: 'test',
                status: 'done',
            },
            {
                receivedOn: '2026-10-30',
                applicationId: known.id,
                kind: 'live_process',
                status: 'todo',
            },
        ])
        expect((await person.get('/api/v1/settings')).body.timeZone).toBe('Asia/Tbilisi')

        const funnel = (await person.get('/api/v1/funnel?from=2026-11-09&to=2027-01-03')).body
        expect(funnel.weeks).toHaveLength(8)
        expect(funnel.weeks[0]).toMatchObject({
            start: '2026-11-09',
            recordLabels: [
                '12–15.11',
            ],
            figures: {
                applied: 10,
                hr: 0,
            },
            conversions: {
                appliedToHr: 0,
            },
        })
        expect(funnel.weeks[1]).toMatchObject({
            start: '2026-11-16',
            figures: {
                applied: 0,
                hr: 2,
                tech: 1,
            },
        })
        expect(funnel.total.figures).toEqual({
            applied: 10,
            hr: 2,
            tech: 1,
            passed: 0,
            offers: 0,
        })
        expect(funnel.periods).toMatchObject([
            {
                label: 'Сен–ноя (оценка)',
                estimate: true,
                conversions: {
                    appliedToHr: 0.075,
                },
            },
        ])

        const again = await person.post('/api/v1/imports/sheets').send(file)
        expect(again.body).toMatchObject({
            funnel: {
                created: 0,
                updated: 4,
            },
            interviews: {
                created: 0,
                kept: 2,
            },
            tasks: {
                created: 0,
                kept: 2,
            },
            applicationsCreated: 0,
            statusesMoved: 0,
        })
    })
})
