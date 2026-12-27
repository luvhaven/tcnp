export type PageSearchParams = Promise<Record<string, string | string[] | undefined>>

/** The new address of a renamed page, with whatever the old link asked for (?tab=, ?programme=) still on it. */
export async function movedTo(path: string, searchParams: PageSearchParams): Promise<string> {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(await searchParams)) {
    for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) query.append(name, item)
  }
  return query.size > 0 ? `${path}?${query}` : path
}
