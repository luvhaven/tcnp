/**
 * A report being written, kept on this device until the save succeeds, so a
 * closed window, a dead battery or a reload does not cost an hour's writing.
 * Dependency-free so its test can load it directly.
 */

export type StoredReportDraft<T> = {
  draft: T
  /** updated_at of the report the writing started from; null for a new one. */
  basedOn: string | null
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** One slot per officer, so two people sharing a phone never see each other's writing. */
export function reportDraftKey(userId: string, report: { id?: string | null; type: string; programId: string }): string {
  return `den-report-draft:${userId}:${report.id ?? `new:${report.type}:${report.programId}`}`
}

export function readReportDraft<T extends Record<string, string>>(store: Store | null, key: string, saved: T): StoredReportDraft<T> | null {
  try {
    const stored = JSON.parse(store?.getItem(key) ?? 'null') as StoredReportDraft<T> | null
    if (!stored?.draft || typeof stored.draft !== 'object') return null
    // Only this form's own fields, and only as text: anything else came from an older version.
    const draft = { ...saved }
    for (const field of Object.keys(saved) as (keyof T)[]) {
      if (typeof stored.draft[field] === 'string') draft[field] = stored.draft[field]
    }
    if (sameDraft(draft, saved)) return null
    return { draft, basedOn: typeof stored.basedOn === 'string' ? stored.basedOn : null }
  } catch {
    return null
  }
}

/** Best effort: a full or blocked store must not stop the officer writing. */
export function writeReportDraft<T>(store: Store | null, key: string, value: StoredReportDraft<T> | null): void {
  try {
    if (value) store?.setItem(key, JSON.stringify(value))
    else store?.removeItem(key)
  } catch {
    // Nothing to do; the text is still in the form.
  }
}

export function sameDraft<T extends Record<string, string>>(a: T, b: T): boolean {
  return Object.keys({ ...a, ...b }).every(field => a[field] === b[field])
}
