'use client'

import { useEffect, useRef, useState } from 'react'
import { chase, chaseShot, closingScene, follow, marks, mix, sceneAt, smooth, UNIT_SHOTS, type Scene, type Shot, type Weight } from './world/director'
import type { World } from './world/engine'
import { HALL, HOTEL } from './world/city'
import type { V3 } from './world/mesh'

export interface StageUnit { name: string; title: string; rows: [string, string, boolean][] }

interface Props {
  /** The unit chosen in the picker; 0 is the whole city. */
  unit: number
  units: StageUnit[]
  /** performance.now() when the visitor held the alarm button, or 0. */
  alarmAt: number
  moving: boolean
  onReady: (ok: boolean) => void
}

/** Small signs that stand in the city and stay with the thing they name. */
const SIGNS: { scene: number; text: string; at: (world: World) => V3; alarm?: boolean }[] = [
  { scene: 1, text: 'Landed', at: world => { const [x, y, z] = world.aircraft(); return [x - 12, y + 5, z] } },
  { scene: 1, text: 'Cars in place', at: world => { const [x, y, z] = world.leadCar(); return [x - 25, y + 2.6, z] } },
  { scene: 2, text: 'On the way, 8 min', at: world => { const [x, y, z] = world.leadCar(); return [x, y + 2.6, z] } },
  { scene: 3, text: 'Room ready', at: () => [HOTEL[0] + 1.4, 42.6, HOTEL[2] + 5.6] },
  { scene: 3, text: 'Meals set', at: () => [HOTEL[0] + 11, 6.4, HOTEL[2] + 12] },
  { scene: 4, text: 'Front rows held', at: () => [HALL[0], 1.8, HALL[2] - 9] },
  { scene: 5, text: 'Needs help', at: () => [84, 3, 14], alarm: true },
]

/** Milliseconds a frame may take before the picture gets simpler, on a screen that can show it sooner. */
const SLOW = 22
/** What drawing alone may take: a screen shows 60 pictures a second, and the page needs part of each turn. */
const BUDGET = 13

export function WorldStage({ unit, units, alarmAt, moving, onReady }: Props) {
  const layerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const phoneRef = useRef<HTMLDivElement>(null)
  const signRefs = useRef<(HTMLSpanElement | null)[]>([])
  const live = useRef({ unit, alarmAt, moving, onReady })
  const [on, setOn] = useState(false)

  useEffect(() => { live.current = { unit, alarmAt, moving, onReady } })

  useEffect(() => {
    const layer = layerRef.current, canvas = canvasRef.current, phone = phoneRef.current
    const root = layer?.closest<HTMLElement>('.landing')
    if (!layer || !canvas || !phone || !root) return
    const sections = [...root.querySelectorAll<HTMLElement>('[data-scene]')]
    const slot = root.querySelector<HTMLElement>('[data-slot="phone"]')
    const cover = root.querySelector<HTMLElement>('[data-slot="cover"]')
    const closing = root.querySelector<HTMLElement>('[data-slot="closing"]')
    const steps = [...root.querySelectorAll<HTMLElement>('[data-step]')]
    if (!slot || !cover || !closing) return

    let world: World | null = null, stopped = false, raf = 0
    let W = 0, H = 0, wide = true
    let cues: [number, number][] = [[0, 0]]
    let signWidths: number[] = []
    let slotBox = { x: 0, y: 0, w: 1, h: 1 }, coverTop = 0, closingTop = 0, pageHeight = 0
    const pointer = { x: 0, y: 0 }, tilt = { x: 0, y: 0 }
    const title = root.querySelector<HTMLElement>('h1')
    let fontReady = false, standing = 'flat'
    /** Stand the headline on the runway, exactly over its own words on the page. */
    const standTitle = () => {
      const frameBox = title?.parentElement?.getBoundingClientRect()
      if (!world || !title || !frameBox || !fontReady || !W || !H) return
      const style = getComputedStyle(title), size = parseFloat(style.fontSize), heading = title.getBoundingClientRect()
      // A long word can be wider than the heading it is in, so measure the words themselves
      const inside = document.createRange()
      inside.selectNodeContents(title)
      const lines = inside.getBoundingClientRect(), left = Math.min(heading.left, lines.left), right = Math.max(heading.right, lines.right)
      const around = new DOMRect(left, heading.top, right - left, heading.height)
      const box = { x: around.left - frameBox.left, y: around.top - frameBox.top, w: around.width, h: around.height }
      const sharp = Math.min(3, 2048 / box.w), drawing = document.createElement('canvas'), pen = drawing.getContext('2d')
      if (!pen) return
      drawing.width = Math.round(box.w * sharp); drawing.height = Math.round(box.h * sharp)
      pen.fillStyle = '#000'; pen.fillRect(0, 0, drawing.width, drawing.height)
      pen.scale(sharp, sharp); pen.fillStyle = '#fff'; pen.font = `${size}px ${style.fontFamily}`
      let foot = 0
      const words = document.createTreeWalker(title, NodeFilter.SHOW_TEXT)
      while (words.nextNode()) {
        const node = words.currentNode as Text
        for (const match of node.data.matchAll(/\S+/g)) {
          const range = document.createRange()
          range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length)
          const place = range.getBoundingClientRect(), measured = pen.measureText(match[0])
          const line = place.top - around.top + (place.height + measured.fontBoundingBoxAscent - measured.fontBoundingBoxDescent) / 2
          pen.save(); pen.translate(place.left - around.left, line); pen.scale((place.width) / measured.width, 1)
          pen.fillText(match[0], 0, 0); pen.restore()
          foot = Math.max(foot, line)
        }
      }
      // The letters stand on their baseline, so nothing below it may show
      const tall = Math.min(box.h, foot + size * 0.03), cut = document.createElement('canvas')
      cut.width = drawing.width; cut.height = Math.round(tall * sharp)
      cut.getContext('2d')?.drawImage(drawing, 0, 0)
      // Where they cannot stand in the clear, the words on the page stay
      standing = world.headline(cut, { ...box, h: tall }, sceneAt(0, wide, W / H).shot) ? 'standing' : 'flat'
    }
    const query = window.matchMedia('(min-aspect-ratio: 1/1) and (min-width: 700px)')

    const measure = () => {
      const y = window.scrollY
      const box = (element: HTMLElement) => { const r = element.getBoundingClientRect(); return { x: r.left, y: r.top + y, w: r.width, h: r.height } }
      slotBox = box(slot); coverTop = box(cover).y; closingTop = box(closing).y; pageHeight = document.documentElement.scrollHeight
      // Read once here: asking while the page is moving makes the browser lay it out again every frame
      signWidths = signRefs.current.map(element => element?.firstElementChild?.clientWidth ?? 0)
      wide = query.matches
      const w = layer.clientWidth, h = layer.clientHeight
      if (world && w && h && (w !== W || h !== H)) {
        W = w; H = h
        world.resize(W, H, Math.min(window.devicePixelRatio || 1, highDetail ? 2 : 1.75))
        standTitle()
      } else { W = w; H = h }
      // Each scene drifts slowly while its words are pinned, and travels between them.
      cues = sections.flatMap((section, i) => {
        const r = box(section)
        return [[r.y, i ? i - 0.35 : 0], [r.y + Math.max(1, r.h - H), i + 0.35]] as [number, number][]
      })
      cues.push([slotBox.y - H * 0.38, 6])
      cues = cues.filter(([at], i) => !i || at > cues[i - 1][0])
    }

    /** Scroll position counted in scenes, read off the marks set in measure(). */
    const filmAt = (y: number) => marks(y, cues, 'run')

    const cores = navigator.hardwareConcurrency || 4
    const highDetail = window.matchMedia('(pointer: fine)').matches && window.innerWidth >= 900 && cores >= 6

    let film = -1, dock = 0, clock = 0, last = 0, lastDraw = 0, busyUntil = 0, lastY = -1, dirty = true
    let filming: Weight = { at: 0, speed: 0 }, docking = filming, reading = filming, going: Weight | null = null
    type View = { shot: Shot; time: number; map: number; line: number }
    let own: View | null = null, aim: View | null = null
    let slow = 0, limit = SLOW, simpler = false, pace = 0, paceBefore = Infinity, vain = 0, tone = '', wasUnit = 0
    let lastPlace = '', lastDocked = ''
    const shown: string[] = []
    const picker = root.querySelector<HTMLElement>('.landing-pick')
    const towards = (from: View, to: View, seconds: number, rate: number): View => ({
      shot: chaseShot(from.shot, to.shot, seconds, rate), time: chase(from.time, to.time, seconds, rate),
      map: chase(from.map, to.map, seconds, rate), line: chase(from.line, to.line, seconds, rate),
    })

    const frame = (now: number) => {
      raf = 0
      if (stopped || !world) return
      const { unit: chosen, alarmAt: raised, moving: move } = live.current
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016)
      last = now
      const y = window.scrollY
      if (y !== lastY) { busyUntil = Math.max(busyUntil, now + 1200); lastY = y; dirty = true }
      if (chosen !== wasUnit) { wasUnit = chosen; busyUntil = now + 3000; dirty = true }

      // ── Which of its three places the picture is in ───────
      const leaving = y + H > closingTop
      const covered = !leaving && y + 2 > coverTop
      const goal = filmAt(y)
      const dockGoal = leaving ? 0 : smooth((H - (slotBox.y - y)) / (H * 0.62))
      const still = (at: number): Weight => ({ at, speed: 0 })
      const settle = (from: Weight, to: number, rate: number, near: number) => {
        const next = follow(from, to, dt, rate)
        return Math.abs(next.at - to) < near && Math.abs(next.speed) < near * 10 ? still(to) : next
      }
      if (film < 0) { filming = still(goal); docking = still(dockGoal); reading = still(goal) }
      filming = leaving ? still(6) : move ? settle(filming, goal, 11, 0.0004) : still(Math.round(goal))
      docking = leaving ? still(0) : move ? settle(docking, dockGoal, 18, 0.001) : still(dockGoal > 0.5 ? 1 : 0)
      // The words answer the hand sooner than the camera does
      reading = move ? settle(reading, goal, 26, 0.0004) : still(goal)
      film = filming.at; dock = Math.min(1, Math.max(0, docking.at))
      if (filming.speed || docking.speed) busyUntil = Math.max(busyUntil, now + 100)

      // Words fade with the scene they belong to, not with their place on the page
      for (let i = 0; i < sections.length; i++) {
        const gap = Math.abs(reading.at - i), until = i ? 0.485 : 0.34
        const show = smooth((until - gap) / 0.12).toFixed(3)
        if (shown[i] !== show) { shown[i] = show; sections[i].style.setProperty('--show', show) }
      }
      const nextTone = !leaving && dock < 0.45 && (film > 3.55 || film < 0.4) ? 'night' : leaving ? 'night' : 'day'
      const nextGround = y + 2 > coverTop && y + 64 < closingTop ? 'paper' : leaving ? 'film' : dock > 0.45 ? 'dark' : 'film'
      if (tone !== nextTone + nextGround) { tone = nextTone + nextGround; root.dataset.tone = nextTone; root.dataset.ground = nextGround }

      const docked = leaving || covered ? '1' : smooth((dock - 0.7) / 0.28).toFixed(3)
      if (docked !== lastDocked) { lastDocked = docked; picker?.style.setProperty('--docked', docked) }

      if (covered) { layer.style.visibility = 'hidden'; schedule(); return }

      // ── Size and place ────────────────────────────────────
      const k = dock, w = mix(W, slotBox.w, k), h = mix(H, slotBox.h, k)
      const cx = mix(W / 2, slotBox.x + slotBox.w / 2, k), cy = mix(H / 2, slotBox.y - y + slotBox.h / 2, k)
      const place = `${k}|${w}|${h}|${cx}|${k === 1 ? 'page' : cy}|${leaving}`
      if (place !== lastPlace) {
        lastPlace = place
        if (k === 1) {
          // Once it is a phone it belongs to the page, so it scrolls exactly with the words beside it.
          layer.style.position = 'absolute'; layer.style.top = `${slotBox.y + slotBox.h / 2 - H / 2}px`
          layer.style.transform = `translate3d(${cx - W / 2}px,0,0)`
        } else {
          layer.style.position = 'fixed'; layer.style.top = '0'
          layer.style.transform = k === 0 ? 'none' : `translate3d(${cx - W / 2}px,${cy - H / 2}px,0)`
        }
        const corner = mix(0, Math.min(52, slotBox.w * 0.15), Math.min(1, k * 1.6))
        canvas.style.clipPath = k === 0 ? 'none' : `inset(${(H - h) / 2}px ${(W - w) / 2}px round ${corner}px)`
        phone.style.width = `${w}px`; phone.style.height = `${h}px`; phone.style.borderRadius = `${corner}px`
        phone.style.opacity = String(smooth((k - 0.35) / 0.45))
        dirty = true
      }
      const inView = cy + h / 2 > 0 && cy - h / 2 < H
      layer.style.visibility = inView ? 'visible' : 'hidden'

      // ── The scene ─────────────────────────────────────────
      if (move) clock += dt
      const tx = move && highDetail ? pointer.x : 0, ty = move && highDetail ? pointer.y : 0
      tilt.x = chase(tilt.x, tx, dt, 3); tilt.y = chase(tilt.y, ty, dt, 3)
      let scene: Scene, departure = -1
      if (leaving) {
        const through = Math.min(1, Math.max(0, (y + H - closingTop) / Math.max(1, pageHeight - closingTop)))
        going = going ? settle(going, through, 9, 0.0004) : still(through)
        if (going.speed) busyUntil = Math.max(busyUntil, now + 100)
        departure = move ? going.at : 0.6
        scene = closingScene(departure, wide, W / H)
      } else {
        going = null
        scene = sceneAt(film, wide, W / H)
        if (dock < 0.5) own = aim = { shot: scene.shot, time: scene.time, map: scene.map, line: scene.line }
        else {
          const want = UNIT_SHOTS[chosen] ?? UNIT_SHOTS[0], whole = chosen === 0
          const target: View = { shot: want.shot, time: want.time, map: whole ? 1 : 0, line: whole ? 2.6 : 0.36 }
          const rate = move ? 5 : 1e6, seconds = move ? dt : 1
          // One behind the other: the camera pulls away gently as well as arriving gently
          aim = towards(aim ?? target, target, seconds, rate)
          own = towards(own ?? target, aim, seconds, rate)
          scene = { ...scene, ...own, soft: 0 }
          if (chosen === 1 || chosen === 8) scene.lead = 47
          if (chosen === 2) scene.lead = 150 + (clock * 9) % 90
        }
      }
      const alarm = raised && film > 4.4 && dock < 0.5 && !leaving ? (now - raised) / 1000 : -1
      const travelling = (alarm >= 0 && alarm < 7.8) || (dock >= 0.5 && chosen === 2) || Math.abs(tx - tilt.x) + Math.abs(ty - tilt.y) > 0.004
      // Half the frames are enough while nothing is going anywhere, and spare the battery.
      const settled = now > busyUntil && !travelling
      const due = !move ? dirty : !settled || now - lastDraw > 30
      if (inView && due) {
        // Before drawing, never after it: a new size empties the picture
        if (simpler) { simpler = false; world.lighten() }
        const started = performance.now()
        world.draw({ scene, width: w, height: h, clock, departure, alarm: alarm < 7.8 ? alarm : -1, tiltX: tilt.x, tiltY: tilt.y })
        // The page's own words go only once the letters are in the picture
        if (root.dataset.title !== standing) root.dataset.title = standing
        dirty = false
        if (move && !settled && lastDraw && document.visibilityState === 'visible') {
          const cost = Math.max(performance.now() - started, now - lastDraw)
          slow = cost > limit && cost < 400 ? slow + 1 : Math.max(0, slow - 0.5)
          if (cost < 400) pace = pace ? mix(pace, cost, 0.1) : cost
          if (slow > 24) {
            slow = 0
            // Twice simpler and no quicker: something else sets the pace, such as a phone saving its battery, so keep the picture
            vain = pace > paceBefore * 0.93 ? vain + 1 : 0
            paceBefore = pace
            if (vain < 2) simpler = true
            else limit = Infinity
          }
        }
        lastDraw = now

        SIGNS.forEach((sign, i) => {
          const element = signRefs.current[i]
          if (!element) return
          const near = leaving || dock > 0.02 ? 0 : smooth((0.42 - Math.abs(film - sign.scene)) / 0.1) * (sign.alarm && alarm < 0 ? 0 : 1)
          const spot = near > 0 && world ? world.locate(sign.at(world)) : null
          // A sign that would be cut off by the edge of the screen stays down.
          const fits = spot && spot[0] > 12 && spot[0] + signWidths[i] < W - 8
          element.style.opacity = fits ? String(near) : '0'
          if (spot) element.style.transform = `translate3d(${spot[0].toFixed(2)}px,${spot[1].toFixed(2)}px,0)`
        })
        // The four steps under the road scene are marked off by the lead car itself.
        const done = film < 1.5 ? 1 : film < 1.72 ? 2 : film < 2.55 ? 3 : 4
        steps.forEach((step, i) => { step.dataset.done = String(i < done) })
      }
      schedule()
    }
    const schedule = () => { if (!raf && !stopped && document.visibilityState === 'visible') raf = requestAnimationFrame(frame) }

    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      pointer.x = (event.clientX / window.innerWidth) * 2 - 1; pointer.y = (event.clientY / window.innerHeight) * 2 - 1
    }
    const onVisible = () => { last = performance.now(); schedule() }
    const observer = new ResizeObserver(() => { measure(); dirty = true })

    /** How often this screen can show a new picture. A phone saving its battery manages 30 a second, and a simpler city would not change that. */
    const beat = () => new Promise<number>(resolve => {
      const gaps: number[] = []
      let before = 0
      const tick = (now: number) => {
        if (before) gaps.push(now - before)
        before = now
        if (gaps.length < 9 && !stopped) requestAnimationFrame(tick)
        else resolve(gaps.sort((a, b) => a - b)[2] ?? 16.7)
      }
      requestAnimationFrame(tick)
      // The city never waits long for an answer
      window.setTimeout(() => resolve(16.7), 400)
    })
    const start = async () => {
      const [{ createWorld }, every] = await Promise.all([import('./world/engine'), beat()])
      if (stopped) return
      limit = Math.max(SLOW, Math.min(every, 34) * 1.35)
      try { world = createWorld(canvas, highDetail ? 'high' : 'low') } catch { world = null }
      if (!world) { live.current.onReady(false); return }
      W = 0; measure()
      observer.observe(root); observer.observe(layer)
      window.addEventListener('pointermove', onPointer, { passive: true })
      document.addEventListener('visibilitychange', onVisible)
      canvas.addEventListener('webglcontextlost', () => { if (!stopped) { stopped = true; live.current.onReady(false) } })
      // Behind the still picture: draw the scenes that ask the most, and settle on what this device can keep up with.
      // It also means the first visit to them does not stumble.
      for (const t of [5.3, 0, 4.1]) {
        const picture = { scene: sceneAt(t, wide, W / H), width: W, height: H, clock: 0, departure: -1, alarm: -1, tiltX: 0, tiltY: 0 }
        for (let tries = 0; tries < 6 && world.time(picture) > BUDGET && world.lighten(); tries++) {
          await new Promise(resolve => window.setTimeout(resolve, 0))
          if (stopped) return
        }
      }
      last = performance.now(); frame(last)
      if (title) {
        const family = getComputedStyle(title).fontFamily
        await document.fonts?.load(`100px ${family}`, 'Make it look').catch(() => [])
        if (stopped) return
        fontReady = true; standTitle(); dirty = true
      }
      setOn(true); live.current.onReady(true)
    }
    // Words and the still picture first; the model is built once the page has settled.
    const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    let timer = 0
    if (saver) live.current.onReady(false)
    else timer = window.setTimeout(() => void start(), 60)

    return () => {
      stopped = true
      window.clearTimeout(timer); cancelAnimationFrame(raf); observer.disconnect()
      window.removeEventListener('pointermove', onPointer); document.removeEventListener('visibilitychange', onVisible)
      world?.dispose()
    }
  }, [])

  const card = units[unit]
  return (
    <div ref={layerRef} className="landing-stage" data-on={on} aria-hidden="true">
      <canvas ref={canvasRef} className="landing-canvas" />
      {SIGNS.map((sign, i) => (
        <span key={sign.text} ref={element => { signRefs.current[i] = element }} className="landing-sign" data-alarm={sign.alarm}><b>{sign.text}</b></span>
      ))}
      <div ref={phoneRef} className="landing-phone">
        <span className="landing-phone-ear" />
        <div className="landing-phone-top"><span>9:41</span><span>TCNP</span></div>
        <div key={unit} className="landing-phone-card">
          <p>{card.title}</p>
          <ul>{card.rows.map(([label, state, done]) => <li key={label}><span>{label}</span><b data-done={done}>{state}</b></li>)}</ul>
        </div>
      </div>
    </div>
  )
}

