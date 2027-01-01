/** What other officers wrote, folded under the department or caterer it is about. */
export function Comments({ items, open = false }: { items: { key: string; rating: number; comment: string }[]; open?: boolean }) {
  if (items.length === 0) return null
  return (
    <details open={open} className="mt-1">
      <summary className="flex min-h-11 cursor-pointer items-center text-caption font-semibold text-muted-foreground">What officers said ({items.length})</summary>
      <ul className="space-y-2 pb-1">
        {items.map((item) => (
          <li key={item.key} className="break-words rounded-lg bg-muted px-3 py-2 text-body"><span className="font-bold tabular-nums">{item.rating} of 5.</span> {item.comment}</li>
        ))}
      </ul>
    </details>
  )
}
