const LEGAL_FORMS =
    /\b(inc|incorporated|llc|ltd|limited|gmbh|ag|sa|sas|bv|plc|corp|corporation|co|company|oy|ab|as|pte)\b/g

const words = (value: string) =>
    value
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
        .trim()

/**
 * A company's name to compare (`Acme, Inc.` and `ACME` are one): the rule of
 * tailor-api-catalog's soft duplicates. Null for no name.
 */
export const companyKey = (company: string | null | undefined): string | null =>
    words(words(company ?? '').replace(LEGAL_FORMS, ' ')) || null
