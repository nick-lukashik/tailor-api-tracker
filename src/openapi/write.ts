import { writeFileSync } from 'node:fs'
import { buildOpenApiDocument, OPENAPI_FILE, openApiText } from './document.js'

// `pnpm openapi:write`: the committed openapi.json, which consumers copy (`pnpm contracts:pull`).
writeFileSync(OPENAPI_FILE, openApiText(await buildOpenApiDocument()))
process.stdout.write(
    `${JSON.stringify({
        level: 'info',
        msg: 'openapi.json written',
    })}\n`,
)
