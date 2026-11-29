import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildOpenApiDocument, OPENAPI_FILE, openApiText } from './document.js'

describe('openapi.json', () => {
    it('is what the code produces: run `pnpm openapi:write` after a change to the API', async () => {
        const committed = readFileSync(OPENAPI_FILE, 'utf8')
        expect(committed).toBe(openApiText(await buildOpenApiDocument()))
    }, 30_000)
})
