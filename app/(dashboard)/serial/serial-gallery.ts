/** Originals shown at a time: each is a full-size photo or video from a camera or phone. */
export const SERIAL_PAGE = 24

/** The gallery reads this many of the newest files. */
export const SERIAL_LIMIT = 300

/** A readable name for an opened or saved original: the title, with the stored file's own type. */
export function originalFileName(asset: { title: string | null; storage_path: string }): string {
  const stored = asset.storage_path.split("/").pop() ?? "file"
  const extension = stored.includes(".") ? stored.slice(stored.lastIndexOf(".")).toLowerCase() : ""
  const title = (asset.title ?? "")
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!title) return stored
  return extension && !title.toLowerCase().endsWith(extension) ? `${title}${extension}` : title
}
