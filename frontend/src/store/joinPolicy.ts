import type { JoinDomainPolicy } from '../types/classroom.ts'

/**
 * Split a free-text list of domains into canonical entries.
 *
 * Hosts paste lists in whatever shape the institution published — commas,
 * newlines, spaces — so all three are accepted. This does *not* try to validate
 * a domain: the server owns that rule and rejects anything unusable with a
 * message. Duplicating the rule here would let the two drift, and the server
 * would be the one that is right.
 */
export function parseDomainList(input: string): string[] {
  const seen = new Set<string>()
  const domains: string[] = []
  for (const piece of input.split(/[\s,;]+/)) {
    const domain = piece.trim().toLowerCase().replace(/\.$/, '')
    if (!domain || seen.has(domain)) continue
    seen.add(domain)
    domains.push(domain)
  }
  return domains
}

/** One sentence a host can read to know who this room lets in. */
export function describeJoinPolicy(
  policy: JoinDomainPolicy,
  allowedDomains: readonly string[],
): string {
  if (policy === 'EMAIL_DOMAIN' && allowedDomains.length > 0) {
    return `Only verified addresses at ${allowedDomains.join(', ')}`
  }
  if (policy === 'EMAIL_DOMAIN') {
    // Stored state that should be impossible; describing it honestly beats
    // claiming the room is open when it is not.
    return 'Only verified addresses at an unlisted domain'
  }
  return 'Anyone with an invite link'
}
