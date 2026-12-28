'use client'

import { saveFile, saveFileError } from '@/lib/save-file'
import { createClient } from '@/lib/supabase/client'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { notifyError, UserFacingError } from '@/lib/notify'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { isCommandAuthority } from '@/lib/unit-access'

type ProgramExportProps = {
  programId: string
  programName: string
}

/**
 * A programme export bypasses RLS (it holds every journey, incident and chat
 * message), so export_program_data only runs for is_admin(): platform admins
 * and Command. Everyone else never sees the button. Papa rows in the export
 * carry no phone, email or passport.
 */
export function canExportProgram(user: { role?: string | null; has_admin_access?: boolean | null } | null | undefined): boolean {
  return Boolean(user) && isCommandAuthority(user?.role, user?.has_admin_access)
}

/** A plain negative or positive decimal, e.g. a longitude like -73.77. */
const PLAIN_NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/

/**
 * Quotes a CSV cell and defuses spreadsheet formulas: a text value that
 * starts (after any spaces) with =, +, -, @, or that starts with a tab or
 * carriage return, gets a leading apostrophe. Numbers, and text that is a
 * plain number such as a negative coordinate, stay numbers.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number' || typeof value === 'bigint') return `"${String(value)}"`
  let text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  const risky = /^[\t\r]/.test(text) || /^\s*[=+\-@]/.test(text)
  if (risky && !PLAIN_NUMBER.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

const CSV_TABLES = {
  papas: 'Papas', journeys: 'Journeys', incidents: 'Incidents', chat_messages: 'Chat', cheetahs: 'Cheetahs',
  theatres: 'Theatres', nests: 'Nests', eagle_squares: 'Eagle_Squares', flight_tracking: 'Flight_Tracking',
  equipment: 'Equipment', equipment_logs: 'Equipment_Logs', staff_assignments: 'Staff_Assignments',
} as const

/** The files of one export: everything as JSON, and a CSV for each table that has rows. */
export function programExportFiles(data: Record<string, any>): Record<string, string> {
  const files: Record<string, string> = { 'Programme.json': JSON.stringify(data, null, 2) }
  for (const [key, name] of Object.entries(CSV_TABLES)) {
    const rows = data[key]
    if (!Array.isArray(rows) || rows.length === 0) continue
    const headers = Object.keys(rows[0])
    files[`${name}.csv`] = [headers.join(','), ...rows.map(row => headers.map(header => csvCell(row[header])).join(','))].join('\n')
  }
  return files
}

/** Exports under way. The menu item is gone once the menu closes, so it cannot remember. */
const running = new Set<string>()

/** The export, as one entry of a programme's menu. */
export default function ProgramExport({ programId, programName }: ProgramExportProps) {
  const { data: currentUser } = useCurrentUser()
  if (!canExportProgram(currentUser)) return null

  const handleExport = async () => {
    if (running.has(programId)) return
    running.add(programId)
    const progress = toast.loading(`Exporting ${programName}…`)
    try {
      const supabase = createClient()
      const { data, error } = await supabase.rpc('export_program_data', { program_uuid: programId })
      if (error) throw error
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new UserFacingError('The export came back empty. Try again.')

      // One file. A dozen downloads in a row were blocked by browsers, and the
      // ones that failed were still reported as exported.
      const files = programExportFiles(data as Record<string, any>)
      const { strToU8, zipSync } = await import('fflate')
      const zip = zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)])))
      const day = new Date().toISOString().split('T')[0]
      await saveFile(new Blob([zip as BlobPart], { type: 'application/zip' }), `${programName.trim().replace(/[^\p{L}\p{N}]+/gu, '_')}_export_${day}.zip`)
        .catch(error => { throw new UserFacingError(saveFileError(error)) })

      // Recorded once the officer has the file, with the row counts only: the
      // whole export used to be sent back up first, and on a weak connection
      // that alone stopped the download.
      const rows = Object.fromEntries(Object.entries(data).filter(([, value]) => Array.isArray(value)).map(([key, value]) => [key, (value as unknown[]).length]))
      const { error: recordError } = await supabase
        .from('program_exports')
        .insert([{ program_id: programId, exported_by: currentUser!.id, export_data: { rows }, status: 'completed' }])
      if (recordError) {
        console.error('Programme export could not be recorded:', recordError)
        toast.warning(`${programName} was exported, but the export could not be recorded.`)
      } else toast.success(`${programName} exported`)
    } catch (error) {
      notifyError(error, 'We could not export this programme')
    } finally {
      toast.dismiss(progress)
      running.delete(programId)
    }
  }

  return (
    <DropdownMenuItem onSelect={() => { void handleExport() }}>
      <Download className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
      Export programme
    </DropdownMenuItem>
  )
}
