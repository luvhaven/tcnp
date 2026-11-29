import { UtensilsCrossed } from 'lucide-react'
import { PhoneMockup } from '@/components/landing/PhoneMockup'

/**
 * The whole app at a glance for the hero: the desktop operations view with
 * the phone app beside it. Drawn in code, like PhoneMockup, so it stays sharp
 * and never shows a real officer, guest or programme. This is a public page:
 * units go by what they do, never by codename.
 */
const SIDEBAR: [string, string[]][] = [
  ['Overview', ['Dashboard', 'My Operations', 'Operations']],
  ['Planning', ['Programmes', 'Guests', 'Movements']],
  ['Units', ['Airport', 'Transport', 'Venues', 'Rooms', 'Meals']],
  ['Live', ['Chat', 'Incidents']],
]

const READINESS: [string, string, number][] = [
  ['Airport', '3 of 4 flights landed', 75],
  ['Transport', '8 of 8 vehicles checked', 100],
  ['Venues', 'Seat plan published', 100],
  ['Rooms', '11 of 12 rooms ready', 92],
  ['Meals', 'Menu of the day set', 100],
]

export function PlatformMockup({ className = '' }: { className?: string }) {
  return (
    <div className={`relative ${className}`} aria-hidden="true">
      <div className="absolute -inset-16 -z-10 rounded-full bg-[radial-gradient(closest-side,rgba(242,101,34,0.35),transparent)] blur-3xl" />

      {/* Desktop window */}
      <div className="landing-window relative w-full overflow-hidden rounded-2xl border border-white/15 bg-[#0a0e16]/95 shadow-[0_60px_140px_-40px_rgba(0,0,0,0.95),inset_0_0_0_1px_rgba(255,255,255,0.05)] backdrop-blur-xl">
        <div className="flex items-center gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
          <span className="mx-auto rounded-md bg-white/[0.06] px-3 py-0.5 text-[10px] font-medium text-white/50">TCNP Central · Operations</span>
        </div>

        <div className="grid sm:grid-cols-[112px_1fr]">
          {/* Sidebar */}
          <div className="hidden border-r border-white/10 bg-white/[0.02] px-2.5 py-3 sm:block">
            {SIDEBAR.map(([section, items]) => (
              <div key={section} className="mb-3">
                <p className="px-2 text-[8px] font-semibold uppercase tracking-[0.18em] text-white/30">{section}</p>
                <ul className="mt-1 space-y-0.5">
                  {items.map(item => (
                    <li key={item} className={`rounded-md px-2 py-1 text-[10px] font-medium ${item === 'Operations' ? 'bg-[#f26522]/20 text-[#ffb347]' : 'text-white/55'}`}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* Main */}
          <div className="min-w-0 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-[#ffb347]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#ffb347]" />Programme live
                </p>
                <p className="mt-1 truncate text-sm font-bold text-white">Annual Conference · Day 2</p>
              </div>
              <div className="flex shrink-0 items-center">
                {['bg-[#f26522]', 'bg-[#ff8a3d]', 'bg-white/40', 'bg-white/20'].map((tone, index) => (
                  <span key={tone} className={`-ml-1.5 h-6 w-6 rounded-full border-2 border-[#0a0e16] ${tone}`} style={{ zIndex: 4 - index }} />
                ))}
                <span className="ml-2 text-[10px] font-semibold text-white/60">42 on duty</span>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {[['Movements', '6', 'active'], ['Guests', '4', 'hosted'], ['Incidents', '0', 'open']].map(([label, value, note]) => (
                <div key={label} className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5">
                  <p className="text-[9px] font-medium text-white/45">{label}</p>
                  <p className="mt-0.5 text-lg font-extrabold leading-none text-white">{value}<span className="ml-1 text-[9px] font-medium text-white/40">{note}</span></p>
                </div>
              ))}
            </div>

            <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-white/40">Unit readiness</p>
              <ul className="mt-2 space-y-2">
                {READINESS.map(([unit, status, percent]) => (
                  <li key={unit} className="grid grid-cols-[58px_1fr_auto] items-center gap-2">
                    <span className="text-[10px] font-semibold text-white/85">{unit}</span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                      <span className="landing-bar block h-full rounded-full bg-gradient-to-r from-[#f26522] to-[#ffb347]" style={{ width: `${percent}%` }} />
                    </span>
                    <span className="w-[118px] truncate text-right text-[9px] text-white/50">{status}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* The phone app, overlapping the window */}
      <div className="pointer-events-none absolute -bottom-24 -left-14 hidden origin-bottom-left scale-[0.58] sm:block xl:-left-20">
        <PhoneMockup />
      </div>

      {/* Live notifications */}
      <div className="landing-chip absolute -right-3 -top-6 hidden items-center gap-2.5 rounded-2xl border border-white/15 bg-[#111827]/90 py-2 pl-2 pr-4 shadow-2xl backdrop-blur-xl sm:flex">
        <span className="grid h-8 w-8 place-items-center rounded-xl bg-white/10 text-[#ffb347]"><UtensilsCrossed className="h-4 w-4" /></span>
        <span><span className="block text-[11px] font-bold text-white">Food is ready</span><span className="block text-[10px] text-white/55">Welfare · just now</span></span>
      </div>
      <div className="landing-chip landing-chip-2 absolute -bottom-8 right-6 hidden items-center gap-2.5 rounded-2xl border border-white/15 bg-[#111827]/90 py-2 pl-2 pr-4 shadow-2xl backdrop-blur-xl sm:flex">
        <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#f26522] text-[11px] font-extrabold text-white">38</span>
        <span><span className="block text-[11px] font-bold text-white">Availability request</span><span className="block text-[10px] text-white/55">38 officers available</span></span>
      </div>
    </div>
  )
}
