import type { Member } from './types'

export const memberColumns = {
  Member: (m: Member) => m.name ?? m.characterName,
  'Title & Roles': (m: Member) => [m.title, ...(m.roles ?? [])].filter(Boolean).join(' '),
  'Security Status': (m: Member) => m.securityStatus,
  'Location & Ship': (m: Member) => [m.location, m.ship].filter(Boolean).join(' '),
  'Last Login': (m: Member) => m.lastLogin,
  'Join Date': (m: Member) => m.joinDate,
  Status: (m: Member) => m.isOnline === undefined ? undefined : Number(m.isOnline),
}
export type MemberColumn = keyof typeof memberColumns
const collator = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'})
export function compareMembers(a: Member, b: Member, column: MemberColumn, descending: boolean) {
  const value = memberColumns[column]
  const x = value(a)
  const y = value(b)
  const missingX = x == null || x === ''
  const missingY = y == null || y === ''
  if (missingX !== missingY) return missingX ? 1 : -1
  const order = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
  return (descending ? -order : order) || collator.compare(a.name || '', b.name || '')
}
