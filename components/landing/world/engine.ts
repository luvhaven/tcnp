/**
 * Draws the city with WebGL2 and nothing else: no library, no downloaded
 * models, no textures. Returns null where the browser cannot do it, and the
 * page then keeps its still pictures.
 */
import { buildCity, buildPerson, CAR_GAP, FLIGHT, HALL, PLANE_STAND, ROUTE, WELCOME } from './city'
import { DEPARTURE, mix, smooth, type Scene } from './director'
import { MAT, Mesh, Path, STRIDE, type V3 } from './mesh'
import { lightAt, type Light } from './palette'
import { GLOW_FS, GLOW_VS, LENS_FS, LENS_VS, LINE_FS, LINE_VS, MODEL_FS, MODEL_VS, SHADOW_FS, SHADOW_VS } from './shaders'

const CARS = 5
const FOV = 28 * Math.PI / 180

/** Officers out across the city by night. The first one calls for help. */
export const POSTS: V3[] = [
  [84, 0, 14], [-104, 0, 23], [-88, 0, 10], [-58, 0, 16], [-26, 5.4, 9.6], [22, 5.6, 2.4], [50, 0, 13], [57, 0, 12], [72, 0, 14], [110, 0, 26],
  [124, 0, 13], [134, 0, 27], [153, 0, 27], [176, 0, 10], [-150, 0, 21], [-126, 0, 20],
]

export interface Picture {
  scene: Scene
  /** The part of the canvas that shows, in CSS pixels, centred on it. */
  width: number
  height: number
  /** Seconds, for small ambient movement; frozen when motion is off. */
  clock: number
  /** -1 on the ground plan; 0 to 1 while the closing flight leaves. */
  departure: number
  /** Seconds since the alarm was raised, or -1. */
  alarm: number
  /** Gentle turn of the camera with the pointer, -1 to 1. */
  tiltX: number
  tiltY: number
}

export interface World {
  draw: (picture: Picture) => void
  resize: (width: number, height: number, ratio: number) => void
  /** Where a point of the city falls on the canvas, in CSS pixels; null when behind the camera. */
  locate: (point: V3) => [number, number] | null
  leadCar: () => V3
  aircraft: () => V3
  /** Lower the drawing cost by one step; false when there is none left. */
  lighten: () => boolean
  dispose: () => void
}

type Uniforms = Record<string, WebGLUniformLocation | null>
interface Program { id: WebGLProgram; u: Uniforms }
interface Model { vao: WebGLVertexArrayObject; count: number; instances: WebGLBuffer | null; n: number }

export function createWorld(canvas: HTMLCanvasElement, detail: 'high' | 'low'): World | null {
  const gl = canvas.getContext('webgl2', { antialias: detail === 'low', alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true })
  if (!gl) return null

  const compile = (vs: string, fs: string): Program => {
    const id = gl.createProgram()
    for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const shader = gl.createShader(type)
      if (!shader) throw new Error('shader')
      gl.shaderSource(shader, text.trimStart()); gl.compileShader(shader); gl.attachShader(id, shader); gl.deleteShader(shader)
    }
    return { id, u: {} }
  }
  const programs = {
    model: compile(MODEL_VS, MODEL_FS), shadow: compile(SHADOW_VS, SHADOW_FS), line: compile(LINE_VS, LINE_FS),
    glow: compile(GLOW_VS, GLOW_FS), lens: compile(LENS_VS, LENS_FS),
  }
  for (const program of Object.values(programs)) {
    gl.linkProgram(program.id)
    if (!gl.getProgramParameter(program.id, gl.LINK_STATUS)) {
      if (process.env.NODE_ENV === 'development') for (const s of gl.getAttachedShaders(program.id) ?? []) console.error(gl.getShaderInfoLog(s))
      return null
    }
    const n = gl.getProgramParameter(program.id, gl.ACTIVE_UNIFORMS) as number
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(program.id, i)?.name
      if (name) program.u[name.replace('[0]', '')] = gl.getUniformLocation(program.id, name)
    }
  }

  // ── Models ────────────────────────────────────────────────
  const city = buildCity(detail)
  const buffer = (data: AllowSharedBufferSource, usage: number = gl.STATIC_DRAW) => {
    const id = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, id); gl.bufferData(gl.ARRAY_BUFFER, data, usage); return id
  }
  const upload = (mesh: Mesh, instances = 0): Model => {
    const count = mesh.count, vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    buffer(mesh.build())
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0)
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.BYTE, true, STRIDE, 12)
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, false, STRIDE, 16)
    let store: WebGLBuffer | null = null
    if (instances) {
      store = buffer(new Float32Array(instances * 8), gl.DYNAMIC_DRAW)
      for (const [at, offset] of [[3, 0], [4, 16]]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 32, offset); gl.vertexAttribDivisor(at, 1) }
    }
    gl.bindVertexArray(null)
    return { vao, count, instances: store, n: instances ? 0 : 1 }
  }
  const seatCount = city.seats.length / 4
  const ground = upload(city.ground), plane = upload(city.plane), roof = upload(city.roof)
  const cars = upload(city.car, CARS), seats = upload(city.seat, seatCount), crowd = upload(city.person, seatCount)
  const team = upload(buildPerson(detail === 'high' ? 16 : 9), WELCOME.length + POSTS.length + 1)

  const fill = (model: Model, data: Float32Array, n: number) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, model.instances); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * 8); model.n = n
  }
  const seatData = new Float32Array(seatCount * 8)
  for (let i = 0; i < seatCount; i++) {
    seatData.set([city.seats[i * 4], city.seats[i * 4 + 1], city.seats[i * 4 + 2], 1, city.seats[i * 4 + 3], 0, i < city.held ? MAT.white : -1, 0], i * 8)
  }
  fill(seats, seatData, seatCount)

  // The road as a flat ribbon
  const lineData: number[] = [], lineStep = 1.2
  for (let s = 0; s <= ROUTE.length; s += lineStep) {
    const p = ROUTE.at(s), [yaw] = ROUTE.aim(s)
    for (const k of [1, -1]) lineData.push(p[0], p[1], p[2], s, Math.sin(yaw) * k, Math.cos(yaw) * k)
  }
  const lineVao = gl.createVertexArray(); gl.bindVertexArray(lineVao); buffer(new Float32Array(lineData))
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0)
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16)
  const lineCount = lineData.length / 6

  // Halos, pools, beams and markers share one square
  const GLOWS = city.lamps.length * 2 + city.runwayLights.length + CARS * 3 + POSTS.length * 2 + 24
  const glowData = new Float32Array(GLOWS * 8)
  const glowVao = gl.createVertexArray(); gl.bindVertexArray(glowVao)
  const square = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]))
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0)
  const glowBuffer = buffer(glowData, gl.DYNAMIC_DRAW)
  for (const [at, offset] of [[1, 0], [2, 16]]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 32, offset); gl.vertexAttribDivisor(at, 1) }
  const lensVao = gl.createVertexArray(); gl.bindVertexArray(lensVao)
  gl.bindBuffer(gl.ARRAY_BUFFER, square); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0)
  gl.bindVertexArray(null)

  // ── Soft shade where things meet the ground ───────────────
  const AO = { x: -240, z: -240, w: 520, d: 480 }
  const aoTexture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, aoTexture)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, contactShade(city.footprints, AO, detail === 'high' ? 2048 : 1024))
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  // ── Shadow map ────────────────────────────────────────────
  const MAP = detail === 'high' ? 2048 : 1024
  const shadowTexture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, shadowTexture)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, MAP, MAP, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL)
  const shadowTarget = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTexture, 0)
  gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)

  // ── The lens: drawn to a picture first, then through glass ─
  let lens = detail === 'high'
  const lensTarget = gl.createFramebuffer(), lensResolve = gl.createFramebuffer()
  const lensColor = gl.createRenderbuffer(), lensDepth = gl.createRenderbuffer()
  let lensTexture: WebGLTexture | null = null
  let W = 1, H = 1, pw = 1, ph = 1, ratio = 1, scale = 1

  const allocate = () => {
    pw = Math.max(1, Math.round(W * ratio * scale)); ph = Math.max(1, Math.round(H * ratio * scale))
    canvas.width = pw; canvas.height = ph
    if (detail !== 'high') return
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number)
    gl.bindRenderbuffer(gl.RENDERBUFFER, lensColor); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, pw, ph)
    gl.bindRenderbuffer(gl.RENDERBUFFER, lensDepth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, pw, ph)
    gl.bindFramebuffer(gl.FRAMEBUFFER, lensTarget)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, lensColor)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, lensDepth)
    gl.deleteTexture(lensTexture); lensTexture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, lensTexture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, pw, ph)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, lensResolve)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, lensTexture, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  const identity = matrix(0, 0, 0, 0, 0, 0)
  const view = new Float32Array(16), sunView = new Float32Array(16)
  const carData = new Float32Array(CARS * 8), teamData = new Float32Array((WELCOME.length + POSTS.length + 1) * 8), crowdData = new Float32Array(seatCount * 8)
  let crowdShown = -1
  let lead: V3 = [0, 0, 0], jet: V3 = [0, 0, 0]

  const models = (program: Program, planeAt: Float32Array, roofAt: Float32Array | null, near: boolean) => {
    const plain = (model: Model, at: Float32Array) => {
      gl.uniformMatrix4fv(program.u.uModel, false, at)
      gl.vertexAttrib4f(3, 0, 0, 0, 1); gl.vertexAttrib4f(4, 0, 0, -1, 0)
      gl.bindVertexArray(model.vao); gl.drawArrays(gl.TRIANGLES, 0, model.count)
    }
    plain(ground, identity); plain(plane, planeAt)
    if (roofAt) plain(roof, roofAt)
    gl.uniformMatrix4fv(program.u.uModel, false, identity)
    for (const model of near ? [cars, team, seats, crowd] : [cars, team]) {
      if (!model.n) continue
      gl.bindVertexArray(model.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, model.count, model.n)
    }
  }

  const draw = (picture: Picture) => {
    const { scene, clock } = picture, { shot } = scene
    const light: Light = lightAt(scene.time)

    // ── Where everything is ─────────────────────────────────
    for (let i = 0; i < CARS; i++) {
      const s = scene.lead - i * CAR_GAP, p = ROUTE.at(s), [yaw, climb] = ROUTE.aim(s)
      if (i === 0) lead = p
      carData.set([p[0], p[1] + 0.06, p[2], 1, yaw, climb, -1, 0], i * 8)
    }
    fill(cars, carData, CARS)

    let n = 0
    const person = (p: V3, yaw: number, paint: number, size = 1.12) => { teamData.set([p[0], p[1] + 0.03, p[2], size, yaw, 0, paint, 0], n++ * 8) }
    WELCOME.forEach((p, i) => person(p, i, MAT.team))
    for (const p of POSTS) person(p, 0, MAT.team)
    if (scene.walk > 0.01 && scene.walk < 0.99) {
      const k = scene.walk, z = PLANE_STAND[2] + 2 + k * 14.4
      person([PLANE_STAND[0] + 7.3, Math.max(0, 2.35 - k * 15) + Math.abs(Math.sin(k * 40)) * 0.06, z], 0, MAT.white, 1.22)
    }
    fill(team, teamData, n)

    if (Math.abs(crowdShown - scene.crowd) > 0.002) {
      crowdShown = scene.crowd
      let c = 0
      for (let i = 0; i < seatCount; i++) {
        const order = ((i * 7919) % seatCount) / seatCount
        const grow = smooth((scene.crowd * 1.25 - order) * 5)
        if (grow <= 0.01 || i < city.held || (i * 31) % 17 === 0) continue
        const at = i * 4, yaw = city.seats[at + 3]
        crowdData.set([city.seats[at] + Math.cos(yaw) * 0.1, city.seats[at + 1] + 0.1, city.seats[at + 2] - Math.sin(yaw) * 0.1, 0.98 * grow, yaw, 0, -1, 0], c++ * 8)
      }
      fill(crowd, crowdData, c)
    }

    let planeAt: Float32Array
    if (picture.departure >= 0) {
      const s = mix(DEPARTURE.length * 0.4, DEPARTURE.length * 0.665, picture.departure)
      planeAt = fly(DEPARTURE, s, clock); jet = DEPARTURE.at(s)
    } else { planeAt = fly(FLIGHT, scene.flight, clock); jet = FLIGHT.at(scene.flight) }
    const lifted = scene.roof
    const roofAt = lifted < 0.995 ? matrix(HALL[0], lifted * lifted * 120, HALL[2], lifted * 0.18, lifted * 0.12, 0, HALL) : null

    // ── Camera ──────────────────────────────────────────────
    const az = (shot.az + picture.tiltX * 2.4) * Math.PI / 180, el = Math.max(3, shot.el + picture.tiltY * 1.4) * Math.PI / 180
    const eye: V3 = [shot.x + shot.d * Math.cos(el) * Math.sin(az), shot.y + shot.d * Math.sin(el), shot.z + shot.d * Math.cos(el) * Math.cos(az)]
    const f = 1 / Math.tan(FOV / 2)
    const p0 = f * picture.height / W, p1 = f * picture.height / H
    camera(view, eye, [shot.x, shot.y, shot.z], p0, p1, shot.ox, shot.oy, Math.max(2, shot.d * 0.06), shot.d + 900)

    // The sun's own view, wide enough for what the camera can see
    const reach = Math.min(270, Math.max(48, shot.d * 0.92))
    const back = Math.min(1, 60 / shot.d)
    sunCamera(sunView, light.sun, [shot.x + (shot.x - eye[0]) * back * 0.4, 0, shot.z + (shot.z - eye[2]) * back * 0.4], reach, MAP)

    // ── Shadows ─────────────────────────────────────────────
    const near = scene.roof > 0.02
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true)
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget)
    gl.viewport(0, 0, MAP, MAP); gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 3)
    gl.useProgram(programs.shadow.id)
    gl.uniformMatrix4fv(programs.shadow.u.uSunView, false, sunView)
    models(programs.shadow, planeAt, roofAt, near)
    gl.disable(gl.POLYGON_OFFSET_FILL)

    // ── The picture ─────────────────────────────────────────
    // Always by way of the smoothed picture; the glass only blurs when there is time for it.
    const through = detail === 'high', blur = lens && picture.width > W * 0.98 ? scene.soft : 0
    gl.bindFramebuffer(gl.FRAMEBUFFER, through ? lensTarget : null)
    gl.viewport(0, 0, pw, ph)
    if (picture.width < W - 1 || picture.height < H - 1) {
      const sw = picture.width / W * pw, sh = picture.height / H * ph
      gl.enable(gl.SCISSOR_TEST); gl.scissor(Math.floor((pw - sw) / 2) - 1, Math.floor((ph - sh) / 2) - 1, Math.ceil(sw) + 2, Math.ceil(sh) + 2)
    }
    const sky = light.sky.map(c => Math.pow(c, 0.4545))
    gl.clearColor(sky[0], sky[1], sky[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    const { u } = programs.model
    gl.useProgram(programs.model.id)
    gl.uniformMatrix4fv(u.uView, false, view); gl.uniformMatrix4fv(u.uSunView, false, sunView)
    gl.uniform3fv(u.uPaint, light.paint.flat())
    gl.uniform3fv(u.uEye, eye); gl.uniform3fv(u.uSun, light.sun); gl.uniform3fv(u.uShade, light.shade); gl.uniform3fv(u.uSky, light.sky)
    gl.uniform4f(u.uAoArea, AO.x, AO.z, AO.w, AO.d)
    // Far-off map views keep their edges; close scenes fade into the backdrop.
    gl.uniform1f(u.uFog, light.fog * Math.min(1, 190 / shot.d) * (1 - scene.map * 0.75))
    gl.uniform1f(u.uGlow, light.glow); gl.uniform1f(u.uHotel, scene.hotel)
    gl.uniform1f(u.uTexel, 1 / MAP); gl.uniform1f(u.uSoft, Math.min(5, Math.max(1.4, 0.42 * MAP / (2 * reach))))
    const alarm = picture.alarm >= 0 ? picture.alarm : -1
    gl.uniform4f(u.uPulse, POSTS[0][0], POSTS[0][2], alarm < 0 ? 0 : 6 + (alarm % 2.6) * 95, alarm < 0 ? 0 : Math.max(0, 1 - (alarm % 2.6) / 2.6) * 1.5)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shadowTexture); gl.uniform1i(u.uShadow, 0)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, aoTexture); gl.uniform1i(u.uAo, 1)
    models(programs.model, planeAt, roofAt, near)

    // ── The road line ───────────────────────────────────────
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE); gl.depthMask(false)
    const L = programs.line.u
    gl.useProgram(programs.line.id)
    gl.uniformMatrix4fv(L.uView, false, view)
    gl.uniform1f(L.uWidth, scene.line); gl.uniform1f(L.uLift, 0.16 + scene.map * 1.4)
    gl.uniform3fv(L.uColor, light.line); gl.uniform1f(L.uHead, scene.lead + 2); gl.uniform1f(L.uStart, 40)
    gl.uniform1f(L.uDash, mix(4, 14, scene.map)); gl.uniform1f(L.uAlpha, 0.96)
    gl.bindVertexArray(lineVao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, lineCount)

    // ── Light ───────────────────────────────────────────────
    let q = 0
    const glow = (x: number, y: number, z: number, size: number, yaw: number, kind: number, power: number) => {
      if (q < GLOWS) glowData.set([x, y, z, size, yaw, kind, power, 1], q++ * 8)
    }
    if (light.glow > 0.02) {
      for (const [x, y, z] of city.lamps) { glow(x, y - 0.1, z, 1.5, 0, 0, 0.75); if (y < 6) glow(x, 0.2, z, 6.4, 0, 1, 0.3) }
      for (const [x, y, z] of city.runwayLights) glow(x, y, z, 1.4, 0, 0, 0.8)
      for (let i = 0; i < CARS; i++) {
        const [x, y, z] = carData.subarray(i * 8, i * 8 + 3), yaw = carData[i * 8 + 4], c = Math.cos(yaw), s = -Math.sin(yaw)
        glow(x + c * 2.5, y + 0.12, z + s * 2.5, 13, yaw, 2, 0.8)
        glow(x + c * 2.8, y + 0.95, z + s * 2.8, 1.9, 0, 0, 0.8)
      }
      for (const [x, size] of [[0, 15], [-18.6, 10], [18.6, 10]]) glow(HALL[0] + x, 6, HALL[2] - 23.8, size, 0, 0, 0.34 * scene.crowd)
    }
    const halos = q
    // Map markers: officers on duty, and the lead car
    const G = programs.glow.u
    if (scene.map > 0.02) {
      const size = mix(3.4, 4.6, scene.map)
      POSTS.forEach((p, i) => {
        const calling = i === 0 && alarm >= 0
        glow(p[0], p[1] + 2, p[2], calling ? size * (1.5 + 0.35 * Math.sin(alarm * 7)) : size, 0, 3, Math.min(1, scene.map * 1.7))
      })
      glow(lead[0], lead[1] + 3, lead[2], mix(5, 9, scene.map), 0, 3, Math.min(1, scene.map * 1.7))
    }
    if (q) {
      gl.useProgram(programs.glow.id)
      gl.uniformMatrix4fv(G.uView, false, view); gl.uniform2f(G.uProj, p0, p1); gl.uniform2f(G.uPixel, 2 / W, 2 / H)
      gl.bindBuffer(gl.ARRAY_BUFFER, glowBuffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, glowData, 0, q * 8)
      gl.bindVertexArray(glowVao)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      if (halos) {
        gl.uniform3f(G.uColor, 1, 0.5, 0.2); gl.uniform1f(G.uPower, light.glow)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, halos)
      }
      if (q > halos) {
        gl.disable(gl.DEPTH_TEST)
        gl.bindBuffer(gl.ARRAY_BUFFER, glowBuffer)
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, halos * 32); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, halos * 32 + 16)
        gl.uniform3f(G.uColor, 1, 0.153, 0.014); gl.uniform1f(G.uPower, 1)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, q - halos)
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16)
      }
    }

    if (through) {
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, lensTarget); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, lensResolve)
      gl.blitFramebuffer(0, 0, pw, ph, 0, 0, pw, ph, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.useProgram(programs.lens.id)
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, lensTexture)
      gl.uniform1i(programs.lens.u.uPicture, 0); gl.uniform2f(programs.lens.u.uPixel, 1 / pw, 1 / ph)
      gl.uniform1f(programs.lens.u.uFocus, 0.5 + shot.oy / 2); gl.uniform1f(programs.lens.u.uBlur, ph * 0.0125 * blur)
      gl.bindVertexArray(lensVao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    gl.bindVertexArray(null); gl.depthMask(true)
  }

  return {
    draw,
    resize(width, height, density) { W = width; H = height; ratio = density; allocate() },
    locate([x, y, z]) {
      const w = view[3] * x + view[7] * y + view[11] * z + view[15]
      if (w <= 0) return null
      const cx = (view[0] * x + view[4] * y + view[8] * z + view[12]) / w, cy = (view[1] * x + view[5] * y + view[9] * z + view[13]) / w
      return [(cx * 0.5 + 0.5) * W, (0.5 - cy * 0.5) * H]
    },
    leadCar: () => lead,
    aircraft: () => jet,
    lighten() {
      if (lens) { lens = false; return true }
      // Never below what still looks clean on this screen
      const least = Math.min(1, 0.85 / ratio)
      if (scale <= least) return false
      scale = Math.max(least, scale - 0.18); allocate(); return true
    },
    dispose() { gl.getExtension('WEBGL_lose_context')?.loseContext() },
  }
}

function fly(path: Path, s: number, clock: number): Float32Array {
  const p = path.at(s), [yaw, climb] = path.aim(s, 6), [ahead] = path.aim(s + 8, 6)
  const airborne = smooth((p[1] - 3) / 14)
  const turnRate = Math.atan2(Math.sin(ahead - yaw), Math.cos(ahead - yaw))
  // Nose up as it settles; a breath of movement in the air
  return matrix(p[0], p[1] + Math.sin(clock * 0.9) * 0.35 * airborne, p[2], yaw, climb * 0.55 + airborne * 0.075, turnRate * airborne * 1.2 + Math.sin(clock * 0.6) * 0.025 * airborne)
}

/** Turn by heading, climb and bank, then move. `about` keeps a shape turning on its own centre. */
function matrix(x: number, y: number, z: number, yaw: number, climb: number, bank: number, about?: V3): Float32Array {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(climb), sp = Math.sin(climb), cr = Math.cos(bank), sr = Math.sin(bank)
  // columns of  yaw · climb · bank
  const m = new Float32Array([
    cy * cp, sp, -sy * cp, 0,
    -cy * sp * cr + sy * sr, cp * cr, sy * sp * cr + cy * sr, 0,
    cy * sp * sr + sy * cr, -cp * sr, -sy * sp * sr + cy * cr, 0,
    x, y, z, 1,
  ])
  if (about) {
    const [ax, ay, az] = about
    m[12] = x - (m[0] * ax + m[4] * ay + m[8] * az); m[13] = y - (m[1] * ax + m[5] * ay + m[9] * az); m[14] = z - (m[2] * ax + m[6] * ay + m[10] * az)
  }
  return m
}

function basis(out: Float32Array, right: V3, up: V3, back: V3, at: V3) {
  const dot = (a: V3) => -(a[0] * at[0] + a[1] * at[1] + a[2] * at[2])
  out.set([right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, dot(right), dot(up), dot(back), 1])
}

function axes(back: V3): [V3, V3] {
  const h = Math.hypot(back[0], back[2]) || 1e-5
  const right: V3 = [back[2] / h, 0, -back[0] / h]
  return [right, [back[1] * right[2], back[2] * right[0] - back[0] * right[2], -back[1] * right[0]]]
}

function multiply(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>) {
  const m = new Float32Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) m[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]
  out.set(m)
}

const look = new Float32Array(16)

function camera(out: Float32Array, eye: V3, at: V3, p0: number, p1: number, ox: number, oy: number, near: number, far: number) {
  const d = Math.hypot(eye[0] - at[0], eye[1] - at[1], eye[2] - at[2])
  const back: V3 = [(eye[0] - at[0]) / d, (eye[1] - at[1]) / d, (eye[2] - at[2]) / d]
  const [right, up] = axes(back)
  basis(look, right, up, back, eye)
  multiply(out, [p0, 0, 0, 0, 0, p1, 0, 0, -ox, -oy, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0], look)
}

function sunCamera(out: Float32Array, sun: V3, at: V3, reach: number, size: number) {
  const [right, up] = axes(sun)
  // Move in whole texels, so edges hold still while the camera travels
  const texel = 2 * reach / size, snap = (axis: V3) => { const v = axis[0] * at[0] + axis[1] * at[1] + axis[2] * at[2]; return Math.round(v / texel) * texel - v }
  const a = snap(right), b = snap(up)
  const c: V3 = [at[0] + right[0] * a + up[0] * b, at[1] + right[1] * a + up[1] * b, at[2] + right[2] * a + up[2] * b]
  const D = 420
  basis(look, right, up, sun, [c[0] + sun[0] * D, c[1] + sun[1] * D, c[2] + sun[2] * D])
  multiply(out, [1 / reach, 0, 0, 0, 0, 1 / reach, 0, 0, 0, 0, -2 / (2 * D), 0, 0, 0, -1, 1], look)
}

/** Paint every footprint as a soft dark patch, once, on an ordinary 2D canvas. */
function contactShade(prints: { x: number; z: number; w: number; d: number; yaw: number }[], area: { x: number; z: number; w: number; d: number }, size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = size; canvas.height = size
  const c = canvas.getContext('2d')
  if (!c) return canvas
  c.fillStyle = '#fff'; c.fillRect(0, 0, size, size)
  const kx = size / area.w, kz = size / area.d, AWAY = size * 4
  // The blur comes from the shadow of a shape drawn off the edge: every browser can do that.
  c.shadowOffsetX = AWAY; c.fillStyle = '#000'
  for (const [blur, alpha] of [[2.2, 0.34], [7, 0.36]]) {
    c.shadowBlur = blur * kx * 2; c.shadowColor = `rgba(0,0,0,${alpha})`
    for (const p of prints) {
      const x = (p.x - area.x) * kx - AWAY, z = (p.z - area.z) * kz
      c.beginPath()
      if (p.w < 0) c.ellipse(x, z, -p.w * kx, -p.w * kz, 0, 0, Math.PI * 2)
      else c.rect(x - p.w * kx / 2, z - p.d * kz / 2, p.w * kx, p.d * kz)
      c.fill()
    }
  }
  return canvas
}
