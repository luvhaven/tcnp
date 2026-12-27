/** Answers that mean "nothing to say", as officers type them. */
const NOTHING = new Set([
  'no', 'none', 'nil', 'nill', 'na', 'n a', 'nothing', 'nothing to report', 'nothing to add', 'not applicable', 'no notes', 'no incident', 'no incidents',
  'none so far', 'no issue', 'no issues', 'no gift', 'no gifts', 'no expense', 'no expenses', 'thank you', 'thanks', 'ok', 'okay', 'zero', '0',
])

/** True when the officer wrote something worth a leader's attention: "None" or "N/A" is not. */
export function hasContent(value: string | null | undefined): boolean {
  const text = (value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return text !== '' && !NOTHING.has(text)
}

// Spreadsheet apps run a cell that starts with = + - @ (or a tab/return) as
// a formula, so free text typed into a report is defused with an apostrophe.
export function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replace(/"/g, '""')}"`
}

/**
 * Every page, one after another, telling `onProgress` how many have been read.
 * A report sent meanwhile shifts the pages by one, so repeats are dropped.
 */
export async function loadAllPages<T extends { id: string }>(
  readPage: (from: number) => Promise<T[]>,
  pageSize: number,
  onProgress?: (count: number) => void,
): Promise<T[]> {
  const found = new Map<string, T>()
  for (let from = 0; ; from += pageSize) {
    const page = await readPage(from)
    for (const row of page) if (!found.has(row.id)) found.set(row.id, row)
    onProgress?.(found.size)
    if (page.length < pageSize) return [...found.values()]
  }
}
