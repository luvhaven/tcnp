import * as React from 'react'
import { Check, CircleDashed, CloudOff, Eye } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Times are ready to show ("18:34"), as `receiptTime` in lib/journey-report.ts writes them. */
interface ReceiptBase {
  /** When the server took it. Left out or null while it waits on this phone. */
  serverTime?: string | null
  className?: string
}

export interface CallSignReceiptProps extends ReceiptBase {
  kind?: 'call_sign'
}

export interface BrokenArrowReceiptProps extends ReceiptBase {
  kind: 'broken_arrow'
  /** When it was sent, or saved, on this phone. */
  phoneTime?: string | null
  /** The server has opened an incident for it. */
  incidentOpened?: boolean
  /** Command's recorded acknowledgement, and only that. Null until there is one. */
  acknowledged?: { by?: string | null; time?: string | null } | null
}

/**
 * How far a report has got: on this phone, the server, Command, always in that
 * order. An ordinary call sign ends in an eye, meaning Command can see it. The
 * app stores no acknowledgement for one, so its type has nowhere to put one and
 * it can never show a tick there. Only Broken Arrow is acknowledged.
 */
export type ReceiptProps = CallSignReceiptProps | BrokenArrowReceiptProps

const LABEL = 'Where this report has got to'

export function Receipt(props: ReceiptProps) {
  return props.kind === 'broken_arrow' ? <BrokenArrowReceipt {...props} /> : <CallSignReceipt {...props} />
}

function CallSignReceipt({ serverTime, className }: CallSignReceiptProps) {
  const icon = 'h-[17px] w-[17px] shrink-0'
  const item = 'flex items-center gap-[5px] whitespace-nowrap'
  return (
    <div role="status" className={className}>
      <ol aria-label={LABEL} className="flex flex-wrap gap-x-3.5 gap-y-0.5 text-[0.875rem] font-semibold leading-5 tracking-[-0.005em] tabular-nums">
        <li className={item}>
          <Check className={cn(icon, 'text-success-text')} strokeWidth={2.4} aria-hidden="true" />
          <span>On this phone<span className="sr-only">: saved</span></span>
        </li>
        {serverTime ? (
          <>
            <li className={item}>
              <Check className={cn(icon, 'text-success-text')} strokeWidth={2.4} aria-hidden="true" />
              <span>Server {serverTime}<span className="sr-only">: received</span></span>
            </li>
            <li className={item}>
              <Eye className={cn(icon, 'text-success-text')} strokeWidth={2.4} aria-hidden="true" />
              <span>Command<span className="sr-only">: can see it</span></span>
            </li>
          </>
        ) : (
          <>
            <li className={cn(item, 'text-muted-foreground')}>
              <CloudOff className={cn(icon, 'text-warning-text')} strokeWidth={2.4} aria-hidden="true" />
              <span>Server: waiting</span>
            </li>
            <li className={cn(item, 'text-muted-foreground')}>
              <CircleDashed className={cn(icon, 'text-warning-text')} strokeWidth={2.4} aria-hidden="true" />
              <span>Command<span className="sr-only">: cannot see it yet</span></span>
            </li>
          </>
        )}
      </ol>
    </div>
  )
}

/** A white disc with a red tick, or an empty white ring. For the red surface only. */
function Mark({ done, className }: { done: boolean; className?: string }) {
  return done ? (
    <span aria-hidden="true" className={cn('flex shrink-0 items-center justify-center rounded-full bg-destructive-foreground text-destructive-deep', className)}>
      <Check className="h-[68%] w-[68%]" strokeWidth={3.4} />
    </span>
  ) : (
    <span aria-hidden="true" className={cn('shrink-0 rounded-full border-[3px] border-destructive-foreground', className)} />
  )
}

function BrokenArrowReceipt({ phoneTime, serverTime, incidentOpened = false, acknowledged, className }: BrokenArrowReceiptProps) {
  // An open incident or an acknowledgement proves the server has it, even where its time is missing.
  const received = Boolean(serverTime || incidentOpened || acknowledged)
  const steps = [
    { key: 'phone', done: true, title: 'On this phone', detail: phoneTime || 'Saved' },
    received
      ? { key: 'server', done: true, title: 'Server', detail: `${serverTime || 'Received'}${incidentOpened ? ', incident opened' : ''}` }
      : { key: 'server', done: false, title: 'Server: waiting', detail: 'Not sent yet. It sends when you are connected' },
    acknowledged
      ? { key: 'command', done: true, title: `Command${acknowledged.time ? ` ${acknowledged.time}` : ''}`, detail: acknowledged.by ? `Acknowledged by ${acknowledged.by}` : 'Acknowledged' }
      : { key: 'command', done: false, title: 'Command: not yet', detail: received ? 'If you hear nothing, call Command' : 'Call Command now' },
  ]
  return (
    <div role="status" className={className}>
      <ol aria-label={LABEL} className="tabular-nums">
        {steps.map((step, index) => (
          <li key={step.key} className={cn('relative flex gap-3', index < 2 && 'pb-[13px] [@media(max-height:749px)]:pb-[9px]')}>
            {index < 2 && step.done && (
              <span aria-hidden="true" className="absolute bottom-[-2px] left-[9.5px] top-[22px] w-[3px] rounded-[2px] bg-destructive-foreground" />
            )}
            <Mark done={step.done} className="h-[22px] w-[22px]" />
            <span className="min-w-0">
              <span className="block text-[1rem] font-bold leading-[1.375rem]">{step.title}</span>
              <span className="block break-words text-[0.9375rem] leading-5">{step.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

export interface EmergencyTrailProps {
  /** When Broken Arrow was reported. */
  reportedTime?: string | null
  /**
   * When the alerts went out, and to how many. Leave it out unless the app has
   * the record: the step is then left out too, as it is when they reached nobody.
   */
  alerts?: { time?: string | null; count?: number | null } | null
  acknowledged?: { by?: string | null; time?: string | null } | null
  className?: string
}

/** The same three questions as Command sees them, in one row, on the red band. */
export function EmergencyTrail({ reportedTime, alerts, acknowledged, className }: EmergencyTrailProps) {
  const wide = (text: string) => <span className="hidden xl:inline">{text}</span>
  const steps = [
    { key: 'reported', done: true, text: <>Reported{reportedTime && wide(` ${reportedTime}`)}</> },
    ...(alerts && alerts.count !== 0 ? [{
      key: 'alerts', done: true,
      text: <>Alerts sent{alerts.time && wide(` ${alerts.time}`)}{alerts.count ? wide(`, to ${alerts.count} ${alerts.count === 1 ? 'leader' : 'leaders'}`) : null}</>,
    }] : []),
    acknowledged
      ? { key: 'command', done: true, text: <>Acknowledged{acknowledged.by ? ` by ${acknowledged.by}` : ''}{acknowledged.time && wide(`, ${acknowledged.time}`)}</> }
      : { key: 'command', done: false, text: <><span className="xl:hidden">Command: not yet</span>{wide('Waiting for Command')}</> },
  ]
  return (
    <ol
      aria-label="What has happened since"
      className={cn('flex flex-wrap justify-between gap-x-2 gap-y-1.5 text-[0.875rem] font-bold leading-5 tracking-[-0.01em] tabular-nums xl:justify-start xl:gap-x-0 xl:text-[0.9375rem] xl:tracking-normal', className)}
    >
      {steps.map((step, index) => (
        <li key={step.key} className="flex min-w-0 items-center gap-[5px] xl:gap-[9px]">
          {index > 0 && <span aria-hidden="true" className="ml-3 mr-0.5 hidden h-[3px] w-[72px] rounded-[2px] bg-destructive-foreground xl:block" />}
          <Mark done={step.done} className="h-[18px] w-[18px] xl:h-[22px] xl:w-[22px]" />
          <span>{step.text}</span>
        </li>
      ))}
    </ol>
  )
}
