/**
 * The call sign for a new Cheetah: one more than the highest number in use.
 * It used to be "how many vehicles there are, plus one", which gave a second
 * car an existing call sign as soon as any vehicle had been deleted.
 */
export function nextCheetahCallSign(existing: Array<string | null | undefined>): string {
  const highest = existing.reduce((max, callSign) => {
    const match = /^\s*CHEETAH\s*-?\s*(\d+)\s*$/i.exec(callSign ?? '')
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  return `CHEETAH-${String(highest + 1).padStart(3, '0')}`
}
