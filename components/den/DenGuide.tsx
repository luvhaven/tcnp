"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

type Props = { isLead: boolean }

const MEMBER_STEPS = [
  ["Get on the programme", "Answer the availability request when it comes. The Den head adds you to the programme; until then you can see the team but not the programme's work."],
  ["Check your work", "Your tasks and shifts appear under “My Den work” on the Dashboard. Mark a task done there or under Today, Tasks."],
  ["Check in", "Check in from two hours before your shift until it ends, from the Dashboard or under Team, Roster, and check out when you leave."],
  ["Know who is coming", "Papas and needs lists every Papa on your programme with his food, water and face towel needs, and adds up how many people to cater for."],
  ["Serve the floor", "If the Den head gave you floor access, publish menus and take guests’ meal orders under Meals. Record the stock you use under More, Stock."],
  ["Write down what you learn", "Add a note to a Papa under Papas and needs, and write a field report under More, Reports. The next team will read them."],
] as const

const LEAD_STEPS = [
  ["Open the plan", "Choose the programme, open the Den plan, and copy the set-up from the last programme instead of starting blank."],
  ["Know who is coming", "Papas and needs lists every Papa on the programme with his food, water and face towel needs, and adds up how many people to cater for. Open a Papa to fill in what is missing."],
  ["Build the team", "Under Team, Officers, add the officers who said they are available. Anyone else goes to leadership for approval. Then switch on floor access for those who will serve."],
  ["Set the work", "Assign tasks with deadlines, start checklists from templates, and build the roster. Officers are notified, and reminded before tasks fall due."],
  ["Watch readiness", "Today, programme plan scores how ready the Den is and links to whatever is missing. Download the run sheet for the day."],
  ["Close it out", "After the programme, write the post-operation report. Submitting it files it in the repository, so its lessons are found next time."],
] as const

/** A short, role-aware guide, so a new officer can start without a briefing. */
export default function DenGuide({ isLead }: Props) {
  const [open, setOpen] = useState(false)
  const steps = isLead ? LEAD_STEPS : MEMBER_STEPS
  return (
    <>
      <Button type="button" variant="outline" className="shrink-0" onClick={() => setOpen(true)}>How it works</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{isLead ? "Running a programme in the Den" : "Working in the Den"}</DialogTitle>
            <DialogDescription>Five steps, in the order they happen.</DialogDescription>
          </DialogHeader>
          <ol className="mt-4 space-y-4">
            {steps.map(([title, text], index) => (
              <li key={title} className="flex gap-3">
                <span className="w-5 shrink-0 text-title font-extrabold tabular-nums" aria-hidden="true">{index + 1}</span>
                <div>
                  <p className="text-row leading-6">{title}</p>
                  <p className="text-body text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ol>
          <DialogFooter className="mt-5"><Button type="button" size="lg" variant="dark" onClick={() => setOpen(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
