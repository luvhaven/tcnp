"use client"

import { useEffect, useRef, useState } from "react"
import { PlayCircle, RefreshCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { loadYouTubeApi } from "@/components/training/youtube-player"

/** A YouTube lesson whose watched time is recorded as it plays. */
export default function TrackedYouTubeLesson({
  lessonId,
  videoId,
  title,
  initialPercent,
  onWatch,
}: {
  lessonId: string
  videoId: string
  title: string
  initialPercent: number
  onWatch: (lessonId: string, seconds: number) => Promise<number | null>
}) {
  const mountRef = useRef<HTMLDivElement | null>(null)
  const playerRef = useRef<any>(null)
  const onWatchRef = useRef(onWatch)
  const pendingSecondsRef = useRef(0)
  const lastTickRef = useRef<number | null>(null)
  const sendingRef = useRef(false)
  const mountedRef = useRef(true)
  const flushRef = useRef<(force?: boolean) => Promise<void>>(async () => {})
  const [watchedPercent, setWatchedPercent] = useState(0)
  const percent = Math.max(initialPercent, watchedPercent)
  const [playerError, setPlayerError] = useState<string | null>(null)
  const [notSaving, setNotSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // The YouTube player (and its API script) only mounts once the learner taps play,
  // so a course with many lessons does not load every embed at once.
  const [started, setStarted] = useState(false)

  useEffect(() => { onWatchRef.current = onWatch }, [onWatch])

  useEffect(() => {
    if (!started) return
    mountedRef.current = true
    let timer: ReturnType<typeof setInterval> | null = null
    let disposed = false

    const flush = async (force = false) => {
      if (sendingRef.current) return
      const seconds = Math.min(30, Math.floor(pendingSecondsRef.current))
      if (seconds < (force ? 1 : 15)) return
      pendingSecondsRef.current -= seconds
      sendingRef.current = true
      try {
        const nextPercent = await onWatchRef.current(lessonId, seconds)
        if (mountedRef.current) {
          setNotSaving(false)
          if (nextPercent != null) setWatchedPercent(nextPercent)
        }
      } catch {
        // Kept and sent again; the learner is told, because the course does
        // not complete until it gets through.
        pendingSecondsRef.current += seconds
        if (mountedRef.current) setNotSaving(true)
      } finally {
        sendingRef.current = false
      }
    }
    flushRef.current = flush

    void loadYouTubeApi()
      .then((YT) => {
        if (disposed || !mountRef.current) return
        // YouTube replaces the element it is given. Give it one React does not
        // know about, so an error message can take the player's place.
        const target = document.createElement("div")
        mountRef.current.appendChild(target)
        playerRef.current = new YT.Player(target, {
          width: "100%",
          height: "100%",
          host: "https://www.youtube-nocookie.com",
          videoId,
          playerVars: { rel: 0, modestbranding: 1, playsinline: 1, origin: window.location.origin },
          events: {
            // The learner already tapped play on the preview, so start straight away.
            onReady: (event: { target?: { playVideo?: () => void } }) => {
              try { event.target?.playVideo?.() } catch { /* Autoplay blocked; the learner can press play in the player. */ }
            },
            onStateChange: (event: { data: number }) => {
              if (event.data === 1) {
                lastTickRef.current = performance.now()
              } else {
                lastTickRef.current = null
                void flush(true)
              }
            },
            onError: () => setPlayerError("This training video is unavailable."),
          },
        })

        timer = setInterval(() => {
          const player = playerRef.current
          if (!player || player.getPlayerState?.() !== 1 || document.visibilityState !== "visible") {
            lastTickRef.current = null
            return
          }
          const now = performance.now()
          if (lastTickRef.current != null) {
            pendingSecondsRef.current += Math.min(5, Math.max(0, (now - lastTickRef.current) / 1000))
          }
          lastTickRef.current = now
          void flush(false)
        }, 3000)
      })
      .catch((error: Error) => { if (!disposed) setPlayerError(error.message) })

    return () => {
      disposed = true
      mountedRef.current = false
      if (timer) clearInterval(timer)
      void flush(true)
      try { playerRef.current?.destroy?.() } catch { /* Player already removed. */ }
      playerRef.current = null
    }
  }, [lessonId, videoId, started, attempt])

  return (
    <div className="space-y-2">
      <div className="aspect-video overflow-hidden rounded-xl bg-black">
        {playerError ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-caption text-white">
            <p>{playerError}</p>
            <Button type="button" variant="secondary" size="sm" onClick={() => { setPlayerError(null); setAttempt((n) => n + 1) }}>
              <RefreshCcw aria-hidden="true" /> Try again
            </Button>
          </div>
        ) : started ? (
          <div ref={mountRef} className="h-full w-full" title={`${title} training video`} />
        ) : (
          <button
            type="button"
            onClick={() => setStarted(true)}
            className="group relative block h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-label={`Play ${title}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- YouTube's own thumbnail; the image optimiser adds nothing here */}
            <img src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`} alt="" loading="lazy" className="h-full w-full object-cover opacity-80 transition-opacity group-hover:opacity-100" />
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-black/70 text-white shadow-lg transition-transform group-hover:scale-105">
                <PlayCircle className="h-8 w-8" aria-hidden="true" />
              </span>
            </span>
          </button>
        )}
      </div>
      <div className="flex items-center gap-2 text-caption text-muted-foreground">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-success transition-[width]" style={{ width: `${percent}%` }} /></div>
        <span className="w-9 text-right font-mono tabular-nums">{percent}%</span>
      </div>
      {notSaving && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-caption">
          <p className="min-w-0 flex-1">Your progress is not saving. Keep this lesson open: it is tried again while the video plays.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => { void flushRef.current(true) }}>Save now</Button>
        </div>
      )}
      <p className="text-caption text-muted-foreground">Completion is recorded after at least 90% of the lesson has been watched in this window.</p>
    </div>
  )
}
