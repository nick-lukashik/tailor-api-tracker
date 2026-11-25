import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { uuidv7 } from './ids.js'

describe('uuidv7', () => {
    it('is a valid UUID of version 7', () => {
        const id = uuidv7()
        expect(z.uuid().safeParse(id).success).toBe(true)
        expect(id[14]).toBe('7')
    })

    it('sorts by the time it was made at', () => {
        expect(uuidv7(1_000) < uuidv7(2_000)).toBe(true)
    })

    it('differs within one millisecond', () => {
        expect(uuidv7(5)).not.toBe(uuidv7(5))
    })
})
