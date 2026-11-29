import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HealthRegistry } from '../src/common/health/health.registry.js'
import { Metrics } from '../src/common/metrics/metrics.js'
import { startApp, type TestApp } from './harness.js'

describe('health, OpenAPI, metrics', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })

    it('live answers without checking dependencies', async () => {
        const res = await t.http().get('/health/live')
        expect(res.status).toBe(200)
        expect(res.headers['x-app-version']).toBe('test')
    })

    it('ready reports Postgres and RabbitMQ', async () => {
        const res = await t.http().get('/health/ready')
        expect(res.status).toBe(200)
        expect(res.body.status).toBe('ok')
        expect(Object.keys(res.body.info).sort()).toEqual([
            'postgres',
            'rabbitmq',
        ])
    })

    it('ready answers 503 while a dependency is down', async () => {
        t.app.get(HealthRegistry).register('broken', async () => {
            throw new Error('connection refused')
        })
        const res = await t.http().get('/health/ready')
        expect(res.status).toBe(503)
        expect(res.body.status).toBe('error')
        expect(res.body.error.broken).toMatchObject({
            status: 'down',
        })
    })

    it('serves the OpenAPI document generated from the Zod schemas', async () => {
        const res = await t.http().get('/openapi.json')
        expect(res.status).toBe(200)
        expect(res.body.info.title).toBe('tailor-api-tracker')
        expect(Object.keys(res.body.paths).sort()).toEqual([
            '/api/v1/applications',
            '/api/v1/applications/applied-before',
            '/api/v1/applications/imports/queue',
            '/api/v1/applications/{id}',
            '/api/v1/applications/{id}/follow-up',
            '/api/v1/applications/{id}/interviews',
            '/api/v1/funnel',
            '/api/v1/imports/sheets',
            '/api/v1/interviews',
            '/api/v1/interviews/{id}',
            '/api/v1/me',
            '/api/v1/settings',
            '/api/v1/tasks',
            '/api/v1/tasks/{id}',
            '/api/v1/today',
        ])
        const { schemas } = res.body.components
        expect(schemas.Application.required).toEqual(
            expect.arrayContaining([
                'status',
                'group',
                'priority',
                'vacancy',
                'match',
            ]),
        )
        const { get } = res.body.paths['/api/v1/applications']
        expect(get.parameters.map((parameter: { name: string }) => parameter.name)).toEqual(
            expect.arrayContaining([
                'status',
                'group',
                'fit',
                'waiting',
                'q',
                'sort',
                'cursor',
            ]),
        )
        expect(get.security).toEqual([
            {
                bearer: [],
            },
        ])
    })

    it('counts requests by route template', async () => {
        await t.http().get('/api/v1/applications/7')
        const scrape = await t.app.get(Metrics).scrape()
        expect(scrape).toMatch(
            /http_server_requests_total\{method="GET",route="\/api\/v1\/applications\/:id",status_class="4xx"/,
        )
    })

    it('answers unknown routes with the contract body', async () => {
        const res = await t.http().get('/api/v1/unknown')
        expect(res.status).toBe(404)
        expect(res.body.code).toBe('NOT_FOUND')
    })
})
