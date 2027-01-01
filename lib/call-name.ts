const TITLE = /\.$|^(pastor|pst|rev|reverend|dr|mr|mrs|miss|ms|sis|sister|bro|brother|deacon|deaconess|elder|minister|apostle|bishop|evangelist)$/i

/** "Ada" for a Call button. A name that starts with a title is said in full: "Pastor" alone names nobody. */
export function callName(name: string): string {
  const first = name.trim().split(/\s+/)[0]
  return TITLE.test(first) ? name.trim() : first
}
