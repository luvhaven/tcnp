import { useState } from "react"
import { useProgrammes } from "@/lib/use-programmes"

/**
 * Is a programme running, for choosing the tab a unit page opens on: null until
 * it is known. The first answer is kept, so a programme starting or ending does
 * not move an officer off the tab they are reading. "Could not check" counts as
 * no, which opens the page as it always did.
 */
export function useProgrammeRunning(): boolean | null {
  const { programmes, isPending, isError, fetchStatus } = useProgrammes()
  const [answer, setAnswer] = useState<boolean | null>(null)
  if (answer === null && (!isPending || isError || fetchStatus === "paused")) {
    const running = programmes.some((programme) => programme.status === "active")
    setAnswer(running)
    return running
  }
  return answer
}
