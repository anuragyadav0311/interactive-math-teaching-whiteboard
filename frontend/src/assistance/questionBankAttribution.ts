import {reviewedPublicBankSources} from './questionBankPublicSources.ts'
import type {BankSource} from './questionBankClient.ts'

export type ReviewedBankAttribution = (typeof reviewedPublicBankSources)[number]['attribution']

/** The server supplies the public source metadata; only exact approved
 * edition identity, license and translation status can cross publication. */
export function reviewedBankAttribution(source:BankSource):ReviewedBankAttribution|null {
  return reviewedPublicBankSources.find(({source:s})=>s.title===source.title&&s.author===source.author&&s.edition===source.edition&&s.rights===source.rights&&s.url===source.url)?.attribution??null
}
export function requireReviewedBankAttribution(source:BankSource):ReviewedBankAttribution {
  const value=reviewedBankAttribution(source)
  if(!value)throw new Error('Reviewed source attribution is unavailable. Reopen the current library before publishing.')
  return value
}
