import { isSuperAdmin } from '@/lib/utils'

/**
 * Who may open Meetings.
 *
 * For now it is switched on for the Super Admin only: the page, its link in
 * the sidebar and the phone's tab bar all ask this one question, so nobody
 * else sees it or can open it by typing the address. To open Meetings to
 * everyone again, return true here; nothing else needs to change.
 */
export function canUseMeetings(role: string | null | undefined): boolean {
  return isSuperAdmin(role)
}
