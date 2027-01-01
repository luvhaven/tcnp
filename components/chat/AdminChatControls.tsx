'use client'

import { saveFile } from '@/lib/save-file'
import { useState } from 'react'
import { Archive, Download, Loader2, MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

interface AdminChatControlsProps {
  programId?: string | null
  papaId?: string | null
  programName?: string | null
  team?: string | null
  teamName?: string | null
  canManageAll?: boolean
  onChanged?: () => void
}

export function AdminChatControls({ programId, papaId, programName, team, teamName, canManageAll = false, onChanged }: AdminChatControlsProps) {
  const [loading, setLoading] = useState(false)
  const confirm = useConfirm()
  const contextName = programName || teamName || 'this room'
  const fetchChats = async () => {
    if ((!programId && !team) || (papaId && !programId)) throw new Error('Choose a valid room first.')
    const client = createClient()
    const rows: { id: string; created_at: string | null; content: string; sender: { full_name: string | null } | null }[] = []
    for (let offset = 0; ; offset += 500) {
      let query = client.from('chat_messages').select('id, created_at, content, sender:sender_id(full_name)').is('deleted_at', null).or('is_archived.is.null,is_archived.eq.false').order('created_at').order('id').range(offset, offset + 499)
      // A program with a team value is its Music Ministers room.
      if (team && programId) query = query.eq('team', team).eq('program_id', programId).is('papa_id', null)
      else if (team) query = query.eq('team', team).is('program_id', null).is('papa_id', null)
      else { query = query.eq('program_id', programId!).is('team', null); query = papaId ? query.eq('papa_id', papaId) : query.is('papa_id', null) }
      const { data, error } = await query
      if (error) throw error
      rows.push(...data as unknown as typeof rows)
      if (data.length < 500) break
    }
    return rows
  }
  const exportChat = async (pdf: boolean) => {
    if (loading) return
    setLoading(true)
    try {
      const rows = await fetchChats()
      if (!rows.length) { toast.info('No messages to export.'); return }
      if (pdf) {
        const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
        const doc = new jsPDF()
        doc.setFontSize(14); doc.text(doc.splitTextToSize(`Chat log: ${contextName}`, 180), 14, 16)
        autoTable(doc, { head: [['Date / time', 'Sender', 'Message']], body: rows.map(row => [row.created_at ? new Date(row.created_at).toLocaleString() : '', row.sender?.full_name || 'Officer', row.content]), startY: 35, styles: { fontSize: 10 }, columnStyles: { 0: { cellWidth: 35 }, 1: { cellWidth: 35 } } })
        await saveFile(doc.output('blob'), `chat-${(papaId || programId || team || 'room').replace(/[^a-z0-9-]/gi, '-')}-${Date.now()}.pdf`)
      } else {
        const cell = (value: unknown) => { let text = String(value ?? ''); if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`; return `"${text.replaceAll('"', '""')}"` }
        const csv = [['id', 'created_at', 'sender', 'content'], ...rows.map(row => [row.id, row.created_at, row.sender?.full_name || 'Officer', row.content])].map(row => row.map(cell).join(',')).join('\r\n')
        await saveFile(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }), `chat-${(papaId || programId || team || 'room').replace(/[^a-z0-9-]/gi, '-')}-${Date.now()}.csv`)
      }
      toast.success('Chat exported')
    } catch { toast.error('The export could not finish. Please retry.') }
    finally { setLoading(false) }
  }
  const archive = async () => {
    if (loading || (!programId && !team)) return
    if (!await confirm({ title: 'Archive room messages?', message: `Everyone loses the messages in ${contextName}. This cannot be undone in the app, so export them first if they may be needed. Other rooms are not affected.`, confirmText: 'Archive messages', variant: 'destructive' })) return
    setLoading(true)
    try {
      const response = await fetch('/api/admin/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'archive', programId, papaId, team }) })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Messages could not be archived.')
      toast.success('Room messages archived'); onChanged?.()
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Messages could not be archived.') }
    finally { setLoading(false) }
  }
  return <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" disabled={loading} aria-label="Room actions" >{loading ? <Loader2 className="animate-spin" /> : <MoreHorizontal />}</Button></DropdownMenuTrigger><DropdownMenuContent align="end" className="w-56"><DropdownMenuLabel>Room actions</DropdownMenuLabel><DropdownMenuItem onClick={() => void exportChat(false)}><Download aria-hidden="true" className="h-5 w-5" />Export CSV</DropdownMenuItem><DropdownMenuItem onClick={() => void exportChat(true)}><Download aria-hidden="true" className="h-5 w-5" />Export PDF</DropdownMenuItem>{canManageAll && <><DropdownMenuSeparator /><DropdownMenuItem className="text-destructive-text focus:text-destructive-text" onClick={() => void archive()}><Archive aria-hidden="true" className="h-5 w-5" />Archive messages</DropdownMenuItem></>}</DropdownMenuContent></DropdownMenu>
}
