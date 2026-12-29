const SCRIPT_ID = "youtube-iframe-api"
/** The second script, which YouTube's first one adds itself. */
const WIDGET_SCRIPT_ID = "www-widgetapi-script"
/** Long enough for a weak line; without it a stalled download left a black box for good. */
const LOAD_TIMEOUT_MS = 25_000

type YouTubeApiWindow = Window & typeof globalThis & {
  YT?: any
  onYouTubeIframeAPIReady?: () => void
}

let loading: Promise<any> | null = null

/**
 * YouTube's player code, loaded once for the page. A failed load is forgotten,
 * and its script tag removed (a dead tag never fires again), so the next call
 * really tries again instead of repeating the first failure for every lesson.
 */
export function loadYouTubeApi(timeoutMs = LOAD_TIMEOUT_MS): Promise<any> {
  if (typeof window === "undefined") return Promise.reject(new Error("Video playback is available in the browser"))
  const page = window as YouTubeApiWindow
  if (page.YT?.Player) return Promise.resolve(page.YT)
  if (loading) return loading

  document.getElementById(SCRIPT_ID)?.remove()
  const script = document.createElement("script")
  let timer: ReturnType<typeof setTimeout> | undefined
  const attempt = new Promise<any>((resolve, reject) => {
    page.onYouTubeIframeAPIReady = () => {
      if (page.YT?.Player) resolve(page.YT)
      else reject(new Error("The video player did not start."))
    }
    script.id = SCRIPT_ID
    script.src = "https://www.youtube.com/iframe_api"
    script.async = true
    script.addEventListener("error", () => reject(new Error("The video player could not be loaded.")), { once: true })
    timer = setTimeout(() => reject(new Error("The video player is taking too long to load.")), timeoutMs)
    document.head.appendChild(script)
  })

  loading = attempt.then(
    (api) => { clearTimeout(timer); return api },
    (error) => {
      clearTimeout(timer)
      loading = null
      script.remove()
      // YouTube's script marks itself as started on window.YT and then does
      // nothing when loaded again, so a half-finished start has to go too.
      if (!page.YT?.Player) {
        page.YT = undefined
        document.getElementById(WIDGET_SCRIPT_ID)?.remove()
      }
      throw error
    },
  )
  return loading
}
