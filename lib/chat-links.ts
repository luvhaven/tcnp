/**
 * Finds web links in a chat message so the bubble can make them tappable, the
 * way WhatsApp does. Pure text in, segments out: the message itself is never
 * changed, and only http and https addresses ever become links.
 */
export type ChatTextSegment = { type: 'text'; text: string } | { type: 'link'; text: string; href: string }

// A link starts at http://, https:// or www. and runs to the next space or
// angle bracket/quote. Whatever follows a word character before it (an email's
// "@www.", "xhttp://") is not a link. The character before is captured, not
// looked behind at: Safari before iOS 16.4 cannot parse a lookbehind, and one
// in this file stopped the whole chat page loading on those iPhones.
const LINK = /(^|[^\w@.])((?:https?:\/\/|www\.)[^\s<>"'`]+)/gi

// Punctuation that ends the sentence rather than the address.
const TRAILING = /[.,;:!?…'"”’]+$/

function trimLink(raw: string): string {
  let link = raw.replace(TRAILING, '')
  // A closing bracket belongs to the address only if it was opened inside it:
  // "(see https://example.com/a)" ends before the bracket.
  for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
    while (link.endsWith(close) && link.split(close).length > link.split(open).length) {
      link = link.slice(0, -1).replace(TRAILING, '')
    }
  }
  return link
}

function hrefFor(link: string): string | null {
  const candidate = /^www\./i.test(link) ? `https://${link}` : link
  try {
    const url = new URL(candidate)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    // "https://." and "www.." parse but are not addresses anyone can open.
    if (!/[a-z0-9]/i.test(url.hostname) || (!url.hostname.includes('.') && url.hostname !== 'localhost')) return null
    return url.href
  } catch {
    return null
  }
}

export function splitChatLinks(content: string): ChatTextSegment[] {
  const segments: ChatTextSegment[] = []
  let cursor = 0
  const push = (text: string) => {
    if (!text) return
    const last = segments[segments.length - 1]
    if (last?.type === 'text') last.text += text
    else segments.push({ type: 'text', text })
  }
  for (const match of content.matchAll(LINK)) {
    const start = (match.index ?? 0) + match[1].length
    const text = trimLink(match[2])
    const href = text ? hrefFor(text) : null
    if (!href) continue
    push(content.slice(cursor, start))
    segments.push({ type: 'link', text, href })
    cursor = start + text.length
  }
  push(content.slice(cursor))
  return segments
}
