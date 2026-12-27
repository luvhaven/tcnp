"use client"

import { useEffect, useRef, useState, useCallback } from "react"
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { ZoomIn, ZoomOut, RotateCcw, Check, ScanFace, Loader2, ImageOff } from "lucide-react"
import {
  PHOTO_CANNOT_OPEN_MESSAGE, PHOTO_CANNOT_PREPARE_MESSAGE, convertWithImageBitmap, drawScaled, encodeCanvas,
} from "@/lib/headshot-image"
import { clampPan as clampPanToFrame, initialPan } from "@/lib/headshot-framing"
import { cn } from "@/lib/utils"

const VIEWPORT_SIZE = 288 // CSS px — square crop window shown to the user
const OUTPUT_SIZE = 512   // px — exported headshot resolution, unless the caller asks for another
const MIN_ZOOM = 1
const MAX_ZOOM = 4
const KEY_STEP = 12  // px moved by one press of an arrow key

type Point = { x: number; y: number }

/** Where the fingers are: the middle of them and, for two, how far apart. */
function fingers([a, b]: Point[]): { middle: Point; spread: number } {
  return b
    ? { middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, spread: Math.hypot(a.x - b.x, a.y - b.y) }
    : { middle: a, spread: 0 }
}

/** loading: the browser is opening the photo; converting: a second decoder is trying. */
type LoadStatus = "idle" | "loading" | "converting" | "ready" | "error"

/**
 * Canvas-based headshot cropper. Full-length or group photos are common
 * uploads here — this lets the officer zoom/drag to isolate just the face,
 * with a native FaceDetector-based auto-frame as a progressive enhancement
 * (Chrome/Edge only; every other browser falls back to plain manual crop,
 * which is fully functional on its own). Without a detected face a tall photo
 * starts at its top, where the head is, instead of its middle.
 */
export function HeadshotCropDialog({
  file,
  open,
  onClose,
  onCropped,
  onChooseAnother,
  title = "Frame Your Headshot",
  description = "Drag to move the photo, pinch or use the slider to zoom. Only the framed area is used.",
  shape = "circle",
  outputSize = OUTPUT_SIZE,
}: {
  file: File | null
  open: boolean
  onClose: () => void
  onCropped: (blob: Blob) => void
  /** Offered when the photo cannot be opened, so the officer can pick another. */
  onChooseAnother?: () => void
  title?: string
  description?: string
  /** Outline of the crop window. The saved photo is square either way. */
  shape?: "circle" | "square"
  /** Width and height of the saved photo in pixels. */
  outputSize?: number
}) {
  const imgRef = useRef<HTMLImageElement | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const [imgUrl, setImgUrl] = useState<string | null>(null)
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const [detecting, setDetecting] = useState(false)
  const [faceFound, setFaceFound] = useState<boolean | null>(null)
  const [status, setStatus] = useState<LoadStatus>("idle")
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const pointersRef = useRef(new Map<number, Point>())
  const gestureRef = useRef<{ middle: Point; spread: number; pan: Point; zoom: number } | null>(null)
  // Object URLs created for the current file (the original, and a converted
  // JPEG when the browser could not open the original). Revoked on change.
  // One object per chosen file; `cancelled` is set when a different file
  // replaces it, so a slow conversion of the old file is ignored.
  const loadRef = useRef<{ cancelled: boolean; converted: boolean; urls: string[] }>({ cancelled: true, converted: false, urls: [] })

  // Load the file into an object URL whenever a new one is provided. Every
  // piece of state from the previous photo is cleared: a stale size would
  // otherwise leave "Use photo" enabled over a photo that never opened.
  useEffect(() => {
    const load = { cancelled: false, converted: false, urls: [] as string[] }
    loadRef.current = load
    setNaturalSize(null)
    setZoom(1)
    setPan({ x: 0, y: 0 })
    setFaceFound(null)
    setErrorMessage(null)
    setPreparing(false)
    pointersRef.current.clear()
    gestureRef.current = null
    if (!file) { setImgUrl(null); setStatus("idle"); return }
    const url = URL.createObjectURL(file)
    load.urls.push(url)
    setImgUrl(url)
    setStatus("loading")
    return () => {
      load.cancelled = true
      for (const u of load.urls) URL.revokeObjectURL(u)
    }
  }, [file])

  const baseScale = naturalSize
    ? VIEWPORT_SIZE / Math.min(naturalSize.w, naturalSize.h)
    : 1
  const effectiveScale = baseScale * zoom

  const attemptFaceDetection = useCallback(async (img: HTMLImageElement, w: number, h: number) => {
    const FaceDetectorCtor = (window as any).FaceDetector
    if (!FaceDetectorCtor) return // Not supported here — manual crop still works fully
    setDetecting(true)
    try {
      const detector = new FaceDetectorCtor({ maxDetectedFaces: 1, fastMode: true })
      const faces = await detector.detect(img)
      if (faces && faces.length > 0) {
        const box = faces[0].boundingBox
        // Centre of the detected face, in natural-image pixel space
        const faceCenterX = box.x + box.width / 2
        const faceCenterY = box.y + box.height / 2
        // Zoom so the face (plus headshot margin) roughly fills the frame
        const targetFaceFrac = 0.42 // face height as a fraction of the crop frame
        const desiredScale = (VIEWPORT_SIZE * targetFaceFrac) / box.height
        // Worked out from this photo's own size: the component's baseScale
        // still describes the previous render, before the photo had a size.
        const base = VIEWPORT_SIZE / Math.min(w, h)
        const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, desiredScale / base))
        const newEffScale = base * newZoom
        // Pan needed to bring the face centre to the viewport centre
        const imgCenterX = w / 2
        const imgCenterY = h / 2
        setZoom(newZoom)
        setPan(clampPanToFrame({
          x: (imgCenterX - faceCenterX) * newEffScale,
          // Bias slightly up so there's headroom above the face, chin near the lower third
          y: (imgCenterY - faceCenterY) * newEffScale + VIEWPORT_SIZE * 0.08,
        }, { w, h }, newEffScale, VIEWPORT_SIZE))
        setFaceFound(true)
      } else {
        setFaceFound(false)
      }
    } catch {
      setFaceFound(false)
    } finally {
      setDetecting(false)
    }
  }, [])

  // The browser could not open the photo (an iPhone HEIC photo outside
  // Safari, a gallery item that never downloaded, a damaged file). Try the
  // second decoder once, converting to JPEG; otherwise say so plainly.
  const handleImageError = async () => {
    const load = loadRef.current
    if (!file || load.cancelled || load.converted) {
      setStatus("error")
      setErrorMessage(PHOTO_CANNOT_OPEN_MESSAGE)
      return
    }
    load.converted = true
    setStatus("converting")
    const converted = await convertWithImageBitmap(file)
    if (load.cancelled) return // a different photo was chosen meanwhile
    if (!converted) {
      setStatus("error")
      setErrorMessage(PHOTO_CANNOT_OPEN_MESSAGE)
      return
    }
    const url = URL.createObjectURL(converted)
    load.urls.push(url)
    setImgUrl(url)
  }

  const handleImageLoad = () => {
    const img = imgRef.current
    if (!img) return
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!w || !h) { void handleImageError(); return }
    setNaturalSize({ w, h })
    // Start on the head, not the body; face detection refines this when the
    // browser has it.
    setPan(initialPan({ w, h }, VIEWPORT_SIZE / Math.min(w, h), VIEWPORT_SIZE))
    setStatus("ready")
    void attemptFaceDetection(img, w, h)
  }

  // ── Drag to pan ────────────────────────────────────────────────────────
  const clampPan = useCallback((next: Point, scale: number): Point => {
    // The image never leaves the viewport uncovered
    return naturalSize ? clampPanToFrame(next, naturalSize, scale, VIEWPORT_SIZE) : next
  }, [naturalSize])

  // One finger moves the photo; two pinch to zoom it. Each finger that lands or
  // lifts starts the gesture afresh from what is on screen, so nothing jumps.
  const startGesture = () => {
    const points = [...pointersRef.current.values()]
    gestureRef.current = points.length ? { ...fingers(points), pan, zoom } : null
    setDragging(points.length > 0)
  }
  const onPointerDown = (e: React.PointerEvent) => {
    if (pointersRef.current.size >= 2) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    e.currentTarget.setPointerCapture?.(e.pointerId)
    startGesture()
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const start = gestureRef.current
    if (!start || !pointersRef.current.has(e.pointerId)) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const now = fingers([...pointersRef.current.values()])
    const nextZoom = start.spread && now.spread
      ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, start.zoom * now.spread / start.spread))
      : start.zoom
    // The spot under the fingers stays under the fingers.
    const box = e.currentTarget.getBoundingClientRect()
    const centre = { x: box.left + VIEWPORT_SIZE / 2, y: box.top + VIEWPORT_SIZE / 2 }
    const ratio = nextZoom / start.zoom
    setZoom(nextZoom)
    setPan(clampPan({
      x: now.middle.x - centre.x - (start.middle.x - centre.x - start.pan.x) * ratio,
      y: now.middle.y - centre.y - (start.middle.y - centre.y - start.pan.y) * ratio,
    }, baseScale * nextZoom))
  }
  // Also when the phone takes the touch away (a call, a system swipe).
  const onPointerEnd = (e: React.PointerEvent) => {
    if (pointersRef.current.delete(e.pointerId)) startGesture()
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key]
    if (!step) return
    e.preventDefault()
    setPan(p => clampPan({ x: p.x + step[0] * KEY_STEP, y: p.y + step[1] * KEY_STEP }, effectiveScale))
  }

  const handleZoomChange = (nextZoom: number) => {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom))
    setZoom(clamped)
    // Zoom about the middle of the window: whatever is there stays there.
    // Leaving the pan as it was slid the frame towards the photo's centre,
    // which on a tall photo is down off the face and onto the body.
    const ratio = clamped / zoom
    setPan(p => clampPan({ x: p.x * ratio, y: p.y * ratio }, baseScale * clamped))
  }

  const reset = () => {
    setZoom(1)
    setPan(naturalSize ? initialPan(naturalSize, baseScale, VIEWPORT_SIZE) : { x: 0, y: 0 })
  }

  const confirmCrop = async () => {
    const img = imgRef.current
    if (!img || !naturalSize || status !== "ready" || preparing) return
    setPreparing(true)
    setErrorMessage(null)
    try {
      const blob = await cropToBlob(img, naturalSize)
      if (!blob) { setErrorMessage(PHOTO_CANNOT_PREPARE_MESSAGE); return }
      onCropped(blob)
    } catch {
      setErrorMessage(PHOTO_CANNOT_PREPARE_MESSAGE)
    } finally {
      setPreparing(false)
    }
  }

  // Draws the framed area at outputSize and saves it at 82% as a WebP, or as
  // a JPEG where the browser cannot make a WebP. Resolves null when the
  // browser cannot encode (canvas.toBlob gave nothing).
  const cropToBlob = (img: HTMLImageElement, naturalSize: { w: number; h: number }): Promise<Blob | null> => {
    // A framed area several times larger than the saved photo is drawn at a
    // multiple of it first and halved from there: one big jump leaves jagged edges.
    const framedSide = Math.min(naturalSize.w, naturalSize.h, VIEWPORT_SIZE / effectiveScale)
    const firstSide = outputSize * 2 ** Math.min(3, Math.max(0, Math.floor(Math.log2(framedSide / outputSize))))
    const canvas = document.createElement("canvas")
    canvas.width = firstSide
    canvas.height = firstSide
    const ctx = canvas.getContext("2d")
    if (!ctx) return Promise.resolve(null)

    const displayedW = naturalSize.w * effectiveScale
    const displayedH = naturalSize.h * effectiveScale
    const imgLeft = (VIEWPORT_SIZE / 2 - displayedW / 2) + pan.x
    const imgTop = (VIEWPORT_SIZE / 2 - displayedH / 2) + pan.y

    let sx = (0 - imgLeft) / effectiveScale
    let sy = (0 - imgTop) / effectiveScale
    let sw = VIEWPORT_SIZE / effectiveScale
    let sh = VIEWPORT_SIZE / effectiveScale

    // Clamp to natural image bounds (guards against float drift at the edges)
    sx = Math.max(0, Math.min(naturalSize.w - sw, sx))
    sy = Math.max(0, Math.min(naturalSize.h - sh, sy))
    sw = Math.min(sw, naturalSize.w - sx)
    sh = Math.min(sh, naturalSize.h - sy)

    // A JPEG cannot be see-through: without this, the clear parts of a cut-out
    // portrait come out black.
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, firstSide, firstSide)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, firstSide, firstSide)
    const saved = firstSide === outputSize ? canvas : drawScaled(canvas, firstSide, firstSide, outputSize)
    return saved ? encodeCanvas(saved, 0.82, "image/webp") : Promise.resolve(null)
  }

  const opening = status === "loading" || status === "converting"
  const failedToOpen = status === "error"

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      {/* The crop window is a fixed 288px because the export maths depends on
          it, so on a short screen (phone landscape, or portrait once browser
          chrome is subtracted) header + circle + slider + actions exceeded the
          viewport. The dialog is position:fixed, so the overflow simply wasn't
          reachable — "Use Photo" sat below the fold with nothing to scroll.
          dvh tracks the *dynamic* viewport, so this stays correct while mobile
          browser chrome collapses on scroll. */}
      <DialogContent className="flex max-h-[92dvh] max-w-sm flex-col overflow-y-auto overscroll-contain">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div
            ref={viewportRef}
            role="group"
            tabIndex={0}
            aria-label="Photo position. Use the arrow keys to move the photo."
            className={cn(
              "outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
              "relative mx-auto overflow-hidden border-2 border-primary/50 bg-muted touch-none select-none",
              shape === "square" ? "rounded-2xl" : "rounded-full",
            )}
            style={{ width: VIEWPORT_SIZE, height: VIEWPORT_SIZE, cursor: dragging ? "grabbing" : "grab" }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            // Its own capture only: the photo inside loses the finger as this frame takes it.
            onLostPointerCapture={e => { if (e.target === e.currentTarget) onPointerEnd(e) }}
            onKeyDown={onKeyDown}
          >
            {imgUrl && !failedToOpen && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                ref={imgRef}
                src={imgUrl}
                alt="Crop preview"
                onLoad={handleImageLoad}
                onError={() => void handleImageError()}
                draggable={false}
                className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
                style={{
                  width: naturalSize?.w,
                  height: naturalSize?.h,
                  visibility: naturalSize ? "visible" : "hidden",
                  maxWidth: "none",
                  transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px) scale(${effectiveScale})`,
                  transformOrigin: "center center",
                }}
              />
            )}
            {(detecting || opening) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/30 text-caption text-white">
                <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                {opening && <span role="status">{status === "converting" ? "Converting photo…" : "Opening photo…"}</span>}
              </div>
            )}
            {failedToOpen && (
              <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                <ImageOff className="h-10 w-10" aria-hidden="true" />
              </div>
            )}
          </div>

          {errorMessage && (
            <div role="alert" className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-center text-sm">
              <p>{errorMessage}</p>
              {failedToOpen && onChooseAnother && (
                <Button type="button" variant="outline" size="sm" onClick={onChooseAnother}>
                  Choose another photo
                </Button>
              )}
            </div>
          )}

          {faceFound !== null && (
            <p className="flex items-center justify-center gap-1.5 text-center text-caption text-muted-foreground">
              <ScanFace className="h-3.5 w-3.5" />
              {faceFound ? "Framed on the face. Adjust it if needed." : "No face was found. Drag and zoom to frame it."}
            </p>
          )}

          <div className="flex items-center gap-2 px-2">
            <ZoomOut className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.05}
              value={zoom}
              onChange={(e) => handleZoomChange(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer accent-primary"
              aria-label="Zoom"
            />
            <ZoomIn className="h-4 w-4 shrink-0 text-muted-foreground" />
          </div>

          {/* Pinned to the bottom of the scroll area: even if the crop window
              does push the dialog past the viewport, the confirm action stays
              on screen rather than requiring a scroll to discover. */}
          <div className="sticky bottom-0 -mx-4 -mb-4 flex gap-2 border-t bg-card px-4 pb-4 pt-3 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6">
            <Button type="button" variant="outline" className="flex-1 gap-1.5" onClick={reset} disabled={status !== "ready"}>
              <RotateCcw className="h-4 w-4" /> Reset
            </Button>
            <Button type="button" variant="ghost" className="flex-1" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" className="flex-1 gap-1.5" onClick={() => void confirmCrop()} disabled={status !== "ready" || !naturalSize || preparing}>
              {preparing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
              {preparing ? "Preparing…" : "Use Photo"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
