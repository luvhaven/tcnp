const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// The colours of "The Route", as [light, dark]. Officers read these screens
// outdoors, so every pair below is calculated and may not fall under its minimum.
const TOKENS = {
  background: ['210 26.7% 94.1%', '213.3 22% 8%'],
  foreground: ['213.3 20% 8.8%', '210 20% 96.1%'],
  card: ['0 0% 100%', '212 20.5% 14.3%'],
  'card-elevated': ['0 0% 100%', '211.4 18.9% 21.8%'],
  'card-foreground': ['213.3 20% 8.8%', '210 20% 96.1%'],
  popover: ['0 0% 100%', '211.4 18.9% 21.8%'],
  'popover-foreground': ['213.3 20% 8.8%', '210 20% 96.1%'],
  primary: ['21 100% 55.1%', '21 100% 55.1%'],
  'primary-foreground': ['25.7 21.2% 6.5%', '25.7 21.2% 6.5%'],
  'primary-text': ['22.9 100% 33.9%', '21.9 100% 69.4%'],
  'primary-press': ['21.3 90.2% 47.8%', '20.1 100% 62.5%'],
  'primary-wash': ['22.5 100% 93.7%', '26.3 50.6% 15.9%'],
  secondary: ['210 21.7% 91%', '211.4 18.9% 21.8%'],
  'secondary-foreground': ['213.3 20% 8.8%', '210 20% 96.1%'],
  muted: ['210 21.7% 91%', '211.4 18.9% 21.8%'],
  'muted-foreground': ['210 12.6% 34.1%', '210 14.1% 72.2%'],
  accent: ['210 21.7% 91%', '211.4 18.9% 21.8%'],
  'accent-foreground': ['213.3 20% 8.8%', '210 20% 96.1%'],
  destructive: ['357.9 79.6% 42.4%', '357.9 69.5% 48.8%'],
  'destructive-foreground': ['0 0% 100%', '0 0% 100%'],
  'destructive-text': ['357.7 79.9% 39%', '2.8 100% 79.2%'],
  'destructive-wash': ['0 77.8% 94.7%', '357.1 44.1% 18.2%'],
  'destructive-deep': ['357.3 80% 27.5%', '357.3 80% 27.5%'],
  border: ['210 18.9% 85.5%', '211.3 17.8% 25.3%'],
  input: ['211.4 8.6% 52.4%', '210 10.8% 56.5%'],
  ring: ['213.3 20% 8.8%', '0 0% 100%'],
  marker: ['22.2 100% 45.1%', '21 100% 55.1%'],
  success: ['147.5 64.9% 29%', '146.7 56.8% 31.8%'],
  'success-foreground': ['0 0% 100%', '0 0% 100%'],
  'success-text': ['147 65.9% 26.5%', '146.4 59.1% 64.5%'],
  'success-wash': ['143.3 42.9% 91.8%', '151.9 43.2% 14.5%'],
  warning: ['43.1 100% 59%', '43.1 100% 59%'],
  'warning-foreground': ['41.5 100% 5.1%', '41.5 100% 5.1%'],
  'warning-text': ['41.5 100% 21.6%', '42.9 100% 70.4%'],
  'warning-wash': ['43.9 100% 89%', '44 58.4% 15.1%'],
  'warning-edge': ['41.8 100% 29%', '42.2 66.7% 44.7%'],
  info: ['210 16.7% 28.2%', '210 14.1% 72.2%'],
  'info-foreground': ['0 0% 100%', '213.3 22% 8%'],
  'info-text': ['210 16.7% 28.2%', '208.2 17.2% 80.6%'],
  'info-wash': ['210 21.7% 91%', '211.4 18.9% 21.8%'],
  hood: ['216 29.4% 3.3%', '216 29.4% 3.3%'],
  'hood-2': ['212.3 22% 11.6%', '212.3 22% 11.6%'],
  'hood-line': ['211.4 17.4% 23.7%', '211.4 17.4% 23.7%'],
  'hood-edge': ['211.3 9.9% 54.3%', '211.3 9.9% 54.3%'],
  'hood-foreground': ['0 0% 100%', '0 0% 100%'],
  'hood-muted': ['210 14.7% 73.3%', '210 14.7% 73.3%'],
}

// [colour, ground, minimum, light, dark]. Words need 4.5; outlines of controls and
// drawings need 3. The last five are steps between surfaces and have no minimum.
const PAIRS = [
  ['foreground', 'background', 4.5, 15.86, 16.91],
  ['foreground', 'card', 4.5, 18.16, 14.33],
  ['foreground', 'muted', 4.5, 14.73, 11.06],
  ['muted-foreground', 'background', 4.5, 6.44, 9.18],
  ['muted-foreground', 'card', 4.5, 7.38, 7.78],
  ['muted-foreground', 'muted', 4.5, 5.98, 6.01],
  ['primary-foreground', 'primary', 4.5, 6.60, 6.60],
  ['primary-foreground', 'primary-press', 4.5, 5.32, 7.58],
  ['primary-text', 'background', 4.5, 5.16, 8.97],
  ['primary-text', 'card', 4.5, 5.91, 7.60],
  ['primary-text', 'muted', 4.5, 4.79, 5.87],
  ['primary-text', 'primary-wash', 4.5, 5.12, 6.86],
  ['marker', 'background', 3, 3.24, 6.45],
  ['marker', 'card', 3, 3.71, 5.47],
  ['input', 'background', 3, 3.27, 5.68],
  ['input', 'card', 3, 3.75, 4.81],
  ['input', 'muted', 3, 3.04, 3.71],
  ['destructive-foreground', 'destructive', 4.5, 6.13, 5.14],
  ['destructive-foreground', 'destructive-deep', 4.5, 10.72, 10.72],
  ['destructive-text', 'background', 4.5, 6.05, 9.07],
  ['destructive-text', 'card', 4.5, 6.93, 7.69],
  ['destructive-text', 'destructive-wash', 4.5, 5.85, 7.35],
  ['foreground', 'destructive-wash', 4.5, 15.33, 13.69],
  ['warning-text', 'background', 4.5, 6.80, 13.09],
  ['warning-text', 'card', 4.5, 7.79, 11.09],
  ['warning-text', 'warning-wash', 4.5, 6.88, 9.04],
  ['foreground', 'warning-wash', 4.5, 16.03, 11.68],
  ['warning-foreground', 'warning', 4.5, 11.67, 11.67],
  ['warning-edge', 'card', 3, 5.00, 5.42],
  ['success-text', 'background', 4.5, 5.35, 10.74],
  ['success-text', 'card', 4.5, 6.13, 9.10],
  ['success-text', 'success-wash', 4.5, 5.31, 7.77],
  ['success-foreground', 'success', 4.5, 5.36, 4.99],
  ['info-text', 'info-wash', 4.5, 7.58, 7.59],
  ['hood-foreground', 'hood', 4.5, 20.05, 20.05],
  ['hood-muted', 'hood', 4.5, 10.30, 10.30],
  ['hood-muted', 'hood-2', 4.5, 8.71, 8.71],
  ['hood-edge', 'hood', 3, 5.71, 5.71],
  ['primary', 'hood', 3, 7.00, 7.00],
  ['card', 'background', 0, 1.15, 1.18],
  ['muted', 'card', 0, 1.23, 1.30],
  ['popover', 'card', 0, 1.00, 1.30],
  ['background', 'hood', 0, 17.51, 1.08],
  ['border', 'card', 0, 1.41, 1.48],
]

const rgb = triplet => {
  const [h, s, l] = triplet.split(' ').map(parseFloat).map((v, i) => i ? v / 100 : v)
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l)
  // Rounded to the byte a screen shows, which is how the design measured them.
  return [0, 8, 4].map(n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))) / 255)
}
const luminance = colour => { const [r, g, b] = colour.map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

const check = (tokens, theme) => {
  const wrong = []
  for (const [colour, ground, needs, ...expected] of PAIRS) {
    const value = contrast(rgb(tokens[colour][theme]), rgb(tokens[ground][theme]))
    if (value < needs) wrong.push(`${colour} on ${ground}: ${value.toFixed(2)}, needs ${needs}`)
    else if (Math.abs(value - expected[theme]) > 0.0051) wrong.push(`${colour} on ${ground}: ${value.toFixed(2)}, the design says ${expected[theme]}`)
  }
  return wrong
}

for (const [theme, name] of ['light', 'dark'].entries()) {
  test(`${name}: every pair of the design reaches its contrast`, () => assert.deepEqual(check(TOKENS, theme), []))
}

test('the check does fail when a colour is too weak', () => {
  // White lettering on the orange, the mistake this release has to avoid.
  const weak = check({ ...TOKENS, 'primary-foreground': ['0 0% 100%', '0 0% 100%'] }, 0)
  assert.match(weak.join('\n'), /primary-foreground on primary: 2\.8\d, needs 4\.5/)
})

// app/globals.css gets these values in the colour release. Until then there is
// nothing to compare; from then on the file and this table must agree.
const file = process.env.ROUTE_TOKENS_CSS || path.join(__dirname, '..', 'app', 'globals.css')
const all = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
const css = all.slice(all.indexOf('@layer base'))
const skip = !/--hood:/.test(css) && 'app/globals.css does not have the Route colours yet'
const block = selector => new RegExp(`^  ${selector.replace('.', '\\.')} \\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? ''
const read = text => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]))

test('globals.css stores exactly these colours, in both themes', { skip }, () => {
  const light = read(block(':root'))
  const dark = { ...light, ...read(block('.dark')) }
  for (const [name, [inLight, inDark]] of Object.entries(TOKENS)) {
    assert.equal(light[name], inLight, `--${name} in the light theme`)
    assert.equal(dark[name], inDark, `--${name} in the dark theme`)
  }
})

test('the hood points the surface names at its own colours, after the dark theme', { skip }, () => {
  const hood = read(block('.hood'))
  assert.deepEqual(hood, {
    background: 'var(--hood)', card: 'var(--hood-2)', muted: 'var(--hood-2)', border: 'var(--hood-line)',
    input: 'var(--hood-edge)', 'muted-foreground': 'var(--hood-muted)', sf: 'var(--hood)',
  })
  // Same weight as .dark, which is on the same element, so the order decides.
  assert.ok(css.indexOf('  .hood {') > css.indexOf('  .dark {'))
})
