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
            revision: 0,
        })
        const changed = await person.patch('/api/v1/settings').send({
            followUpDays: 7,
            goals: {
                hrToTech: 0.6,
            },
        })
        expect(changed.body).toMatchObject({
            followUpDays: 7,
            goals: {
                appliedToHr: 0.08,
                hrToTech: 0.6,
            },
            revision: 1,
        })
        expect(changed.body).not.toHaveProperty('dailyLimits')
        // The daily limits are gone (D-158): a patch naming one is refused.
        expect(
            (
                await person.patch('/api/v1/settings').send({
                    weekendTotal: 10,
                })
            ).status,
        ).toBe(400)
        expect(
            (
                await person.patch('/api/v1/settings').send({
                    timeZone: 'Nowhere/City',
                })
            ).status,
        ).toBe(400)
    })

    it('lists what to apply to today in triage order, every group, with no daily limit', async () => {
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
        const c2 = await add(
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
        const d = await add(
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
            c2.id,
            d.id,
        ])
        expect(day.body.apply).toMatchObject({
            appliedToday: {
                A: 0,
                B: 0,
                C: 1,
                D: 0,
            },
            appliedTodayTotal: 1,
            untriaged: 1,
            more: 0,
        })
        expect(day.body.apply).not.toHaveProperty('left')
        expect((await person.get('/api/v1/today?limit=1')).body.apply.more).toBe(4)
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

    it('takes funnel figures recorded by hand over the counted ones, a longer period apart', async () => {
        const entered = await add(
            {},
            {
                status: 'applied',
                statusAt: '2026-11-12T10:00:00.000Z',
                countInFunnel: false,
            },
        )
        const counted = await add(
            {},
            {
                status: 'applied',
                statusAt: '2026-11-17T10:00:00.000Z',
            },
        )
        expect(entered.id).not.toBe(counted.id)
        const person = await as()
        const week = await person.put('/api/v1/funnel/records').send({
            label: '12–15.11',
            from: '2026-11-12',
            to: '2026-11-15',
            applied: 10,
            hr: 0,
            source: 'sheet 2026-11-25',
        })
        expect(week.status).toBe(200)
        expect(week.body).toMatchObject({
            label: '12–15.11',
            from: '2026-11-12',
            to: '2026-11-15',
            estimate: false,
            applied: 10,
            hr: 0,
            tech: null,
            source: 'sheet 2026-11-25',
        })
        const months = await person.put('/api/v1/funnel/records').send({
            label: 'Sep–Nov (estimate)',
            from: '2026-09-01',
            to: '2026-11-30',
            estimate: true,
            applied: 40,
            hr: 3,
        })
        expect(months.body.source).toBe('person')
        // The same range again replaces the record.
        const replaced = await person.put('/api/v1/funnel/records').send({
            label: '12–15.11',
            from: '2026-11-12',
            to: '2026-11-15',
            applied: 12,
        })
        expect(replaced.body.id).toBe(week.body.id)
        expect(replaced.body.hr).toBeNull()

        const funnel = (await person.get('/api/v1/funnel?from=2026-11-09&to=2026-11-22')).body
        expect(funnel.weeks).toHaveLength(2)
        expect(funnel.weeks[0]).toMatchObject({
            start: '2026-11-09',
            recordLabels: [
                '12–15.11',
            ],
            counted: {
                applied: 0,
            },
            figures: {
                applied: 12,
            },
        })
        expect(funnel.weeks[1]).toMatchObject({
            start: '2026-11-16',
            recorded: null,
            figures: {
                applied: 1,
            },
        })
        expect(funnel.periods).toMatchObject([
            {
                label: 'Sep–Nov (estimate)',
                estimate: true,
                conversions: {
                    appliedToHr: 0.075,
                },
            },
        ])

        const records = (await person.get('/api/v1/funnel/records')).body.items
        expect(records.map((item: { label: string }) => item.label)).toEqual([
            'Sep–Nov (estimate)',
            '12–15.11',
        ])
        expect((await (await as(OTHER)).get('/api/v1/funnel/records')).body.items).toEqual([])
        expect((await (await as(OTHER)).delete(`/api/v1/funnel/records/${week.body.id}`)).status).toBe(404)
        expect((await person.delete(`/api/v1/funnel/records/${week.body.id}`)).status).toBe(204)
        expect((await person.get('/api/v1/funnel/records')).body.items).toHaveLength(1)
        const bad = await person.put('/api/v1/funnel/records').send({
            label: 'Backwards',
            from: '2026-11-15',
            to: '2026-11-12',
        })
        expect(bad.status).toBe(400)
    })

    it('finds an interview and a task again by the person’s own reference', async () => {
        const application = await add(
            {},
            {
                status: 'applied',
            },
        )
        const person = await as()
        const interview = {
            day: '2026-11-16',
            stage: 'hr',
            externalRef: 'interviews:4',
        }
        const first = await person.post(`/api/v1/applications/${application.id}/interviews`).send(interview)
        expect(first.status).toBe(201)
        expect(first.body.externalRef).toBe('interviews:4')
        const again = await person.post(`/api/v1/applications/${application.id}/interviews`).send(interview)
        expect(again.status).toBe(409)
        expect(again.body.interviewId).toBe(first.body.id)

        const task = {
            company: 'Example Quiz',
            ask: 'A technical quiz',
            kind: 'test',
            externalRef: 'mail:7',
        }
        const made = await person.post('/api/v1/tasks').send(task)
        expect(made.status).toBe(201)
        const twice = await person.post('/api/v1/tasks').send(task)
        expect(twice.status).toBe(409)
        expect(twice.body.taskId).toBe(made.body.id)
        // Another person's references are their own.
        expect((await (await as(OTHER)).post('/api/v1/tasks').send(task)).status).toBe(201)
    })
})
