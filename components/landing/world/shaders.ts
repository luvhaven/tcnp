/** Everything the graphics chip runs. Colours are linear until the last line. */

const PLACE = /* glsl */ `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec4 aDat;
layout(location=3) in vec4 iPos; // where, and how big
layout(location=4) in vec4 iRot; // heading, climb, repaint (-1 keeps the paint)
uniform mat4 uModel;
vec3 turn(vec3 p) {
  float c = cos(iRot.y), s = sin(iRot.y);
  p = vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z);
  c = cos(iRot.x); s = sin(iRot.x);
  return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}
vec3 place(vec3 p) { return (uModel * vec4(turn(p * iPos.w) + iPos.xyz, 1.0)).xyz; }
`

export const SHADOW_VS = /* glsl */ `#version 300 es
precision highp float;
${PLACE}
uniform mat4 uSunView;
void main() { gl_Position = uSunView * vec4(place(aPos), 1.0); }
`
export const SHADOW_FS = /* glsl */ `#version 300 es
precision mediump float;
void main() {}
`

export const MODEL_VS = /* glsl */ `#version 300 es
precision highp float;
${PLACE}
uniform mat4 uView;
uniform mat4 uSunView;
uniform vec3 uPaint[16];
out vec3 vPos;
out vec3 vNor;
out vec3 vSun;
flat out vec3 vCol;
flat out vec3 vDat;
void main() {
  vPos = place(aPos);
  vNor = mat3(uModel) * turn(aNor);
  int mat = iRot.z >= 0.0 && aDat.x > 13.5 ? int(iRot.z) : int(aDat.x);
  vCol = uPaint[mat];
  vDat = vec3(float(mat), aDat.y, aDat.z);
  vec4 s = uSunView * vec4(vPos, 1.0);
  vSun = s.xyz * 0.5 + 0.5;
  gl_Position = uView * vec4(vPos, 1.0);
}
`

/** `mirrored` is the half-size picture under the water: fewer looks at the shadows, and nothing below the surface. */
export const modelFs = (mirrored: boolean) => /* glsl */ `#version 300 es
#define TAPS ${mirrored ? 2 : 8}
precision highp float;
precision highp sampler2DShadow;
in vec3 vPos;
in vec3 vNor;
in vec3 vSun;
flat in vec3 vCol;
flat in vec3 vDat;
uniform vec3 uEye;
uniform vec3 uSun;
uniform vec3 uShade;
uniform vec3 uSky;
uniform vec4 uAoArea;
uniform float uFog;
uniform float uGlow;
uniform float uHotel;
uniform float uTexel;
uniform float uSoft;
uniform vec4 uPulse; // x, z, radius, strength
uniform sampler2DShadow uShadow;
uniform sampler2D uAo;
uniform sampler2D uMirror;
uniform vec2 uScreen;
uniform float uWet;    // rain on the runway
uniform float uWater;  // the lagoon as a mirror
uniform float uFloor;  // nothing below this height, for the mirrored picture
out vec4 frag;

const vec3 WARM = vec3(1.0, 0.8, 0.56);

float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float sunlight(float ndl) {
  if (vSun.x < 0.0 || vSun.x > 1.0 || vSun.y < 0.0 || vSun.y > 1.0 || vSun.z > 1.0) return 1.0;
  float z = vSun.z - mix(0.0016, 0.0005, clamp(ndl, 0.0, 1.0));
  float a = hash(vec3(gl_FragCoord.xy, 1.0)) * 6.2832;
  float sum = 0.0;
  // Taps on a turning spiral: soft edges without visible steps.
  for (int i = 0; i < TAPS; i++) {
    float r = sqrt((float(i) + 0.5) / float(TAPS)) * uSoft * uTexel;
    float t = a + float(i) * 2.39996;
    sum += texture(uShadow, vec3(vSun.xy + vec2(cos(t), sin(t)) * r, z));
  }
  return sum / float(TAPS);
}

void main() {
  ${mirrored ? 'if (vPos.y < uFloor) discard;' : ''}
  vec3 n = normalize(vNor);
  float ndl = dot(n, uSun);
  float lit = clamp(ndl / max(uSun.y, 0.35), 0.0, 1.22) * sunlight(ndl);
  float mat = vDat.x;

  float ao = mix(0.74, 1.0, smoothstep(0.0, 4.5, vPos.y));
  if (n.y > 0.5) {
    ao = 1.0;
    if (vPos.y > -0.2 && vPos.y < 0.4) ao = texture(uAo, (vPos.xz - uAoArea.xy) / uAoArea.zw).r;
  }
  vec3 shade = uShade * mix(0.82, 1.08, n.y * 0.5 + 0.5);
  vec3 col = vCol * mix(shade, vec3(1.0), lit) * ao;

  vec3 eye = normalize(uEye - vPos);
  float far = distance(uEye, vPos);

  // Windows, cut into the walls of every block
  if (vDat.y > 0.5 && abs(n.y) < 0.3) {
    float along = dot(vPos.xz, vec2(-n.z, n.x));
    vec2 size = vDat.y > 1.5 ? vec2(2.3, 2.5) : vec2(1.7, 2.0);
    vec2 g = vec2(along, vPos.y - (vDat.y > 1.5 ? 6.0 : 0.5)) / size;
    vec2 cell = floor(g), f = fract(g), w = fwidth(g) * 0.75;
    vec2 lo = vDat.y > 1.5 ? vec2(0.12, 0.2) : vec2(0.22, 0.28), hi = 1.0 - vec2(lo.x, 0.2);
    vec2 in2 = smoothstep(lo - w, lo + w, f) * (1.0 - smoothstep(hi - w, hi + w, f));
    float win = in2.x * in2.y * step(0.5, vPos.y) * (1.0 - smoothstep(0.35, 0.9, max(w.x, w.y)));
    float h = hash(vec3(cell, vDat.z + floor(n.x * 3.0) * 7.0));
    col = mix(col, col * 0.66, win * 0.75);
    float on = vDat.y > 1.5 ? step(h, uHotel) : step(h, uGlow * 0.34);
    float bright = (0.55 + 0.6 * fract(h * 17.0)) * (vDat.y > 1.5 ? 1.25 : 0.9);
    col = mix(col, mix(WARM, vec3(1.0, 0.92, 0.8), fract(h * 31.0)) * bright, win * on * (vDat.y > 1.5 ? 1.0 : uGlow));
  }

  // Lacquer on the cars and glass
  if (mat > 6.5 && mat < 8.5) {
    vec3 h = normalize(uSun + eye);
    float spec = pow(max(dot(n, h), 0.0), 60.0);
    float rim = pow(1.0 - max(dot(n, eye), 0.0), 3.0);
    col += (vec3(1.0, 0.97, 0.93) * spec * 0.8 * lit + uSky * rim * 0.5) * (1.0 - uGlow * 0.6);
    col += uSky * max(n.y, 0.0) * 0.1 * (1.0 - uGlow);
  }
  if (mat > 0.5 && mat < 1.5) {
    // The lagoon: slow bands of light
    float wave = sin(vPos.x * 0.55 + vPos.z * 0.21) * sin(vPos.z * 0.47 - vPos.x * 0.13);
    col *= 1.0 + 0.045 * wave * (1.0 - smoothstep(120.0, 320.0, far));
  }
  if (mat > 12.5 && mat < 13.5) col = mix(col, vec3(1.0, 0.88, 0.7) * 1.5, uGlow);

  // What stands above it, seen in wet tarmac or in the lagoon
  bool field = mat < 0.5 && vPos.x < -92.0, road = (mat > 4.5 && mat < 6.5) || field, water = mat > 0.5 && mat < 1.5;
  float gloss = field ? uWet * 0.8 : road ? uWet : water ? uWater : 0.0;
  if (${mirrored ? 'false' : 'gloss > 0.01 && n.y > 0.9'}) {
    vec2 uv = gl_FragCoord.xy / uScreen;
    float near = 60.0 / max(far, 12.0);
    float ripple = water ? sin(vPos.x * 1.7 + vPos.z * 0.9) * sin(vPos.z * 1.3) : hash(vec3(floor(vPos.xz * 5.0), 2.0)) - 0.5;
    uv += vec2(ripple * 0.0026, ripple * 0.008) * near;
    vec3 seen = vec3(0.0);
    for (int i = 0; i < 6; i++) seen += pow(texture(uMirror, uv - vec2(0.0, float(i) * (water ? 0.002 : 0.0042) * near)).rgb, vec3(2.2)) * (0.29 - float(i) * 0.049);
    float glance = pow(1.0 - max(eye.y, 0.0), water ? 3.0 : 2.0);
    float puddle = water ? 1.0 : 0.6 + 0.4 * smoothstep(0.35, 0.62, 0.5 + 0.25 * sin(vPos.x * 0.21 + sin(vPos.z * 0.37)) + 0.25 * sin(vPos.z * 0.33 + vPos.x * 0.07));
    // The further the thing is above the ground, the weaker its image
    col = mix(col, seen * (water ? 1.0 : 0.46), clamp(glance * gloss * puddle, 0.0, 0.9));
  }

  if (uPulse.w > 0.001) {
    float d = distance(vPos.xz, uPulse.xy);
    float ring = smoothstep(uPulse.z - 26.0, uPulse.z, d) * (1.0 - smoothstep(uPulse.z, uPulse.z + 1.6, d));
    col += vec3(1.0, 0.13, 0.0) * ring * ring * uPulse.w;
  }

  float fog = 1.0 - exp(-pow(max(far - 40.0, 0.0) * uFog, 2.0));
  col = mix(col, uSky, fog);
  col = pow(max(col, 0.0), vec3(0.4545));
  frag = vec4(col + (hash(vec3(gl_FragCoord.xy, 3.0)) - 0.5) / 255.0, 1.0);
}
`

/** The road line: solid behind the lead car, dashes ahead. */
export const LINE_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec4 aPos; // xyz, distance along
layout(location=1) in vec2 aOut; // sideways
uniform mat4 uView;
uniform float uWidth;
uniform float uLift;
out float vS;
void main() {
  vS = aPos.w;
  gl_Position = uView * vec4(aPos.x + aOut.x * uWidth, aPos.y + uLift, aPos.z + aOut.y * uWidth, 1.0);
}
`
export const LINE_FS = /* glsl */ `#version 300 es
precision highp float;
in float vS;
uniform vec3 uColor;
uniform float uHead;
uniform float uStart;
uniform float uDash;
uniform float uAlpha;
out vec4 frag;
void main() {
  if (vS < uStart) discard;
  float w = fwidth(vS);
  float f = abs(fract(vS / uDash) - 0.5) * uDash;
  float dash = 1.0 - smoothstep(uDash * 0.27 - w, uDash * 0.27 + w, f);
  float a = mix(1.0, dash, smoothstep(uHead - w, uHead + w, vS));
  frag = vec4(pow(uColor, vec3(0.4545)), a * uAlpha);
}
`

/** Light itself: halos that face the camera, pools on the ground, headlamp beams, map markers. */
export const GLOW_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 iPos; // where, size
layout(location=2) in vec4 iKind; // heading, kind, strength, spare
uniform mat4 uView;
uniform vec2 uPixel;
uniform vec2 uProj;
out vec2 vUv;
flat out vec3 vKind;
void main() {
  vUv = aCorner;
  vKind = iKind.yzw;
  if (iKind.y < 0.5 || iKind.y > 2.5) {
    vec4 p = uView * vec4(iPos.xyz, 1.0);
    // Markers keep their size on screen, halos shrink with distance.
    vec2 half2 = iKind.y > 2.5 ? uPixel * iPos.w * p.w : uProj * iPos.w * vec2(max(iKind.w, 1.0), max(-iKind.w, 1.0));
    p.xy += aCorner * half2;
    gl_Position = p;
  } else {
    vec2 q = iKind.y > 1.5 ? vec2((aCorner.x * 0.5 + 0.5) * iPos.w, aCorner.y * iPos.w * 0.4) : aCorner * iPos.w;
    float c = cos(iKind.x), s = sin(iKind.x);
    gl_Position = uView * vec4(iPos.x + q.x * c + q.y * s, iPos.y, iPos.z - q.x * s + q.y * c, 1.0);
  }
}
`
export const GLOW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
flat in vec3 vKind;
uniform vec3 uColor;
uniform float uPower;
out vec4 frag;
void main() {
  float d = length(vUv), a;
  if (vKind.x > 2.5) {
    // A solid marker with a pale rim
    float w = fwidth(d);
    float disc = 1.0 - smoothstep(0.62 - w, 0.62 + w, d);
    float rim = 1.0 - smoothstep(0.9 - w, 0.9 + w, d);
    vec3 ink = pow(uColor, vec3(0.4545));
    vec3 c = vKind.z > 0.5 ? mix(vec3(1.0), ink, disc) : mix(vec3(0.05), vec3(1.0), disc);
    frag = vec4(c * rim, rim) * vKind.y;
    return;
  }
  if (vKind.x > 1.5) {
    float u = vUv.x * 0.5 + 0.5, spread = mix(0.16, 1.0, u);
    a = (1.0 - smoothstep(0.0, spread, abs(vUv.y))) * pow(1.0 - u, 1.4) * smoothstep(0.0, 0.05, u) * 0.8;
  } else a = pow(max(1.0 - d, 0.0), 2.2);
  a *= vKind.y * uPower;
  frag = vec4(pow(uColor, vec3(0.4545)) * a, 0.0);
}
`

/** The miniature look: sharp across the middle, soft at the top and bottom edges. */
export const LENS_VS = /* glsl */ `#version 300 es
layout(location=0) in vec2 aCorner;
out vec2 vUv;
void main() { vUv = aCorner * 0.5 + 0.5; gl_Position = vec4(aCorner, 0.0, 1.0); }
`
export const LENS_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uPicture;
uniform vec2 uPixel;
uniform float uFocus;
uniform float uBlur;
out vec4 frag;
void main() {
  float off = abs(vUv.y - uFocus);
  float r = smoothstep(0.16, 0.62, off) * uBlur;
  if (r < 0.6) { frag = texture(uPicture, vUv); return; }
  vec3 sum = vec3(0.0); float total = 0.0;
  for (int i = 0; i < 20; i++) {
    float k = sqrt((float(i) + 0.5) / 20.0), t = float(i) * 2.39996;
    vec3 c = texture(uPicture, vUv + vec2(cos(t), sin(t)) * k * r * uPixel).rgb;
    // Bright points spread more than dull ones, as they do through glass.
    float w = 1.0 + 3.0 * pow(max(c.r, max(c.g, c.b)), 6.0);
    sum += c * w; total += w;
  }
  frag = vec4(sum / total, 1.0);
}
`

/** The headline as real letters: thin sheets stacked into a solid, standing on the runway. */
export const TITLE_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec2 aCorner;
uniform mat4 uView;
uniform vec3 uBase;  // middle of the foot
uniform vec3 uSide;  // half the width, along the letters
uniform vec3 uBack;  // the thickness, away from the reader
uniform float uTall;
uniform float uSink;
uniform float uSheets;
out vec2 vUv;
out float vY;
flat out float vDepth;
void main() {
  vUv = vec2(aCorner.x * 0.5 + 0.5, 0.5 - aCorner.y * 0.5);
  vDepth = 1.0 - float(gl_InstanceID) / (uSheets - 1.0);
  vec3 p = uBase + uSide * aCorner.x + uBack * vDepth;
  p.y += (aCorner.y * 0.5 + 0.5) * uTall - uSink * uTall * 1.08;
  vY = p.y;
  gl_Position = uView * vec4(p, 1.0);
}
`
export const TITLE_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
in float vY;
flat in float vDepth;
uniform sampler2D uWords;
uniform vec3 uFront;
uniform vec3 uEdge;
out vec4 frag;
void main() {
  if (vY < 0.0) discard;
  float a = texture(uWords, vUv).r;
  float w = fwidth(a) * 0.7 + 0.001;
  a = smoothstep(0.5 - w, 0.5 + w, a);
  if (a < 0.04) discard;
  vec3 c = vDepth < 0.001 ? uFront * mix(0.86, 1.0, smoothstep(0.0, 9.0, vY)) : uEdge * mix(1.0, 0.45, vDepth);
  frag = vec4(pow(c, vec3(0.4545)), a);
}
`

/** The sky: lighter at the horizon, wherever that falls on the screen. */
export const SKY_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uLow;
uniform vec3 uTop;
uniform float uHorizon;
uniform float uFlip;
out vec4 frag;
void main() {
  float up = (vUv.y * 2.0 - 1.0 - uHorizon) * uFlip;
  vec3 c = mix(uLow, uTop, smoothstep(0.0, 1.5, max(up, 0.0)));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  frag = vec4(pow(c, vec3(0.4545)) + grain / 200.0, 1.0);
}
`
