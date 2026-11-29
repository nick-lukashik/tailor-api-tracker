import { describe, expect, test } from 'vitest'
import { companyKey } from './company-key.js'

describe('companyKey', () => {
    test.for([
        [
            'Acme, Inc.',
            'acme',
        ],
        [
            'ACME',
            'acme',
        ],
        [
            'Zencastr  ',
            'zencastr',
        ],
        [
            'Sigma Software GmbH',
            'sigma software',
        ],
    ])('%s → %s', ([name, key]) => {
        expect(companyKey(name)).toBe(key)
    })

    test('is null without a name', () => {
        expect(companyKey(null)).toBeNull()
        expect(companyKey(' , ')).toBeNull()
    })
})
