export type SubSection = { heading: string; body?: string; list?: string[]; table?: { cols: string[]; rows: string[][] }; highlight?: string; script?: string[]; link?: { href: string; label: string } }

/**
 * True when any words an officer can read in this card contain `q` (already
 * lower case). Tables and scripts count: the call signs live in them.
 */
export function subsectionMatches(sub: SubSection, q: string): boolean {
    const words = [
        sub.heading, sub.body, sub.highlight, sub.link?.label,
        ...(sub.list ?? []), ...(sub.script ?? []),
        ...(sub.table?.cols ?? []), ...(sub.table?.rows.flat() ?? []),
    ]
    return words.some(text => text?.toLowerCase().includes(q))
}
