'use client'

import { Suspense, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import {
  BookOpen, Search, MapPin, MessageCircle, Shield, Bell, ChevronRight,
  BarChart2, Navigation, Smartphone, HelpCircle, Home, Users,
} from 'lucide-react'

const sections = [
  {
    id: 'on-duty',
    icon: Navigation,
    color: 'text-primary',
    bg: 'bg-primary/10',
    title: 'On duty today',
    badge: 'Start here',
    content: [
      {
        heading: 'Before the trip',
        body: '1. Open **My Operations**. Your journey, your Papa and your Cheetah are there\n2. Work through the **Pre-op checklists**\n3. Turn on **Location sharing** in your **Profile**, so Command can see where you are\n\nNo journey yet? It appears in My Operations as soon as one is assigned to you.',
      },
      {
        heading: 'During the trip',
        body: 'Send a call sign from **My Operations** as each part happens, for example **First Course** when you leave the Nest and **Chapman** at the Theatre gate. Command follows the trip from what you send.\n\nFor a major incident, send **Broken Arrow**. It sounds the alarm for everyone.',
      },
      {
        heading: 'After the trip',
        body: 'Complete duty only when you have seen Papa settled at the Nest, or board his flight. Then rate the driver. When the last trip for your Papa is done, My Operations asks for your **post-op report**.',
      },
      {
        heading: 'No signal',
        body: 'A report you send without a connection is saved on your phone. It waits in **Submission Outbox** and is sent when you are back online. Open it to check that nothing is still waiting.',
      },
    ],
  },
  {
    id: 'overview',
    icon: BookOpen,
    color: 'text-info',
    bg: 'bg-info/10',
    title: 'Platform Overview',
    badge: 'Basics',
    content: [
      {
        heading: 'What is TCNP?',
        body: 'The Covenant Nation Protocol (TCNP) is where protocol officers plan and run each Papa’s visit. It keeps the Papas (principals), Cheetahs (vehicles), Duty Officers and every journey in one place, up to date for everyone.',
      },
      {
        heading: 'Core Concepts',
        body: '• **Papa** — The principal being protected\n• **Cheetah** — An assigned vehicle with a call sign\n• **Delta Oscar (DO)** — Duty Officer assigned to a journey\n• **Call Sign** — The live status code for a journey phase (e.g. Chapman means arrival at the Theatre gate)\n• **Broken Arrow** — A major incident declaration that triggers a system-wide alert',
      },
      {
        heading: 'Who Can Do What',
        body: '**Super Admin / Admin / Captain / Vice Captain** → full system access\n**Command (Head of Command, Head of Operations, Command)** → command-level decisions, and every unit page\n**HOP of a programme** → that programme only, while it is in planning or active: its details, schedule, officers, journeys and duty teams. An administrator chooses the HOP when creating or editing the programme\n**Delta Oscar** → the journeys you are assigned to, and their call signs\n**Unit members** → your unit\'s pages, from your unit membership. A unit head or sub-lead runs the unit\n\nYour Oscar is a label that names your unit. Access comes from your role and your unit membership, not from the Oscar.',
      },
      {
        heading: 'Make the text bigger or smaller',
        body: 'Tap your photo at the top of the screen, then **Text size**. Tap the large **A** for bigger text or the small **A** for smaller. The whole app changes at once, and the choice is saved on that device.',
      },
    ],
  },
  {
    id: 'journeys',
    icon: Navigation,
    color: 'text-success',
    bg: 'bg-success/10',
    title: 'Journey Management',
    badge: 'Core Feature',
    content: [
      {
        heading: 'Creating a Journey',
        body: '1. Open **Journeys** in the sidebar\n2. Click **Create Journey**\n3. Choose the programme, then where the trip starts and ends\n4. Choose the Papa, the Cheetah and the Duty Officers\n5. Set the ETD (departure) and ETA (arrival). You can change them later\n6. Add notes if needed, then click **Create Journey**',
      },
      {
        heading: 'Call Signs',
        body: 'Call signs indicate the live phase of a journey:\n• **Vanguard** — Duty Officer is at Eagle Square, waiting for the Principal’s flight to land\n• **First Course** — Departure from Nest to Theatre\n• **Cocktail** — Principal in transit\n• **Blue Cocktail** — In transit, mild traffic\n• **Red Cocktail** — In transit, heavy traffic\n• **Re-order** — Route change\n• **Chapman** — Arrival at Theatre gate\n• **Arrived** — Reached the destination of this trip (the Nest, the Theatre or Eagle Square)\n• **Dessert** — Departure from Theatre to Nest\n• **Broken Arrow** — Distress call for a major incident while transporting the Principal — triggers a system-wide alert\n\n**Vanguard** and **Arrived** say where the Duty Officer is. They do not move the journey to a new phase, and the Duty Officer can take them back.\n\nA journey starts as **Planned** and ends as **Completed** or **Cancelled**.',
      },
      {
        heading: 'Updating Call Signs',
        body: 'Duty Officers and admins can update call signs from the **Ops Monitor** page. Click the call sign badge on any active journey row, select the new status, and confirm. A chime sound plays on successful update.',
      },
      {
        heading: 'DO responsibility through completion',
        body: 'The DO remains with their Papa at the theatre, throughout the engagement, and during the return escort. After Papa finishes on stage, record the return to the Nest or Eagle Square in **My Operations**. Complete duty only after personally confirming that Papa is settled at the Nest, or has boarded his flight. The plane does not have to take off first. Theatre arrival is a checkpoint, not the end of the DO assignment.',
      },
      {
        heading: 'Several journeys for one Papa',
        body: 'Create one journey for each trip: Eagle Square to the Nest, the Nest to the Theatre and back, and so on. The DO finishes each journey and rates its driver.\n\nWhen Papa boards at Eagle Square, the DO says which it is:\n• **His sessions are over** — his operation has ended, and the DO’s post-op report opens\n• **For another city, still with us** — the report waits, and you create his next journey\n\nThe post-op report also waits while any other journey for the same Papa is planned or under way. For a Papa who does not fly, it opens when the programme ends.',
      },
      {
        heading: 'Music Ministers',
        body: 'Add each music minister like any other Papa: open **Papas**, choose **Add Papa**, and tick **Music minister**. His journeys, duty officers, driver ratings and post-op report work the same way.\n\nHe is not a speaker, so the form leaves out slides, the clicker, stage props, presentation style and topics. It keeps the mic, water, towels and special requirements under **Stage**, and the days and times he ministers under **Ministration**. Echo and Victor see the same shorter briefing, his DO is not asked for a presentation, and he is not offered as a speaker in the programme schedule. Anything filled in before is kept and returns if you clear **Music minister**.\n\nThe other difference is the chat. All the music ministers of a programme share one chat, named **Music Ministers**, under that programme. It appears by itself with the first of them, and their duty officers join automatically. They have no Papa rooms of their own.\n\nTicking or clearing **Music minister** later moves him in or out. If he had a Papa room, it closes while he is a music minister; its messages are kept.',
      },
      {
        heading: 'Setting ETA / ETD',
        body: 'In the Ops Monitor, click the **Set Times** or **Edit Times** button on any journey row. A dialog appears with datetime pickers for both ETA (Estimated Arrival) and ETD (Estimated Departure). Only admins and assigned DOs can edit times.',
      },
    ],
  },
  {
    id: 'ops-monitor',
    icon: BarChart2,
    color: 'text-primary',
    bg: 'bg-primary/10',
    title: 'Operations Monitor',
    badge: 'Key Screen',
    content: [
      {
        heading: 'What You See',
        body: 'The Ops Monitor shows every journey that is not completed or cancelled. Each row shows: Papa name, vehicle call sign, assigned DO, current call sign status, and action buttons.',
      },
      {
        heading: 'Live updates',
        body: 'When anyone updates a journey, its row flashes and changes by itself. You do not need to refresh the page.',
      },
      {
        heading: 'Broken Arrow Response',
        body: 'When a journey reports **Broken Arrow**, a full-screen red alert opens on every phone and computer using TCNP, with an alarm sound and vibration.\n\n• **Acknowledge for Command** — for Command only. It records that Command has the incident and stops the alarm for everyone\n• **Close alarm** — for everyone. It closes the alarm on your own device only. It does not tell anyone that the incident is being handled',
      },
      {
        heading: 'Access Control',
        body: 'Only Delta Oscars assigned to a specific journey, and admins/captains, can update call signs. Super Admin and Dev Admin can work on every journey.',
      },
    ],
  },
  {
    id: 'live-tracking',
    icon: MapPin,
    color: 'text-destructive',
    bg: 'bg-destructive/10',
    title: 'Live Tracking',
    badge: 'GPS',
    content: [
      {
        heading: 'Location Sharing',
        body: 'Location sharing is **off** until you turn it on. Open **Profile** (or **Settings**) and switch on **Location sharing**. Your browser then asks for location permission: allow it.\n\nWhile sharing is on and the app is open, your position is sent as you move and you appear on the Live Tracking map. Turn the switch off at any time: tracking stops and your pin is hidden. The choice is saved on each device separately, so turn it on again on a new phone or browser.',
      },
      {
        heading: 'Who Sees the Map',
        body: 'The Live Tracking map is for admins and Command. Each officer shows as **Active** (updated in the last 2 minutes), **Stale** (2 to 10 minutes) or **Offline** (more than 10 minutes). Select an officer to see their role, last update and, where the device reports them, speed and battery.',
      },
      {
        heading: 'Filters',
        body: 'Use the filters to search by name, Oscar or role, pick a role, and show Active, Stale or Offline officers. Close the list for a full-screen map.',
      },
      {
        heading: 'iPhone and iPad',
        body: 'Location sharing works on iPhone and iPad (iOS 16 and later). Safari asks for permission when you turn sharing on. If you said no before, allow location for this site in **Settings → Safari → Location** (choose "While Using the App" or "Ask"), then turn sharing on again.',
      },
    ],
  },
  {
    id: 'chat',
    icon: MessageCircle,
    color: 'text-primary',
    bg: 'bg-primary/10',
    title: 'Chat',
    badge: 'Communications',
    content: [
      {
        heading: 'Choosing a Room',
        body: 'The Chat page lists every chat you can open. The programme\'s main chat stands at the top, then the chats that mention you, then the other unread ones. Search, or use the filters, to narrow the list.\n• **Programmes**: the **Programme chat** (active officers assigned to the programme join automatically), a **Papa room** (his duty officers join automatically), or **Music Ministers** (one room for all the music ministers of the programme)\n• **Teams**: your team\'s room\n\nExecutives and admins can open every room, and so can each unit\'s Team Lead and Sub-Team Leads. When a programme is completed, its chats leave the page; no message is deleted. The room you pick stays in the address, so a refresh or a shared link opens the same room.',
      },
      {
        heading: 'Mentions',
        body: '• Type **@Name** to mention someone — they receive a notification\n• Type **@@Name** to send a **restricted message** — only the mentioned members, executives and admins can read it. Choose each @@ recipient from the suggestions before sending\n• Editing a message keeps its original audience; send a new message to change who can read it',
      },
      {
        heading: 'Pinned Messages',
        body: 'Admins, the Head of Command, HOPs and executives can pin a message for everyone in the chat: tap the message, then the pin. A chat keeps up to three pins, in a bar under its name; a fourth takes the place of the oldest.\n• **Tap the bar** to go to the message. With several pins, tap again for the next one\n• **Unpin** with the button at the end of the bar\n• Restricted messages cannot be pinned',
      },
      {
        heading: 'Search Messages',
        body: 'Tap the magnifying glass at the top of the chat to filter by keyword. It searches only the messages loaded so far: if nothing matches, load earlier messages to search further back. Clear the search to see all messages again.',
      },
      {
        heading: 'Load Earlier Messages',
        body: 'The chat loads the most recent 50 messages. Tap **Load earlier messages** at the top of the list to load the previous 50. Repeat to go further back.',
      },
      {
        heading: 'Message Actions',
        body: '• On a phone, **tap a message** or hold your finger on it to show its actions; on a computer, hover over it\n• **Reply** — answer a specific message; on a phone you can also slide the message to the right. Tap the quoted words to go back to it\n• **Copy** — on a phone, copies the words of the message\n• **Edit** — you can edit your own messages within 3 minutes of sending\n• **Delete** — removes the message from view\n• **React** — add an emoji reaction\n• **Read receipts** — a double tick shows the message has been seen',
      },
      {
        heading: 'Presence & Typing',
        body: 'Green dot indicators show who is currently online. When someone is typing, an animated "..." indicator appears at the bottom of the chat.',
      },
    ],
  },
  {
    id: 'notifications',
    icon: Bell,
    color: 'text-warning',
    bg: 'bg-warning/10',
    title: 'Notifications',
    badge: 'Alerts',
    content: [
      {
        heading: 'Notification Types',
        body: '• **Info** — general updates and system messages\n• **Alert** — journey status changes, location loss\n• **Broken Arrow** — emergency, shown in the Emergency filter tab with red highlight',
      },
      {
        heading: 'Notification Bell',
        body: 'Click the bell icon in the top-right header to open the notification panel. Unread count is shown as an orange badge. Use the tabs to filter by All / Unread / Emergency.',
      },
      {
        heading: 'Mark as Read',
        body: 'Click **Mark all read** in the panel header to clear all unread badges at once. Remove one notification with its bin button, or all of them with **Dismiss all** at the bottom of the panel.',
      },
    ],
  },
  {
    id: 'units',
    icon: Users,
    color: 'text-primary',
    bg: 'bg-primary/10',
    title: 'Unit Pages',
    badge: 'Units',
    content: [
      {
        heading: 'Which unit pages you see',
        body: 'You see the pages of the units you are a member of. Admins and Command see every unit. Your unit head (or an admin) adds you to a unit; ask them if a page you need is missing.',
      },
      {
        heading: 'Tasks tab',
        body: 'Every unit page has a **Tasks** tab. The unit head or a sub-lead adds tasks for a programme, gives each one an owner and a deadline, and edits them. If a task is yours, mark it in progress or done. You get a notification when a task is given to you and a reminder before it is due. All your tasks across units also appear in **My Operations**.',
      },
      {
        heading: 'Sub-Team Leads',
        body: 'Every unit can have Sub-Team Leads, who help the Team Lead run it. Open the unit\'s **Programme team** tab (the Den shows its team on the overview) and choose **Make sub-lead** beside a member, or **Remove sub-lead** to change them back. The Team Lead chooses and removes for their own unit. Admins and the Head of Command can do both in any unit; a choice they made is marked **Set by leadership**, and when they remove someone the Team Lead cannot appoint that officer again. The HOP of a programme being planned or running can also remove a Sub-Team Lead: on **Programmes**, open the programme\'s menu and choose **Sub-Team Leads**.\n\nTeam Leads and Sub-Team Leads are added automatically to every programme being planned or running, and to every chat group.',
      },
      {
        heading: 'Programme team tab',
        body: 'The **Programme team** tab lists the unit\'s members for the chosen programme and shows who is working on it. To do programme work in a unit, you must be active on the programme. The head and sub-leads work by right; other members need the head (or Command) to add them to the team.',
      },
    ],
  },
  {
    id: 'den',
    icon: Home,
    color: 'text-primary',
    bg: 'bg-primary/10',
    title: 'November (Den)',
    badge: 'Unit',
    content: [
      {
        heading: 'Choose the programme first',
        body: 'Open **November (Den)** and pick the programme in the **Programme** box beside the title. The plan, tasks, roster and reports then show that programme.',
      },
      {
        heading: 'Papas & needs',
        body: 'The **Papas & needs** tab lists every Papa on the programme with his food, water, face towel and special needs, and adds up how many people to cater for. The Team Lead, the Sub-Team Leads and the Den members on that programme can see it. Open a Papa to read his record or add a note; leads and members with floor access can also correct his needs.',
      },
      {
        heading: 'Tasks & Checklists',
        body: 'Your Den tasks and shifts also appear under **My Den work** on the Dashboard. Mark a task done there or on the **Tasks & Checklists** tab.',
      },
      {
        heading: 'Roster check-in',
        body: 'On the **Roster** tab (or the Dashboard), check in from two hours before your shift until it ends, and check out when you leave.',
      },
      {
        heading: 'Reports',
        body: 'Write field reports on the **Reports** tab. After the programme, the post-operation report is submitted and filed in the repository so the next team can learn from it.',
      },
    ],
  },
  {
    id: 'pwa',
    icon: Smartphone,
    color: 'text-primary',
    bg: 'bg-primary/10',
    title: 'Install as an app',
    badge: 'Mobile',
    content: [
      {
        heading: 'Android & Desktop',
        body: 'A banner appears at the bottom of the screen offering to install TCNP. Tap **Install** and confirm. TCNP then opens from your home screen like any other app.',
      },
      {
        heading: 'iPhone / iPad (iOS)',
        body: '1. Open the site in **Safari** (must be Safari, not Chrome)\n2. Tap the **Share** button (rectangle with arrow)\n3. Scroll down and tap **Add to Home Screen**\n4. Tap **Add** to confirm\n\nThe app icon will appear on your home screen and launch in full-screen mode.',
      },
      {
        heading: 'Home Screen Shortcuts',
        body: 'Long-pressing the app icon on Android shows quick-access shortcuts to: **Dashboard**, **Journeys**, **Ops Monitor**, and **Chat**.',
      },
    ],
  },
  {
    id: 'security',
    icon: Shield,
    color: 'text-muted-foreground',
    bg: 'bg-muted',
    title: 'Security & Access',
    badge: 'Admin',
    content: [
      {
        heading: 'Access by Role and Unit',
        body: 'Admin and Command access comes from your role. Unit pages follow your unit membership: a member works in their own unit, and the head and sub-leads run it. Admins and Command keep full access to every unit. If you do not have permission for a feature, it is hidden rather than showing an error page. The same rules are checked again each time something is opened or saved.',
      },
      {
        heading: 'Sign-up Approvals',
        body: 'New sign-ups wait on **Approvals**. An admin decides any sign-up; a unit head decides sign-ups for their own unit. To decline, give a short reason. A declined person sees a message when they try to sign in, and admins and Command can reopen a declined sign-up from the list of the last 30 days.',
      },
      {
        heading: 'Passports Are Private',
        body: 'A Papa\'s passport details are kept apart from the rest of the Papa record. Only admins, Command and the Alpha head or sub-leads, who handle immigration, can see or edit them. Other officers, Delta Oscars and Alpha members never see a passport.',
      },
      {
        heading: 'Audit Log',
        body: 'Admins and Command can open the **Audit Log** to see who added, changed or deleted a record, and when.',
      },
      {
        heading: 'Signing out',
        body: 'Sign out when you finish on a phone or computer that is not yours. You stay signed in on your own device until you sign out.',
      },
    ],
  },
]

const DEFAULT_TOPIC = sections[0].id
const TOPIC_IDS = sections.map((section) => section.id)

function GuideContent() {
  const params = useSearchParams()
  const [search, setSearch] = useState('')
  const contentRef = useRef<HTMLDivElement>(null)

  // The open topic lives in ?topic=, so a refresh or a shared link lands on it.
  const requestedTopic = params.get('topic')
  const active = requestedTopic && TOPIC_IDS.includes(requestedTopic) ? requestedTopic : DEFAULT_TOPIC

  const query = search.trim().toLowerCase()
  const matches = (text: string) => text.toLowerCase().includes(query)
  const filtered = sections.filter(
    (s) => query === '' || matches(s.title) || s.content.some((c) => matches(c.heading) || matches(c.body))
  )
  const results = query
    ? filtered.flatMap((s) =>
        s.content
          .filter((c) => matches(c.heading) || matches(c.body) || matches(s.title))
          .map((c) => ({ ...c, topic: s.title, key: `${s.id}:${c.heading}` }))
      )
    : []

  const activeSection = sections.find((s) => s.id === active) ?? sections[0]

  const selectTopic = (id: string) => {
    setSearch('')
    const url = new URL(window.location.href)
    if (id === DEFAULT_TOPIC) url.searchParams.delete('topic')
    else url.searchParams.set('topic', id)
    window.history.replaceState(null, '', url)
    // On a phone the topic list sits below the content: bring the newly
    // opened topic into view instead of leaving the reader at the bottom.
    const content = contentRef.current
    if (content && content.getBoundingClientRect().top < 0) content.scrollIntoView({ block: 'start' })
  }

  const renderBody = (body: string) => {
    return body.split('\n').map((line, i) => {
      const parts = line.split(/\*\*(.*?)\*\*/g)
      return (
        <p key={i} className={`text-sm text-muted-foreground leading-relaxed ${i > 0 ? 'mt-1.5' : ''}`}>
          {parts.map((part, j) =>
            j % 2 === 1 ? (
              <strong key={j} className="font-semibold text-foreground">
                {part}
              </strong>
            ) : (
              part
            )
          )}
        </p>
      )
    })
  }

  const ActiveIcon = activeSection.icon

  return (
    <div className="space-y-5 page-enter">
      <PageHeader
        icon={BookOpen}
        title="Guide"
        description="How TCNP works, topic by topic."
        actions={
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              placeholder="Search the guide..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-10 pl-9 text-base sm:text-sm"
              aria-label="Search the guide"
            />
          </div>
        }
      />

      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        {/* Topic list (tablet and up); phones get the grid under the content */}
        <aside className="hidden w-64 shrink-0 flex-col gap-3 md:sticky md:top-0 md:flex">
          <nav aria-label="Guide topics" className="space-y-0.5">
            {filtered.map((section) => {
              const Icon = section.icon
              const isActive = !query && active === section.id
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => selectTopic(section.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                    isActive
                      ? 'bg-primary/10 text-primary font-medium'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  <div className={`flex-shrink-0 rounded-md p-1.5 ${section.bg}`}>
                    <Icon className={`h-3.5 w-3.5 ${section.color}`} aria-hidden="true" />
                  </div>
                  <span className="flex-1 truncate">{section.title}</span>
                  {isActive && <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />}
                </button>
              )
            })}
          </nav>

          {/* Help footer */}
          <div className="rounded-lg border bg-muted/40 p-3">
            <div className="flex items-center gap-2 mb-1">
              <HelpCircle className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-xs font-medium">Need help?</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Contact your system administrator or Super Admin for account issues.
            </p>
          </div>
        </aside>

        {/* Content area */}
        <div ref={contentRef} className="min-w-0 flex-1 scroll-mt-4">
          {/* Phones: change topic from the top. The full list sits under the
              article, a long scroll away on a phone. */}
          <nav aria-label="Guide topics" className="-mx-3 mb-4 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] md:hidden [&::-webkit-scrollbar]:hidden">
            {sections.map((section) => {
              const isActive = !query && active === section.id
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => selectTopic(section.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors active:bg-muted ${isActive ? 'border-primary/40 bg-primary/10 text-primary' : 'text-muted-foreground'}`}
                >
                  {section.title}
                </button>
              )
            })}
          </nav>
          {query && results.length === 0 ? (
            <EmptyState
              icon={Search}
              title={<>No results for &ldquo;{search.trim()}&rdquo;</>}
              description="Try a different word, or browse the topics."
              action={<Button variant="outline" size="sm" className="h-9" onClick={() => setSearch('')}>Clear search</Button>}
            />
          ) : (
            <div className="max-w-3xl space-y-6 pb-4">
              {/* Section heading */}
              <div>
                <div className="flex items-center gap-3">
                  {query ? (
                    <div className="rounded-xl bg-muted p-2.5">
                      <Search className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                    </div>
                  ) : (
                    <div className={`rounded-xl p-2.5 ${activeSection.bg}`}>
                      <ActiveIcon className={`h-5 w-5 ${activeSection.color}`} aria-hidden="true" />
                    </div>
                  )}
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h2 className="text-xl font-bold">{query ? 'Search results' : activeSection.title}</h2>
                    <Badge variant="secondary" className="text-xs">
                      {query ? `${results.length} ${results.length === 1 ? 'match' : 'matches'}` : activeSection.badge}
                    </Badge>
                  </div>
                </div>
                <div className="h-px bg-border mt-4" />
              </div>

              {/* Section content */}
              {(query ? results : activeSection.content.map((c) => ({ ...c, topic: null as string | null, key: c.heading }))).map((item) => (
                <Card key={item.key} className="border-border/60 shadow-sm">
                  <CardHeader className="pb-3">
                    {item.topic && <p className="text-xs font-medium text-muted-foreground">{item.topic}</p>}
                    <CardTitle className="text-base font-semibold">{item.heading}</CardTitle>
                  </CardHeader>
                  <CardContent className="pt-0 space-y-1">
                    {renderBody(item.body)}
                  </CardContent>
                </Card>
              ))}
              {!query && active === 'on-duty' && (
                <Button asChild className="w-full sm:w-auto"><Link href="/my-operations">Open My Operations</Link></Button>
              )}
            </div>
          )}

          {/* Phones: every topic, under the content */}
          <nav aria-label="All guide topics" className="mt-6 border-t pt-4 md:hidden">
            <p className="text-xs text-muted-foreground font-medium mb-3">All Topics</p>
            <div className="grid grid-cols-2 gap-2">
              {sections.map((section) => {
                const Icon = section.icon
                const isActive = !query && active === section.id
                return (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => selectTopic(section.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex min-h-11 min-w-0 items-center gap-2 rounded-lg border p-3 text-left text-sm transition-colors ${
                      isActive ? 'border-primary/40 bg-primary/10 text-primary' : 'hover:bg-muted'
                    }`}
                  >
                    <div className={`shrink-0 rounded-md p-1 ${section.bg}`}>
                      <Icon className={`h-3 w-3 ${section.color}`} aria-hidden="true" />
                    </div>
                    <span className="truncate text-xs font-medium">{section.title}</span>
                  </button>
                )
              })}
            </div>
          </nav>
        </div>
      </div>
    </div>
  )
}

export default function GuidePage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" aria-label="Loading the guide" />}>
      <GuideContent />
    </Suspense>
  )
}
