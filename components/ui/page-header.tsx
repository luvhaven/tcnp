import { PageHood, type PageHoodProps } from "@/components/route/PageHood"

/**
 * The heading of every screen under (dashboard). It is the route's hood under
 * the name the pages already use; new code can use PageHood itself, which also
 * takes `tabs` and `quick`. The bell and the account come with the hood.
 */
export type PageHeaderProps = Omit<PageHoodProps, "tabs" | "quick">

export function PageHeader(props: PageHeaderProps) {
  return <PageHood {...props} />
}
