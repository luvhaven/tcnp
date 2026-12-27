const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const css = fs.readFileSync('app/globals.css', 'utf8').replace(/\r\n/g, '\n')
const readTokens = block => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([\d.]+) ([\d.]+)% ([\d.]+)%;/g)].map(m => [m[1], [+m[2], +m[3], +m[4]]]))
const light = readTokens(css.slice(css.indexOf('TCNP Light Theme'), css.indexOf('.dark {')))
const dark = { ...light, ...readTokens(css.slice(css.indexOf('.dark {'), css.indexOf('}', css.indexOf('.dark {')))) }

const rgb = ([h, s, l]) => {
  s /= 100; l /= 100
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l)
  return [0, 8, 4].map(n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))
}
const luminance = c => { const [r, g, b] = c.map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const tint = (fill, surface, alpha) => fill.map((v, i) => v * alpha + surface[i] * (1 - alpha))

for (const [name, theme] of [['light', light], ['dark', dark]]) {
  test(`${name}: status words are readable on every surface and on their own tint`, () => {
    for (const status of ['destructive', 'success', 'warning', 'info']) {
      const text = rgb(theme[`${status}-text`])
      for (const surface of ['background', 'card', 'popover', 'muted']) {
        const ground = rgb(theme[surface])
        assert.ok(contrast(text, ground) >= 4.5, `${status} on ${surface}: ${contrast(text, ground).toFixed(2)}`)
        // Words in a status colour stand on the page, on a card, or on their own wash.
        for (const alpha of ['background', 'card'].includes(surface) ? [0.05, 0.1] : []) {
          const on = contrast(text, tint(rgb(theme[status]), ground, alpha))
          assert.ok(on >= 4.5, `${status} on its ${alpha * 100}% tint over ${surface}: ${on.toFixed(2)}`)
        }
      }
      assert.ok(contrast(text, rgb(theme[`${status}-wash`])) >= 4.5, `${status} on its wash`)
      assert.ok(contrast(rgb(theme.foreground), rgb(theme[`${status}-wash`])) >= 4.5, `plain words on the ${status} wash`)
      assert.ok(contrast(rgb(theme[`${status}-foreground`]), rgb(theme[status])) >= 4.5, `label on the ${status} fill`)
    }
    for (const surface of ['background', 'card', 'popover', 'muted', 'accent']) {
      assert.ok(contrast(rgb(theme['muted-foreground']), rgb(theme[surface])) >= 4.5, `muted text on ${surface}`)
    }
  })

  test(`${name}: the edge of a field, an off switch and the focus ring can be found`, () => {
    for (const token of ['input', 'ring']) {
      for (const surface of ['background', 'card', 'popover', 'muted']) {
        const on = contrast(rgb(theme[token]), rgb(theme[surface]))
        assert.ok(on >= 3, `${token} on ${surface}: ${on.toFixed(2)}`)
      }
    }
  })
}

test('dark: a highlighted row, a popover and a separator differ from the card under them', () => {
  const lightness = name => dark[name][2]
  assert.ok(lightness('background') < lightness('card'))
  assert.ok(lightness('card') < lightness('popover'))
  assert.ok(lightness('popover') < lightness('border'))
  // A menu is the same grey as --accent, so it carries its own highlight.
  const highlight = readTokens(css.match(/\.dark \.bg-popover \{[^}]*\}/)[0]).accent
  assert.ok(highlight[2] - lightness('popover') >= 10)
  assert.ok(contrast(rgb(dark['popover-foreground']), rgb(highlight)) >= 4.5)
})

test('text-destructive and its variants compile to the text cut; fills keep the fill', async () => {
  const postcss = require('postcss')
  const out = (await postcss([require('tailwindcss')({
    ...require('tailwindcss/loadConfig')(require('node:path').resolve('tailwind.config.ts')),
    content: [{ raw: 'text-destructive hover:text-destructive/80 text-primary text-warning text-destructive-foreground bg-destructive text-muted-foreground' }],
  })]).process('@tailwind utilities;', { from: undefined })).css
  assert.match(out, /\.text-destructive \{[^}]*var\(--destructive-text\)/)
  assert.match(out, /destructive\\\/80[^{]*\{[^}]*var\(--destructive-text\) \/ 0\.8/)
  assert.match(out, /\.text-primary \{[^}]*var\(--primary-text\)/)
  assert.match(out, /\.text-warning \{[^}]*var\(--warning-text\)/)
  assert.match(out, /\.text-destructive-foreground \{[^}]*var\(--destructive-foreground\)/)
  assert.match(out, /\.bg-destructive \{[^}]*var\(--destructive\)/)
  assert.match(out, /\.text-muted-foreground \{[^}]*var\(--muted-foreground\)/)
})

const { cn } = (() => {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/utils.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: mod, exports: mod.exports, require, console, process })
  return mod.exports
})()

test('cn() knows the app\'s own class names, so a text size survives a colour and yields to another size', () => {
  assert.equal(cn('text-body text-muted-foreground'), 'text-body text-muted-foreground')
  assert.equal(cn('text-overline', 'text-destructive'), 'text-overline text-destructive')
  assert.equal(cn('text-title-sm font-semibold', 'text-lg'), 'font-semibold text-lg')
  assert.equal(cn('shadow-elevation-lg', 'shadow-none'), 'shadow-none')
  assert.equal(cn('duration-fast', 'duration-300'), 'duration-300')
  // Every size named in the Tailwind config is registered.
  const config = require('tailwindcss/loadConfig')(require('node:path').resolve('tailwind.config.ts'))
  for (const size of Object.keys(config.theme.extend.fontSize)) {
    assert.equal(cn(`text-${size}`, 'text-foreground'), `text-${size} text-foreground`, size)
    assert.equal(cn(`text-${size}`, 'text-sm'), 'text-sm', size)
  }
})

test('the wider tap area never moves a control that is already placed', () => {
  // `.hit-area { position: relative }` came after Tailwind and pulled the
  // dialog's Close button out of its corner on every touch screen.
  assert.match(css, /:where\(\.hit-area\) \{\s*position: relative;/)
  assert.doesNotMatch(css, /(?<!\()\.hit-area \{[^}]*position: relative/)
  assert.match(fs.readFileSync('components/ui/dialog.tsx', 'utf8'), /hit-area absolute right-2 top-2/)
})

test('phones without dvh or :has() still get a screen height, dialog limits and the same hiding rules', () => {
  assert.match(css, /--app-h: 100vh;[\s\S]*?@supports \(height: 100dvh\) \{\s*:root \{\s*--app-h: 100dvh;/)
  const fallback = css.slice(css.indexOf('@supports not (height: 100dvh)'))
  assert.match(fallback, /:where\(\.h-dvh\) \{\s*height: 100vh;/)
  assert.match(fallback, /:where\(\[role="dialog"\]\[tabindex="-1"\][\s\S]*?max-height: calc\(100vh - 2\.5rem\)/)
  assert.match(css, /html\[data-dialog-open\] \.install-prompt/)
  // An open Broken Arrow: other requests wait, and messages stay below it.
  assert.match(css, /html\[data-emergency\] :is\(\.notification-reminder, \.profile-prompt, \.install-prompt\)/)
  assert.match(fs.readFileSync('components/operations/BrokenArrowAlert.tsx', 'utf8'), /setAttribute\('data-emergency'/)
  assert.match(fs.readFileSync('components/providers/SafeProviders.tsx', 'utf8'), /TOAST_OFFSET = 'calc\(max\(var\(--strip-h\)/)
  // The notices and the end of the page both stand clear of the bar.
  assert.match(css, /html\[data-distress-bar\] \{\s*--pinned-h: 5\.25rem;/)
  for (const name of ["floating-stack", "page-sheet"]) assert.match(css, new RegExp(`\\.${name} \\{[^}]*var\\(--pinned-h\\)`), name)
  // One unknown selector drops its whole rule, so the two kinds never share one.
  for (const [selector] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/[^{}]+(?=\{)/g)) {
    if (selector.includes(':has(')) assert.doesNotMatch(selector, /html\[data-/)
  }
})

test('a control that manages its own tap size can opt out of the 44px floor', () => {
  assert.equal((css.match(/:not\(\[data-compact\]\)/g) || []).length, 2)
})
