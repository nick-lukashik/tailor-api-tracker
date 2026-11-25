import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { uuidv7 } from '../src/common/ids.js'
import { matchReadyV1 } from '../src/pool/pool.events.js'
import { catalogVacancy, closedEvent, upsertedEvent } from './fixtures/vacancy.js'
import { eventually, OWNER, startApp, type TestApp } from './harness.js'

const OTHER = '019a5f00-0000-7000-8000-00000000b002'

type Item = {
    id: string
    vacancyId: string | null
    status: string
    group: string | null
    sameAs: string | null
    match: {
        fit: string
    } | null
    vacancy: {
        state: string
    } | null
}

describe('the pool', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })
    beforeEach(async () => {
        await t.db.execute(sql`truncate applications, application_events, vacancy_snapshots cascade`)
    })

    const as = (userId = OWNER) => t.as(userId)
    const list = async (query = '', userId = OWNER) =>
        (await (await as(userId)).get(`/api/v1/applications${query}`)).body.items as Item[]
    const published = (type: string, applicationId: string) =>
        t.events.next(event => event.type === type && event.aggregateId === applicationId)

    it('adds a vacancy of the base once per person, asking the catalog for a vacancy it has not seen', async () => {
        const vacancy = catalogVacancy()
        t.catalog.put(vacancy)
        const person = await as()
        const created = await person.post('/api/v1/applications').send({
            vacancyId: vacancy.id,
            group: 'A',
            priority: 2,
        })
        expect(created.status).toBe(201)
        expect(created.body).toMatchObject({
            vacancyId: vacancy.id,
            status: 'new',
            group: 'A',
            priority: 2,
            revision: 1,
            vacancy: {
                id: vacancy.id,
                title: 'Senior Backend Engineer',
                company: 'Example Labs',
            },
            match: null,
        })
        expect(await published('tracker.application.created.v1', created.body.id)).toMatchObject({
            producer: 'tailor-tracker',
            payload: {
                applicationId: created.body.id,
                userId: OWNER,
                vacancyId: vacancy.id,
                group: 'A',
                origin: 'person',
            },
        })

        const again = await person.post('/api/v1/applications').send({
            vacancyId: vacancy.id,
        })
        expect(again.status).toBe(409)
        expect(again.body.applicationId).toBe(created.body.id)
        // The copy answers the second time: the catalog was asked once.
        expect(t.catalog.calls.filter(call => call.includes(vacancy.id))).toHaveLength(1)

        // Another person has a pool of their own.
        const theirs = await (await as(OTHER)).post('/api/v1/applications').send({
            vacancyId: vacancy.id,
        })
        expect(theirs.status).toBe(201)
        expect(await list()).toHaveLength(1)
        expect((await person.get(`/api/v1/applications/${theirs.body.id}`)).status).toBe(404)

        const missing = await person.post('/api/v1/applications').send({
            vacancyId: uuidv7(),
        })
        expect(missing.status).toBe(404)
    })

    it('changes the status with history and an event, and refuses a change on an old revision', async () => {
        const vacancy = catalogVacancy()
        t.catalog.put(vacancy)
        const person = await as()
        const { body: application } = await person.post('/api/v1/applications').send({
            vacancyId: vacancy.id,
        })
        const applied = await person.patch(`/api/v1/applications/${application.id}`).send({
            baseRevision: 1,
            status: 'applied',
            notes: 'Sent the CV with its AI part.',
        })
        expect(applied.status).toBe(200)
        expect(applied.body).toMatchObject({
            status: 'applied',
            notes: 'Sent the CV with its AI part.',
            revision: 2,
        })
        expect(await published('tracker.application.status-changed.v1', application.id)).toMatchObject({
            payload: {
                applicationId: application.id,
                vacancyId: vacancy.id,
                from: 'new',
                to: 'applied',
            },
        })

        const stale = await person.patch(`/api/v1/applications/${application.id}`).send({
            baseRevision: 1,
            status: 'hr',
        })
        expect(stale.status).toBe(409)
        expect(stale.body.currentRevision).toBe(2)

        const nothing = await person.patch(`/api/v1/applications/${application.id}`).send({
            baseRevision: 2,
        })
        expect(nothing.status).toBe(400)
        const bad = await person.patch(`/api/v1/applications/${application.id}`).send({
            status: 'hired',
        })
        expect(bad.status).toBe(400)
        expect(bad.body.details[0]).toMatchObject({
            path: 'status',
            code: 'invalid_value',
        })

        const detail = (await person.get(`/api/v1/applications/${application.id}`)).body
        expect(
            detail.history.map((event: { kind: string; from: string | null; to: string | null }) => [
                event.kind,
                event.from,
                event.to,
            ]),
        ).toEqual([
            [
                'created',
                null,
                'new',
            ],
            [
                'status',
                'new',
                'applied',
            ],
            [
                'notes',
                null,
                null,
            ],
        ])
    })

    it('imports the queue: links what is a vacancy, waits for what is being read, points a repeat at the first', async () => {
        const known = catalogVacancy({
            company: 'Acme, Inc.',
        })
        t.catalog.put(known)
        const rawId = uuidv7()
        const rows = [
            {
                number: 86,
                group: 'A',
                priority: 1,
                vacancy: 'Acme — Senior Backend, Node.js',
                url: 'https://jobs.example.com/acme/1',
                cv: 'С AI-частью',
                notes: 'The stack matches.',
                check: 'По тексту',
                status: 'Отправлено',
                baseCv: '-',
                missing: 'Kafka',
                textNeeded: false,
                rawId: uuidv7(),
                vacancyId: known.id,
            },
            {
                number: 87,
                group: 'B',
                priority: 3,
                vacancy: 'Waiting Co — Full-stack',
                url: 'https://jobs.example.com/waiting/2',
                cv: 'Без AI-части',
                notes: '',
                status: 'Не начато',
                rawId,
                vacancyId: null,
            },
            {
                number: 88,
                group: '?',
                priority: null,
                vacancy: 'Acme again, from another board',
                url: 'https://board.example.com/acme',
                status: 'Не начато',
                rawId: uuidv7(),
                vacancyId: known.id,
            },
            {
                number: 141,
                group: 'B',
                priority: '2',
                vacancy: 'No link at all',
                url: null,
                status: 'Ждёт ответа',
            },
        ]
        const person = await as()
        const imported = await person.post('/api/v1/applications/imports/queue').send({
            source: 'queue 2026-11-25',
            rows,
        })
        expect(imported.status).toBe(200)
        expect(imported.body).toMatchObject({
            created: 4,
            updated: 0,
            outcomes: {
                linked: 1,
                waiting: 1,
                same_as: 1,
                no_vacancy: 1,
            },
        })
        const byRef = Object.fromEntries(
            imported.body.items.map((item: { ref: string; applicationId: string }) => [
                item.ref,
                item.applicationId,
            ]),
        )
        const first = (await person.get(`/api/v1/applications/${byRef['queue:86']}`)).body
        expect(first.application).toMatchObject({
            vacancyId: known.id,
            status: 'applied',
            group: 'A',
            priority: 1,
            cvVariant: 'with_ai_only',
            notes: 'The stack matches.',
            externalRef: 'queue:86',
            imported: {
                source: 'queue 2026-11-25',
                columns: {
                    missing: 'Kafka',
                    baseCv: '-',
                },
            },
        })
        expect(first.sameAs.map((item: { id: string }) => item.id)).toEqual([
            byRef['queue:88'],
        ])
        const loose = (await person.get(`/api/v1/applications/${byRef['queue:141']}`)).body.application
        expect(loose).toMatchObject({
            vacancyId: null,
            rawId: null,
            group: 'B',
            priority: 2,
            status: 'new',
            notes: 'Status in the sheet: Ждёт ответа',
        })
        expect((await person.get(`/api/v1/applications/${byRef['queue:88']}`)).body.application).toMatchObject({
            group: null,
            sameAs: byRef['queue:86'],
            notes: 'Group in the sheet: ?',
        })
        // Without sameAs=true the repeat stays out of the list.
        expect((await list()).map(item => item.id)).toEqual([
            byRef['queue:86'],
            byRef['queue:141'],
            byRef['queue:87'],
        ])
        expect((await list('?waiting=true')).map(item => item.id)).toEqual([
            byRef['queue:87'],
        ])

        // The waiting link becomes a vacancy: the application gets it and is announced.
        const parsed = catalogVacancy({
            company: 'Waiting Co',
        })
        await t.bus.publish(upsertedEvent(parsed, rawId, OWNER))
        const linked = await eventually(async () => {
            const item = (await person.get(`/api/v1/applications/${byRef['queue:87']}`)).body.application
            return item.vacancyId ? item : undefined
        })
        expect(linked).toMatchObject({
            vacancyId: parsed.id,
            cvVariant: 'without_ai_only',
            vacancy: {
                company: 'Waiting Co',
            },
        })
        expect(await published('tracker.application.created.v1', byRef['queue:87'])).toMatchObject({
            payload: {
                vacancyId: parsed.id,
                origin: 'import',
                group: 'B',
            },
        })

        // A second import leaves what the person changed.
        await person.patch(`/api/v1/applications/${byRef['queue:86']}`).send({
            status: 'hr',
        })
        const again = await person.post('/api/v1/applications/imports/queue').send({
            rows: [
                {
                    ...rows[0],
                    missing: 'Kafka, Knex',
                },
            ],
        })
        expect(again.body).toMatchObject({
            created: 0,
            updated: 1,
        })
        expect((await person.get(`/api/v1/applications/${byRef['queue:86']}`)).body.application).toMatchObject({
            status: 'hr',
            imported: {
                columns: {
                    missing: 'Kafka, Knex',
                },
            },
        })
    })

    it('tells whether the person applied to the company before', async () => {
        const first = catalogVacancy({
            company: 'Acme, Inc.',
        })
        const second = catalogVacancy({
            company: 'ACME',
            title: 'Staff Engineer',
        })
        t.catalog.put(first)
        t.catalog.put(second)
        const person = await as()
        const { body: old } = await person.post('/api/v1/applications').send({
            vacancyId: first.id,
            status: 'rejected',
        })
        const { body: current } = await person.post('/api/v1/applications').send({
            vacancyId: second.id,
        })
        const byName = (await person.get('/api/v1/applications/applied-before?company=acme')).body
        expect(byName.companyKey).toBe('acme')
        expect(byName.items.map((item: { id: string }) => item.id)).toEqual([
            old.id,
        ])
        const byVacancy = (await person.get(`/api/v1/applications/applied-before?vacancyId=${second.id}`)).body
        expect(byVacancy.items.map((item: { id: string }) => item.id)).toEqual([
            old.id,
        ])
        const detail = (await person.get(`/api/v1/applications/${current.id}`)).body
        expect(detail.appliedBefore.map((item: { id: string }) => item.id)).toEqual([
            old.id,
        ])
        expect((await (await as(OTHER)).get('/api/v1/applications/applied-before?company=acme')).body.items).toEqual([])
        expect((await person.get('/api/v1/applications/applied-before')).status).toBe(400)
    })

    it('keeps the latest match and the vacancy’s state, filters by them, and handles an event once', async () => {
        const vacancy = catalogVacancy()
        t.catalog.put(vacancy)
        const person = await as()
        const { body: application } = await person.post('/api/v1/applications').send({
            vacancyId: vacancy.id,
        })
        const ready = matchReadyV1.create({
            aggregateId: uuidv7(),
            payload: {
                matchId: uuidv7(),
                userId: OWNER,
                vacancyId: vacancy.id,
                vacancyVersion: 1,
                applicationId: application.id,
                profileVersion: 5,
                group: 'B',
                fit: 'partial',
                score: 0.6,
                baseCvCoversMusts: false,
                missingSkills: [
                    'Kafka',
                ],
                redFlags: [],
                finishedAt: new Date().toISOString(),
            },
        })
        await t.bus.publish(ready)
        await t.bus.publish(ready)
        const matched = await eventually(async () => {
            const items = await list('?fit=partial')
            return items.length ? items : undefined
        })
        expect(matched[0]?.match).toMatchObject({
            group: 'B',
            fit: 'partial',
            missingSkills: [
                'Kafka',
            ],
        })
        expect(await list('?fit=none')).toEqual([])
        expect(await list('?group=none&status=new')).toHaveLength(1)
        expect(await list('?group=A')).toEqual([])

        await t.bus.publish(closedEvent(vacancy))
        await eventually(async () => ((await list())[0]?.vacancy?.state === 'closed' ? true : undefined))

        const history = (await person.get(`/api/v1/applications/${application.id}`)).body.history
        expect(history.filter((event: { kind: string }) => event.kind === 'match')).toHaveLength(1)
        expect((await (await as()).get('/api/v1/applications?fit=strange')).status).toBe(400)
    })
})
