'use client'

import { MUSIC_MINISTERS_NAME, MUSIC_MINISTERS_OPTION, isMusicMinisters } from '@/lib/music-ministers'

type PapaChoice = { id: string; title?: string | null; full_name: string; program_id?: string | null }

/**
 * Who a journey is for: a Papa, or the programme's Music Ministers. The group
 * is always one choice, whether or not the programme has it yet; the form finds
 * or creates it when the journey is saved. Other programmes' groups are left
 * out, because they all carry the same name.
 */
export function PapaPicker({ id, papas, programId, value, onChange, placeholder, className }: {
  id: string
  papas: PapaChoice[]
  programId: string
  /** A Papa's id, or MUSIC_MINISTERS_OPTION. */
  value: string
  onChange: (value: string) => void
  placeholder: string
  className?: string
}) {
  const listed = papas.filter((papa) => papa.id === value || !isMusicMinisters(papa.full_name))
  return (
    <select id={id} required className={className} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{placeholder}</option>
      <option value={MUSIC_MINISTERS_OPTION} disabled={!programId && value !== MUSIC_MINISTERS_OPTION}>
        {programId ? `${MUSIC_MINISTERS_NAME} (group)` : `${MUSIC_MINISTERS_NAME} (choose the program first)`}
      </option>
      <optgroup label="Papas">
        {listed.map((papa) => (
          <option key={papa.id} value={papa.id}>
            {papa.title} {papa.full_name}
          </option>
        ))}
      </optgroup>
    </select>
  )
}
