'use client'

import { useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { POLL_LIMITS, readPollDraft, type ChatPoll } from '@/lib/chat-polls'
import { Button } from '@/components/ui/button'
import { DateTimePicker } from '@/components/ui/date-time-picker'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

type Option = { key: number; text: string }
const TWO: Option[] = [{ key: 0, text: '' }, { key: 1, text: '' }]

/** The form for a new poll. Mounted only while it is open, so it always starts empty. */
export function PollComposer({ roomLabel, onClose, onCreate }: { roomLabel: string; onClose: () => void; onCreate: (poll: ChatPoll) => void }) {
  const id = useId()
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState<Option[]>(TWO)
  const [multiple, setMultiple] = useState(false)
  const [anonymous, setAnonymous] = useState(false)
  const [timed, setTimed] = useState(false)
  const [closesAt, setClosesAt] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const nextKey = useRef(2)
  const inputs = useRef(new Map<number, HTMLInputElement>())

  const type = (key: number, text: string) => {
    setProblem(null)
    setOptions(previous => {
      const changed = previous.map(option => option.key === key ? { ...option, text } : option)
      // Writing in the last box opens the next one.
      return changed.at(-1)?.text.trim() && changed.length < POLL_LIMITS.maxOptions ? [...changed, { key: nextKey.current++, text: '' }] : changed
    })
  }
  const remove = (index: number) => {
    setProblem(null)
    setOptions(previous => previous.length > POLL_LIMITS.minOptions ? previous.filter((_, place) => place !== index) : previous)
    const neighbour = options[index + 1] ?? options[index - 1]
    if (neighbour) inputs.current.get(neighbour.key)?.focus()
  }
  const create = () => {
    const read = readPollDraft({ question, options: options.map(option => option.text), multiple, anonymous, closesAt: timed ? closesAt : null })
    if ('problem' in read) { setProblem(read.problem); return }
    onCreate(read.poll)
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }} dirty={Boolean(question.trim() || options.some(option => option.text.trim()))}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New poll</DialogTitle>
          <DialogDescription>Everyone in {roomLabel} can vote.</DialogDescription>
        </DialogHeader>
        <form className="mt-4 space-y-5" onSubmit={event => { event.preventDefault(); create() }}>
          <div className="space-y-2">
            <Label htmlFor={`${id}-question`}>Question</Label>
            <Textarea id={`${id}-question`} value={question} maxLength={POLL_LIMITS.question} rows={2} className="min-h-[4.25rem] resize-none" placeholder="Ask a question" onChange={event => { setQuestion(event.target.value); setProblem(null) }} />
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Options</legend>
            {options.map((option, index) => (
              <div key={option.key} className="flex items-center gap-1">
                <Input ref={element => { if (element) inputs.current.set(option.key, element); else inputs.current.delete(option.key) }}
                  aria-label={`Option ${index + 1}`} value={option.text} maxLength={POLL_LIMITS.option} className="h-11" enterKeyHint="next" placeholder={index < POLL_LIMITS.minOptions ? `Option ${index + 1}` : 'Add another option'}
                  onChange={event => type(option.key, event.target.value)}
                  onKeyDown={event => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                    event.preventDefault()
                    const following = options[index + 1]
                    if (following) inputs.current.get(following.key)?.focus()
                  }} />
                {options.length > POLL_LIMITS.minOptions && option.text !== '' && <button type="button" aria-label={`Remove option ${index + 1}`} onClick={() => remove(index)} className="flex h-11 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><X aria-hidden="true" className="h-4 w-4" /></button>}
              </div>
            ))}
          </fieldset>
          <div className="divide-y rounded-xl border">
            {([
              ['multiple', 'Allow more than one answer', null, multiple, setMultiple],
              ['anonymous', 'Anonymous votes', 'Nobody in the chat sees who chose what.', anonymous, setAnonymous],
              ['timed', 'Set a closing time', null, timed, setTimed],
            ] as const).map(([key, label, detail, on, change]) => (
              <div key={key} className="flex min-h-12 items-center justify-between gap-4 px-3 py-2">
                <Label htmlFor={`${id}-${key}`} className="flex-1 cursor-pointer font-normal leading-snug">{label}{detail && <span id={`${id}-${key}-detail`} className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>}</Label>
                <Switch id={`${id}-${key}`} aria-describedby={detail ? `${id}-${key}-detail` : undefined} checked={on} onCheckedChange={value => { change(value); setProblem(null) }} />
              </div>
            ))}
            {timed && <div className="space-y-2 p-3"><Label htmlFor={`${id}-closes`}>Closes</Label><DateTimePicker id={`${id}-closes`} value={closesAt} minDate={new Date()} onChange={value => { setClosesAt(value); setProblem(null) }} /></div>}
          </div>
          {problem && <p role="alert" className="text-sm font-medium text-destructive">{problem}</p>}
          <DialogFooter className="gap-2">
            <DialogClose className="h-11">Cancel</DialogClose>
            <Button type="submit" className="h-11">Send poll</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
