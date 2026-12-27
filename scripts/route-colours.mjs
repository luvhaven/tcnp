#!/usr/bin/env node
/**
 * One-off codemod for "The Route" (design spec, section 2 and roll-out step 3):
 * raw Tailwind palette classes become colour tokens, and text under 14px becomes
 * 14px. Delete this file once the colour release is out.
 *
 *   node scripts/route-colours.mjs app components lib             (dry run)
 *   node scripts/route-colours.mjs --report=report.md app lib     (dry run, written up)
 *   node scripts/route-colours.mjs --write app components lib
 *   --include=tracking,landing   also write the areas that are held back below
 *
 * It only changes a class when the new one follows from the class itself or from
 * the ground it sits on. Everything else is left as it was and listed with its
 * file and line, so a person decides. A second run changes nothing.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/** Areas a plain --write leaves alone. They are still counted and listed. */
export const HELD_BACK = {
  tracking: /(^|\/)components\/tracking\/|(^|\/)app\/\(dashboard\)\/tracking\/|(^|\/)lib\/location/,
  landing: /(^|\/)components\/landing\//,
}

const HUE = {
  slate: 'neutral', gray: 'neutral', zinc: 'neutral', neutral: 'neutral', stone: 'neutral',
  red: 'red', rose: 'red', amber: 'amber', yellow: 'amber', orange: 'orange',
  green: 'green', emerald: 'green', lime: 'green', blue: 'blue', sky: 'blue',
  teal: 'teal', cyan: 'teal', indigo: 'purple', purple: 'purple', violet: 'purple',
  fuchsia: 'pink', pink: 'pink', white: 'white', black: 'black',
}
/** The token family of each hue. The design has no blue, teal, purple or pink. */
const FAMILY = { red: 'destructive', amber: 'warning', green: 'success', orange: 'primary', blue: 'info', teal: 'info', purple: 'info', pink: 'info' }
const EDGE = { destructive: 'destructive-text', warning: 'warning-edge', success: 'success-text', info: 'info-text', primary: 'marker' }

const UTIL = 'bg|text|border(?:-[trblxyse])?|ring-offset|ring|from|via|to|divide|placeholder|fill|stroke|shadow|outline|decoration|accent|caret'
const RAW = new RegExp(`^(${UTIL})-(${Object.keys(HUE).join('|')})(?:-(\\d{2,3}))?(?:/(\\d+|\\[[\\d.]+%?\\]))?$`)
const TOKEN_NAMES = [
  'background', 'foreground', 'border', 'input', 'ring', 'marker', 'transparent', 'current', 'inherit', 'sf',
  ...['card', 'popover', 'primary', 'secondary', 'muted', 'accent', 'destructive', 'success', 'warning', 'info']
    .flatMap(name => [name, `${name}-foreground`]),
  'primary-text', 'primary-press', 'primary-wash', 'destructive-text', 'destructive-wash', 'destructive-deep',
  'success-text', 'success-wash', 'warning-text', 'warning-wash', 'warning-edge', 'info-text', 'info-wash',
  'hood', 'hood-2', 'hood-line', 'hood-edge', 'hood-foreground', 'hood-muted',
]
const TOKEN = new RegExp(`^(${UTIL})-(${[...TOKEN_NAMES].sort((a, b) => b.length - a.length).join('|')})(?:/(\\d+|\\[[\\d.]+%?\\]))?$`)
const LITERAL_COLOUR = /#[0-9a-f]{3,8}\b|\brgba?\(/i
const FONT_SIZE = /^text-(xs|sm|base|lg|[2-9]?xl|display|title-lg|title|title-sm|body-lg|body|label|caption|overline|\[\d*\.?\d+(?:px|rem)\])(?:\/(?:\d+|\[[^\]]+\]))?$/
/** Plain 14px text. text-label and text-overline are 14px too, but bold, so they stay. */
const FOURTEEN = new Set(['text-sm', 'text-caption'])
const WIDTHS = ['sm', 'md', 'nav', 'lg', 'xl', '2xl'] // narrow to wide; nav is 860px

export const REASONS = {
  orange: 'White or unclear lettering on orange. Near-black lettering is the rule, but only one orange thing per screen is an action',
  panel: 'Panel that is dark in both themes. Give it the `hood` class (or the red band) and restyle it as one piece',
  light: 'White or light lettering whose ground is set somewhere else',
  white: 'White in both themes (switch knob, logo tile, button on red). A surface token would turn it dark at night',
  veil: 'See-through white. It only works on a dark ground, which could not be confirmed',
  map: 'Colours tell kinds apart (units, call signs, roles, categories). The tokens would give two kinds the same colour',
  lettering: 'Solid fill in a colour map. The lettering on it is chosen where the map is used',
  fill: 'Solid fill with no lettering of its own, so its job is unclear',
  gradient: 'Gradient. The design has none',
  gold: 'Amber used as gold (rating, award, celebration), not as a warning',
  data: 'Fixed colour value (chart, map or drawing)',
  arbitrary: 'Fixed colour inside a class',
  html: 'Colour inside an HTML string',
  svg: 'Class on a part of an SVG drawing',
  state: 'Chosen and not chosen (or on and off) differ only in shade, and the tokens have one shade. Give the chosen one another colour or outline',
  twin: 'Light and dark say different things',
  compared: 'Class name used to look something up or compare. If the class it looks for changed, this must change with it',
  size: 'Text under 14px set outside a class (chart axis, legend, PDF)',
  built: 'Class name put together at run time',
  ink: '`text-primary-foreground` is near-black now, and this ground is not the bright orange. On `bg-primary-text` it is only 3.2 to 1 in light: use `bg-primary`',
}
const NOTES = {
  late: 'Red beside a word for late, missing or offline. The design uses amber there',
  button: 'Green or amber button. The design has one orange button, a dark one for Accept and Start check, and outlines',
  hue: 'Was a decorative colour (blue, teal, purple or pink) and is now grey',
  box: 'Text went up to 14px inside a box of 20px or less. Check that it still fits',
  glow: 'Coloured shadow removed',
  merged: 'Two entries of one map had different colours and now look the same. Check that a word or drawing still tells them apart',
  alarm: 'Red with no word for danger near it. The design keeps red for Broken Arrow, delete and a failed send',
  pale: 'Bright amber fill with no lettering. On a card it is 1.6 to 1, so a bar or dot needs `bg-warning-edge`',
  hover: 'The hover shade is the same token as the resting one, so a plain element no longer changes under the mouse',
}

const SINGLE_WORDS = new Set('flex grid block inline hidden contents table relative absolute fixed sticky static border rounded shadow ring blur truncate uppercase lowercase capitalize italic underline group peer container transition invert grow shrink isolate resize outline filter visible invisible antialiased'.split(' '))
const looksLikeClass = word => {
  const { body } = splitToken(word)
  return SINGLE_WORDS.has(body) || (/-/.test(body) && /^-?[a-z][\w\-./[\]%#(),&>+'=:!*]*$/.test(body))
}

function splitToken(raw) {
  let text = raw, important = ''
  const variants = []
  let depth = 0, start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '[' || c === '(') depth++
    else if (c === ']' || c === ')') depth--
    else if (c === ':' && depth === 0) { variants.push(text.slice(start, i)); start = i + 1 }
  }
  text = text.slice(start)
  if (text.startsWith('!')) { important = '!'; text = text.slice(1) }
  return { raw, variants, important, body: text }
}
const alphaOf = text => text == null ? null : text.startsWith('[') ? parseFloat(text.slice(1)) / (text.includes('%') ? 100 : 1) : Number(text) / 100

function parse(raw) {
  const token = splitToken(raw)
  let m = RAW.exec(token.body)
  if (m) {
    const step = m[3] ? Number(m[3]) : null
    if (step == null && !/^(white|black)$/.test(m[2])) return token
    return { ...token, kind: 'raw', util: m[1], hue: HUE[m[2]], step, alphaText: m[4], alpha: alphaOf(m[4]) }
  }
  m = TOKEN.exec(token.body)
  if (m) return { ...token, kind: 'token', util: m[1], name: m[2], alpha: alphaOf(m[3]) }
  if (FONT_SIZE.test(token.body)) return { ...token, kind: 'size', util: 'size' }
  if (/^[\w-]+-\[/.test(token.body) && LITERAL_COLOUR.test(token.body)) return { ...token, kind: 'fixed', util: token.body.slice(0, token.body.indexOf('-[')) }
  return token
}

const isDark = token => token.variants.includes('dark')
const key = (token, withDark = true) => `${token.variants.filter(v => withDark || v !== 'dark').slice().sort().join(':')}|${token.util}`
const smallSize = body => {
  if (/^text-xs(\/|$)/.test(body)) return true
  const m = /^text-\[(\d*\.?\d+)(px|rem)\](?:\/|$)/.exec(body)
  return Boolean(m) && Number(m[1]) * (m[2] === 'rem' ? 16 : 1) < 14
}
const isShape = bodies => bodies.some(b => /^(h|w|size)-(px|0\.5|1|1\.5|2|2\.5|3|3\.5|4|full)$/.test(b)) && !bodies.some(b => /^(text|p|px|py)-/.test(b))

/** What a background class makes of the ground: a fill, a dark ground, a scrim, or nothing worth knowing. */
function groundOf(token) {
  if (token.kind === 'fixed') {
    const hex = /#([0-9a-f]{6})\b/i.exec(token.body)?.[1]
    if (!hex) return 'unknown'
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16))
    return 0.299 * r + 0.587 * g + 0.114 * b < 70 ? 'dark' : 'unknown'
  }
  if (token.kind === 'token') {
    if (token.alpha != null && token.alpha < 0.5) return undefined
    if (/^primary(-text|-press)?$|^marker$/.test(token.name)) return 'orange'
    if (/^(destructive|success|warning|info)$/.test(token.name)) return token.name
    if (token.name === 'destructive-deep') return 'destructive'
    if (/^hood/.test(token.name)) return 'hood'
    if (/-wash$|^(transparent|current|inherit)$/.test(token.name)) return undefined
    return token.name === 'foreground' ? 'ink' : 'surface'
  }
  if (token.kind !== 'raw') return undefined
  const { hue, step, alpha } = token
  if (hue === 'black') return alpha != null && alpha < 0.3 ? undefined : 'scrim'
  if (hue === 'white') return alpha != null && alpha < 0.8 ? undefined : 'surface'
  if (alpha != null && alpha <= 0.35) return undefined
  if (hue === 'neutral') return step >= 800 ? 'dark' : step <= 200 ? 'surface' : 'grey'
  if (step <= 200) return 'surface'
  if (step >= 900) return 'dark'
  return hue === 'orange' ? 'orange' : FAMILY[hue]
}

const fillText = { destructive: 'destructive-foreground', success: 'success-foreground', warning: 'warning-foreground', info: 'info-foreground', hood: 'hood-foreground', grey: 'secondary-foreground', ink: 'background' }

/** One raw colour class to its token: { to } or { ask: reason }, or { keep: true } for black that really is black. */
function mapRaw(token, ctx) {
  const { util, hue, step, alpha, alphaText } = token
  const dark = isDark(token)
  const interactive = token.variants.some(v => /hover|focus|active/.test(v))
  const to = name => ({ to: `${util}-${name}` })
  const family = FAMILY[hue]
  const withAlpha = name => to(alphaText ? `${name}/${alphaText}` : name)

  if (/^(from|via|to)$/.test(util)) return { ask: 'gradient' }

  if (util === 'bg') {
    if (hue === 'white') {
      if (alpha != null && alpha < 0.8) return dark ? to('muted') : { ask: 'veil' }
      if (!dark && !ctx.twin) return { ask: 'white' }
      return to(ctx.page ? 'background' : 'card')
    }
    if (hue === 'black') return alpha != null && alpha <= 0.1 ? to('muted') : { keep: true }
    const soft = (alpha != null && alpha <= 0.35) || step <= 200
    if (hue === 'neutral') {
      if (dark) return to(step <= 300 ? 'foreground' : ctx.page ? 'background' : step >= 900 ? 'card' : 'muted')
      if (soft) return to(ctx.page ? 'background' : 'muted')
      if (step >= 800) return ctx.darkTwin ? to('foreground') : { ask: 'panel' }
      if (ctx.shape) return to('input')
      return ctx.lettered || interactive ? to('secondary') : { ask: 'fill' }
    }
    if (soft || (dark && step >= 800)) return to(`${family}-wash`)
    if (family === 'primary') return ctx.shape ? to('marker') : { ask: 'orange' }
    if (family === 'destructive' && !dark && (step >= 800 || (interactive && ctx.fillBase))) return to('destructive-deep')
    if (family === 'warning' && ctx.shape) return to('warning-edge')
    return to(family)
  }

  if (util === 'text') {
    const ground = ctx.ground
    const light = hue === 'white' || (step != null && step <= 300)
    if (hue === 'black') return ground === 'warning' ? to('warning-foreground') : ground === 'orange' ? to('primary-foreground') : ground === 'scrim' ? { keep: true } : to('foreground')
    if (light && !dark) {
      if (ground === 'scrim') return { keep: true }
      if (ground === 'orange') return { ask: 'orange' }
      if (fillText[ground]) return to(fillText[ground])
      return { ask: 'light' }
    }
    // Lettering on a solid status fill takes that fill's own lettering colour.
    if (ground === 'orange' && !dark) return family === 'primary' ? to('primary-foreground') : { ask: 'orange' }
    if (['destructive', 'success', 'warning', 'info'].includes(ground) && !dark) return to(fillText[ground])
    if (hue === 'white') return to('foreground')
    if (hue === 'neutral') return to(dark ? (step <= 200 ? 'foreground' : step >= 700 ? 'background' : 'muted-foreground') : step >= 700 ? 'foreground' : 'muted-foreground')
    return to(`${family}-text`)
  }

  // A white focus ring or outline over a photo, video or scrim has to stay white.
  if (/^(ring|outline)$/.test(util) && hue === 'white' && ctx.ground !== 'surface') {
    return ctx.ground === 'scrim' ? { keep: true } : fillText[ctx.ground] ? to(fillText[ctx.ground]) : { ask: 'light' }
  }
  if (/^border|^divide$|^ring$/.test(util)) {
    if (util === 'ring' && token.variants.some(v => /focus/.test(v))) return to('ring')
    if (hue === 'white') return dark || util === 'ring' ? to('border') : ctx.solidSurface ? to('card') : { ask: 'veil' }
    if (hue === 'black' || hue === 'neutral') return to('border')
    if (ctx.sameFill === family && !alphaText) return to(family)
    // A pale orange line was decoration. Orange lines are only for the route now.
    if (family === 'primary' && step <= 200 && !dark) return to('border')
    const soft = step <= 300 || (dark && step >= 700)
    if (soft) return to(`${EDGE[family]}/${alpha != null && alpha <= 0.5 ? 20 : 40}`)
    return withAlpha(EDGE[family])
  }
  if (util === 'ring-offset') return to('background')
  if (util === 'placeholder') return to('muted-foreground')
  if (util === 'shadow') return hue === 'black' || hue === 'neutral' ? { keep: true } : { to: null, note: 'glow' }
  if (util === 'outline') return to('ring')
  if (util === 'caret') return to('foreground')
  if (util === 'accent') return to(family === 'primary' ? 'primary' : family ?? 'foreground')
  if (util === 'decoration') return to(family ? `${family}-text` : 'border')
  // fill and stroke on an icon component; parts of a drawing never get here.
  if (hue === 'white' || hue === 'black') return { ask: 'light' }
  if (hue === 'neutral') return to(step <= 300 ? 'muted' : 'muted-foreground')
  return to(util === 'fill' && step <= 200 ? `${family}-wash` : EDGE[family])
}

const hueGroup = token => token.kind === 'raw' ? token.hue
  : token.kind === 'token' ? ({ destructive: 'red', warning: 'amber', success: 'green', primary: 'orange', marker: 'orange', info: 'blue' })[token.name.split('-')[0]] ?? 'neutral' : undefined

const GOLD_ICONS = /^(Star|Crown|Trophy|Award|Medal|Sparkles?|Cake\w*|PartyPopper|Gift|Lightbulb|Sun\w*)$/
const CLASS_CALL = /^(cn|clsx|cva|cx|twMerge|classNames)$/
const NOT_A_CLASS_CALL = /^(startsWith|endsWith|includes|indexOf|split|replace|replaceAll|match|test|querySelector|querySelectorAll|closest|matches|require)$/
const URGENT = /delet|remov|trash|broken|distress|\bsos\b|emergenc|error|fail|danger|reject|critical|incident|destruct|declin|deactiv|revok|allerg|wrong|cancel|\bx\b/i
const LATE = /late\b|overdue|expir|missing|missed|offline|absent|block|stale|unfilled|gap\b|pending|\blow\b|\bout\b|disconnect|damaged|non_compliant/i

const nameOf = node => ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text : ''
const isJsx = node => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)
const openingOf = node => ts.isJsxElement(node) ? node.openingElement : node
const isText = node => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)

/** Changes one file's text. Pure: nothing is read or written. */
export function convert(source, file = 'file.tsx') {
  const kind = /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
  const items = [], notes = [], edits = []
  const stats = { changed: 0, sizes: 0, left: 0, kept: 0 }
  const lineOf = node => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  const ask = (node, reason, classes, advice) => {
    const line = typeof node === 'number' ? node : lineOf(node)
    const same = items.find(item => item.line === line && item.reason === reason)
    if (same) { for (const c of classes) if (!same.classes.includes(c)) same.classes.push(c); return }
    items.push({ file, line, reason, classes: [...new Set(classes)], advice })
  }
  const note = (node, kindOfNote) => { const line = lineOf(node); if (!notes.some(n => n.line === line && n.kind === kindOfNote)) notes.push({ file, line, kind: kindOfNote }) }

  // 1. Every piece of text that can hold classes, with where it sits.
  const pieces = []
  const seenHex = []
  const compared = node => {
    if (isText(node) && node.text.split(/[\s"'`.]+/).some(word => parse(word).kind === 'raw')) ask(node, 'compared', [node.text.trim()])
    ts.forEachChild(node, compared)
  }
  const visit = (node, scope) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return
    if (ts.isJsxAttribute(node)) {
      scope = /class(names?)?$/i.test(node.name.getText(sf)) ? { attr: node, conditional: false } : { attr: null }
    } else if (ts.isCallExpression(node)) {
      const callee = nameOf(node.expression)
      if (NOT_A_CLASS_CALL.test(callee)) { node.arguments.forEach(compared); visit(node.expression, scope); return }
      if (CLASS_CALL.test(callee) && !scope.attr) scope = { ...scope, call: node, conditional: false }
    } else if (ts.isConditionalExpression(node)) {
      visit(node.condition, { ignore: true })
      visit(node.whenTrue, { ...scope, conditional: true }); visit(node.whenFalse, { ...scope, conditional: true })
      return
    } else if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
        visit(node.left, op === ts.SyntaxKind.AmpersandAmpersandToken ? { ignore: true } : { ...scope, conditional: true })
        visit(node.right, { ...scope, conditional: true })
        return
      }
      if (op !== ts.SyntaxKind.PlusToken && op !== ts.SyntaxKind.EqualsToken) {
        compared(node.left); compared(node.right)
        visit(node.left, { ignore: true }); visit(node.right, { ignore: true })
        return
      }
    } else if (ts.isPropertyAssignment(node)) {
      if (ts.isStringLiteral(node.name) && (scope.attr || scope.call)) visit(node.name, { ...scope, conditional: true })
      visit(node.initializer, scope)
      return
    } else if (ts.isElementAccessExpression(node)) {
      visit(node.expression, scope); return
    } else if (ts.isCaseClause(node)) {
      for (const s of node.statements) visit(s, scope)
      return
    } else if (isJsx(node) || ts.isFunctionLike(node)) {
      if (!scope.ignore) scope = {}
    }
    if ((ts.isPropertyAssignment(node.parent ?? node) || ts.isJsxExpression(node.parent ?? node)) && ts.isNumericLiteral(node) && Number(node.text) < 14) {
      const owner = ts.isJsxExpression(node.parent) ? node.parent.parent : node.parent
      if (owner.name?.getText(sf) === 'fontSize' && /sx$/.test(file)) ask(node, 'size', [`fontSize ${node.text}`])
    }
    if (isText(node) && !scope.ignore) {
      const whole = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
      const start = node.getStart(sf) + 1
      const end = node.getEnd() - (whole || ts.isTemplateTail(node) ? 1 : 2)
      const text = source.slice(start, end)
      if (whole && /^\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\))\s*$/i.test(text) && /sx$/.test(file)) seenHex.push({ node, text })
      pieces.push({ node, start, text, ...scope, openStart: ts.isTemplateMiddle(node) || ts.isTemplateTail(node), openEnd: ts.isTemplateHead(node) || ts.isTemplateMiddle(node) })
    }
    ts.forEachChild(node, child => visit(child, scope))
  }
  visit(sf, {})

  // 2. Keep the pieces that hold classes; read their words.
  const inSvg = node => { for (let n = node; n; n = n.parent) if (isJsx(n) && openingOf(n).tagName.getText(sf) === 'svg') return true; return false }
  const lists = []
  for (const piece of pieces) {
    const inClass = Boolean(piece.attr || piece.call)
    if (!piece.text.trim()) continue
    const words = [...piece.text.matchAll(/\S+/g)].map(m => ({ index: m.index, ...parse(m[0]) }))
    // A word that touches ${…} is only part of a class name.
    const partial = w => (piece.openStart && w.index === 0) || (piece.openEnd && w.index + w.raw.length === piece.text.length)
    for (const w of words) if (partial(w)) {
      if (/^(bg|text|border|ring|from|to|fill|stroke)(-[a-z]+)?-$/.test(w.body) && inClass) ask(piece.node, 'built', [`${w.raw}\${…}`])
      w.kind = undefined
    }
    if (!inClass) {
      if (piece.text.includes('<') && /class=|style=/.test(piece.text)) {
        if (LITERAL_COLOUR.test(piece.text) || words.some(w => w.kind === 'raw')) ask(piece.node, 'html', ['HTML string'])
        continue
      }
      if (!words.length || !words.every(w => looksLikeClass(w.raw)) || !words.some(w => w.kind === 'raw' || (w.kind === 'size' && smallSize(w.body)))) continue
    }
    lists.push({ ...piece, words, inClass })
  }

  // 3. What each element's own class expression says, for grounds and lettering.
  const elements = new Map()
  const elementOf = node => { for (let n = node.parent; n; n = n.parent) if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) return n; return null }
  for (const list of lists) {
    if (!list.attr) continue
    list.element = elementOf(list.attr)
    if (!elements.has(list.element)) elements.set(list.element, { fixed: [], maybe: [], dynamic: false })
    elements.get(list.element)[list.conditional ? 'maybe' : 'fixed'].push(...list.words)
  }
  const addDynamic = node => {
    if (ts.isJsxAttribute(node) && /class(names?)?$/i.test(node.name.getText(sf)) && node.initializer && ts.isJsxExpression(node.initializer)) {
      const element = elementOf(node)
      const walk = n => {
        if (ts.isConditionalExpression(n)) { walk(n.whenTrue); walk(n.whenFalse); return }
        if (ts.isBinaryExpression(n)) { walk(n.right); return }
        if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isIdentifier(n)) && !/^(className|undefined)$/.test(n.getText(sf))) {
          if (!elements.has(element)) elements.set(element, { fixed: [], maybe: [], dynamic: false })
          elements.get(element).dynamic = true
          return
        }
        if (ts.isCallExpression(n)) {
          if (CLASS_CALL.test(nameOf(n.expression))) n.arguments.forEach(walk)
          else { if (!elements.has(element)) elements.set(element, { fixed: [], maybe: [], dynamic: false }); elements.get(element).dynamic = true }
          return
        }
        if (isText(n)) return
        ts.forEachChild(n, walk)
      }
      if (node.initializer.expression) walk(node.initializer.expression)
    }
    ts.forEachChild(node, addDynamic)
  }
  addDynamic(sf)

  const plainGround = words => {
    const own = words.filter(w => w.util === 'bg' && !w.variants.length)
    let ground
    for (const w of own) ground = groundOf(w) ?? ground
    // Dark in light and light in dark is lettering turned round, not a dark panel.
    if (ground === 'dark' && words.some(w => w.util === 'bg' && w.variants.join() === 'dark' && w.step <= 300)) return 'ink'
    if (ground == null && words.some(w => w.util === 'from' && (groundOf({ ...w, util: 'bg' }) === 'dark'))) return 'dark'
    return ground
  }
  /** The nearest ground at or above an element, within this file. */
  const groundAbove = (element, skipSelf) => {
    let node = element && (ts.isJsxOpeningElement(element) ? element.parent : element)
    if (skipSelf && node) node = node.parent
    for (; node; node = node.parent) {
      if (!isJsx(node)) continue
      const opening = openingOf(node)
      const info = elements.get(opening)
      if (!info) continue
      const fixed = plainGround(info.fixed)
      const maybe = info.maybe.some(w => w.util === 'bg' && !w.variants.length && groundOf(w))
      if (maybe || (info.dynamic && !fixed)) return { ground: 'mixed', opening }
      if (fixed) return { ground: fixed, opening }
    }
    return { ground: undefined }
  }
  const whiteOverDynamic = [...elements].some(([element, info]) => (info.dynamic && /^(Button|Badge)$/.test(element?.tagName.getText(sf) ?? '') && ![...info.fixed, ...info.maybe].some(w => w.util === 'text' && !w.variants.length)) || info.dynamic && !plainGround(info.fixed) && [...info.fixed, ...info.maybe].some(w => w.util === 'text' && (w.hue === 'white' || /-foreground$/.test(w.name ?? '')) && !w.variants.length))

  // Where a map or helper is used: only on dots and bars, or on something with lettering?
  const usedOn = new Map() // name -> elements whose class names it
  for (const element of elements.keys()) element?.attributes.properties.forEach(function find(node) {
    if (ts.isJsxAttribute(node) && !/class(names?)?$/i.test(node.name.getText(sf))) return
    if (ts.isIdentifier(node) && !CLASS_CALL.test(node.text)) { if (!usedOn.has(node.text)) usedOn.set(node.text, new Set()); usedOn.get(node.text).add(element) }
    ts.forEachChild(node, find)
  })
  const onlyOnShapes = node => {
    for (let n = node; n; n = n.parent) {
      if (!(ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n)) || !n.name) continue
      const users = [...usedOn.get(n.name.text) ?? []]
      if (users.length) return users.every(e => !/^(Button|Badge)$/.test(e.tagName.getText(sf)) && isShape(elements.get(e).fixed.map(w => w.body)))
    }
    return false
  }

  // 4. Colour maps: literals, switches and functions that hand out classes.
  const groups = new Map()
  for (const list of lists) {
    if (list.inClass || list.attr === null || !list.words.some(w => w.kind)) continue
    let entry = list.node, group = null, literal = null
    for (let n = list.node, p = n.parent; p; n = p, p = p.parent) {
      if (ts.isObjectLiteralExpression(p) || ts.isArrayLiteralExpression(p)) { literal = p; entry = n; continue }
      if (ts.isPropertyAssignment(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p)) continue
      break
    }
    if (literal && (ts.isArrayLiteralExpression(literal) ? literal.elements : literal.properties).length > 1) group = literal
    else {
      for (let p = list.node.parent; p; p = p.parent) if (ts.isFunctionLike(p) || isJsx(p)) { if (!isJsx(p)) group = p; break }
      entry = literal ?? list.node
    }
    list.group = group
    list.onShape = onlyOnShapes(list.node)
    if (!group) continue
    if (!groups.has(group)) groups.set(group, new Map())
    const entries = groups.get(group)
    if (!entries.has(entry)) entries.set(entry, [])
    entries.get(entry).push(list)
  }
  const mapsToLeave = new Map()
  for (const [group, entries] of groups) {
    const hues = [...entries.values()].map(all => {
      const words = all.flatMap(l => l.words).filter(w => w.kind === 'raw' || w.kind === 'token').filter(w => !isDark(w) && !/foreground$/.test(w.name ?? ''))
      const strong = words.map(hueGroup).filter(h => h && !['neutral', 'white', 'black'].includes(h))
      return strong[0] ?? 'neutral'
    })
    const kinds = new Set(hues.filter(h => h !== 'neutral'))
    const greys = [...kinds].filter(h => FAMILY[h] === 'info')
    const bareFill = [...entries.values()].flat().some(l => {
      const fill = l.words.find(w => w.util === 'bg' && w.kind === 'raw' && !w.variants.length && !['surface', undefined].includes(groundOf(w)))
      return fill && !l.onShape && !l.words.some(w => w.util === 'text') && !isShape(l.words.map(w => w.body))
    })
    if (greys.length > 1 || kinds.size > 4 || (kinds.has('orange') && kinds.size > 1)) mapsToLeave.set(group, 'map')
    else if (bareFill && (whiteOverDynamic || !/sx$/.test(file))) mapsToLeave.set(group, 'lettering')
  }

  // Two sides of a choice that would end up on the same ground or in the same lettering.
  const sameShade = new Set()
  const branches = new Map()
  for (const list of lists) {
    if (!list.inClass || !list.conditional) continue
    let top = null
    for (let n = list.node.parent; n && !ts.isJsxAttribute(n) && n !== list.call; n = n.parent) if (ts.isConditionalExpression(n)) top = n
    if (top) branches.set(top, [...branches.get(top) ?? [], list])
  }
  const tone = (list, util) => {
    const word = list.words.filter(w => w.util === util && !w.variants.length && (w.kind === 'raw' || w.kind === 'token')).pop()
    if (!word) return null
    const soft = (word.alpha != null && word.alpha <= 0.35) || word.step <= 200 || /-wash$/.test(word.name ?? '')
    const family = FAMILY[hueGroup(word)] ?? hueGroup(word)
    return { word, now: util === 'text' ? family : family === 'info' && soft ? 'neutral wash' : `${family} ${soft ? 'wash' : 'fill'}` }
  }
  for (const sides of branches.values()) for (const [i, a] of sides.entries()) for (const b of sides.slice(i + 1)) {
    const bgs = [tone(a, 'bg'), tone(b, 'bg')], util = bgs.some(Boolean) ? 'bg' : 'text'
    const [x, y] = util === 'bg' ? bgs : [tone(a, 'text'), tone(b, 'text')]
    if (x && y && x.now === y.now && x.word.body !== y.word.body && [x, y].every(t => t.word.kind === 'raw')) { sameShade.add(a); sameShade.add(b) }
  }

  // 5. Decide each word, then write each list back.
  for (const list of lists) {
    const { words, node } = list
    if (!words.some(w => w.kind)) continue
    const raws = words.filter(w => w.kind === 'raw')
    const small = words.filter(w => w.kind === 'size' && smallSize(w.body))
    const element = list.element ?? null
    const tag = element ? element.tagName.getText(sf) : ''
    const drawing = inSvg(node)
    const mapReason = list.group && mapsToLeave.get(list.group)
    const out = new Map() // word -> new text, or null to drop it
    const leave = (word, reason, at = node) => { word.left = true; stats.left++; ask(at, reason, [word.raw]) }

    for (const w of words) if (w.kind === 'fixed' && !drawing) ask(node, 'arbitrary', [w.raw])
    if (words.some(w => /^bg-gradient-to-/.test(w.body)) && !raws.some(w => /^(from|via|to)$/.test(w.util)) && !words.some(w => w.kind === 'fixed')) ask(node, 'gradient', words.filter(w => /^(from|via|to)-/.test(w.body)).map(w => w.raw))

    const info = element ? elements.get(element) : null
    const everyWord = info ? [...info.fixed, ...(list.conditional ? words : [])] : words
    const bodies = everyWord.map(w => w.body)
    const own = plainGround(words) ?? (list.conditional && info ? plainGround(info.fixed) : undefined)
    const above = element ? (own ? { ground: own, opening: element } : groundAbove(element, false)) : { ground: own }
    // A white button or red strip inside a dark panel belongs to that panel too.
    const around = element && own ? groundAbove(element, true) : above
    const panel = element ? (above.ground === 'dark' ? above.opening : around.ground === 'dark' ? around.opening : null) : null
    const ownDark = !element && own === 'dark'

    if (drawing) for (const w of raws) leave(w, 'svg')
    else if (mapReason) for (const w of raws) leave(w, mapReason, list.group)
    else if (panel || ownDark) for (const w of raws) leave(w, 'panel', panel ?? node)
    else if (sameShade.has(list)) for (const w of raws) leave(w, 'state')
    else if (GOLD_ICONS.test(tag) && raws.some(w => w.hue === 'amber')) for (const w of raws) leave(w, 'gold')

    const burnt = words.some(w => w.body === 'bg-primary-text' && !w.variants.length) // 3.2 to 1 in the light theme
    if (!drawing && above.ground && (burnt || !['orange', 'mixed'].includes(above.ground)) && plainGround(words) && words.some(w => w.body === 'text-primary-foreground' && !w.variants.length)) ask(node, 'ink', ['text-primary-foreground'])

    const open = raws.filter(w => !w.left)
    const shape = list.onShape || (isShape(bodies) && !/^(Button|Badge)$/.test(tag))
    const results = new Map()
    for (const w of open) {
      const same = v => v.util === 'bg' && key(v).split('|')[0] === key(w).split('|')[0]
      const variantGround = w.variants.length ? words.filter(same).map(groundOf).filter(Boolean).pop() : undefined
      const result = mapRaw(w, {
        shape,
        page: bodies.some(b => /^(min-)?h-(screen|dvh)$/.test(b)),
        ground: variantGround ?? above.ground,
        darkTwin: words.some(v => v !== w && isDark(v) && key(v, false) === key(w, false) && v.step <= 300),
        twin: words.some(v => isDark(v) && key(v, false) === key(w, false)),
        lettered: words.some(v => v.util === 'text' && !v.variants.length) || (info?.fixed.some(v => v.util === 'text' && !v.variants.length) ?? false),
        fillBase: groundOf(words.find(v => v.util === 'bg' && !v.variants.length) ?? {}) === 'destructive',
        sameFill: own,
        solidSurface: false,
      })
      results.set(w, result)
    }
    // What is on a ground that stays white must not change with the theme either.
    if ([...results.values()].some(r => r.ask === 'white')) for (const w of results.keys()) results.set(w, { ask: 'white' })
    // If lettering must wait for a person, so must the orange it sits on, and the other way round.
    for (const [w, r] of results) {
      if (!r.ask) continue
      for (const [v, s] of results) if (v !== w && !s.ask && !s.keep && key(v, false) === key(w, false)) results.set(v, { ask: r.ask })
    }
    for (const [w, r] of results) {
      if (r.ask) { leave(w, r.ask); continue }
      if (r.keep) {
        if (isDark(w) && w.util === 'bg' && [...results].some(([v, s]) => s.to && v.hue === 'white' && key(v, false) === key(w, false))) ask(node, 'twin', words.filter(v => key(v, false) === key(w, false)).map(v => v.raw))
        w.left = true; stats.kept++; continue
      }
      if (r.note) note(node, r.note)
      if (r.to === null) { out.set(w, null); stats.changed++; continue }
      w.mapped = r.to
    }
    // The dark: twin goes when the token already covers both themes.
    for (const w of open) {
      if (!w.mapped || !isDark(w)) continue
      const home = list.conditional && info ? [...words, ...info.fixed] : words
      const family = v => FAMILY[hueGroup(v)] ?? 'neutral'
      const light = home.filter(v => v !== w && !isDark(v) && (v.mapped || v.kind === 'token') && key(v, false) === key(w, false))
      const base = light.find(v => family(v) === family(w)) ?? light.pop()
      if (!base) continue
      if (family(base) === family(w) || (family(base) === 'neutral' && family(w) === 'neutral')) w.drop = true
      else ask(node, 'twin', [base.raw, w.raw])
    }
    const red = open.some(w => w.hue === 'red' && w.mapped)
    if (red) {
      let near = element ? (ts.isJsxOpeningElement(element) ? element.parent : element) : node.parent
      if (near.getText(sf).length < 60 && near.parent) near = near.parent
      const text = near.getText(sf).slice(0, 700).replace(/-(red|rose)-\d+/g, '')
      if (!URGENT.test(text)) note(node, LATE.test(text) ? 'late' : 'alarm')
    }
    if (open.some(w => w.mapped && ['blue', 'teal', 'purple', 'pink'].includes(w.hue))) note(node, 'hue')
    for (const w of open) {
      if (!w.mapped) continue
      out.set(w, w.drop ? null : [...w.variants, w.important + w.mapped].join(':'))
      stats.changed++
    }
    if (!shape && !element && open.some(w => w.util === 'bg' && w.mapped === 'bg-warning') && !words.some(w => w.util === 'text')) note(node, 'pale')
    // A Button or Badge brings lettering meant for its own fill.
    const newFill = open.find(w => w.util === 'bg' && !w.variants.length && /^bg-(success|warning|info|destructive)$/.test(w.mapped ?? ''))
    if (newFill && /^(Button|Badge)$/.test(tag)) {
      if (tag === 'Button' && /success|warning/.test(newFill.mapped)) note(node, 'button')
      const letters = [...words, ...(info?.fixed ?? [])].some(w => w.util === 'text' && !w.variants.length)
      if (!letters) out.set(newFill, `${out.get(newFill)} text-${newFill.mapped.slice(3)}-foreground`)
    }

    // Page lettering on a fill that no longer changes with the theme.
    if (newFill && !shape) for (const w of words) {
      if (!w.variants.length && /^text-(muted-)?foreground$/.test(w.body)) { out.set(w, `text-${newFill.mapped.slice(3)}-foreground`); stats.changed++ }
    }
    // hover:x beside the same x says nothing on a plain element. On a component
    // it stays: it may be there to overrule the component's own hover colour.
    if (/^[a-z]/.test(tag)) for (const w of open) {
      if (!w.mapped || w.drop || !w.variants.length || isDark(w)) continue
      const same = words.filter(v => v !== w && v.util === w.util && out.get(v) !== null)
      if (same.length === 1 && !same[0].variants.length && (same[0].mapped ?? same[0].body) === w.mapped) {
        out.set(w, null)
        if (w.util === 'bg' && w.variants.some(v => /^(group-)?hover$/.test(v))) note(node, 'hover')
      }
    }

    // Text sizes.
    if (!drawing) {
      for (const w of small) { out.set(w, [...w.variants, `${w.important}text-caption`].join(':')); stats.sizes++ }
      if (small.length) {
        if (bodies.some(b => /^(h|size)-(3|3\.5|4|5)$/.test(b)) && /[a-z]/.test(tag)) note(node, 'box')
        const now = words.filter(w => w.kind === 'size' && !w.important).map(w => ({ w, body: splitToken((out.get(w) ?? w.raw)).body }))
        let before = now.filter(s => !s.w.variants.length).pop()?.body
        for (const width of WIDTHS) for (const s of now) if (s.w.variants.join() === width) {
          if (before && FOURTEEN.has(before) && FOURTEEN.has(s.body)) out.set(s.w, null)
          else before = s.body
        }
      }
    }
    if (!out.size) continue

    // Two classes for the same job: the later one wins, as it does in cn().
    const last = new Map()
    for (const w of words) {
      const value = out.has(w) ? out.get(w) : w.raw
      if (value === null || !w.util || w.left || w.kind === 'fixed') continue
      const k = key(w)
      const before = last.get(k)
      if (before && (out.has(w) || out.has(before))) out.set(before, null)
      last.set(k, w)
    }

    // Splice words only, so the rest of the text keeps its exact form.
    for (const [w, value] of out) {
      let from = w.index, to = w.index + w.raw.length
      if (value === null) {
        const gapBefore = /\s*$/.exec(list.text.slice(0, from))[0].length
        const gapAfter = /^\s*/.exec(list.text.slice(to))[0].length
        if (from - gapBefore > 0 || (gapBefore && !gapAfter)) from -= gapBefore
        else to += gapAfter
        // `${a} dark:x ${b}` still needs one space between a and b.
        if (list.openStart && from === 0 && list.openEnd && to === list.text.length) from++
      }
      edits.push([list.start + from, list.start + to, value ?? ''])
    }
  }

  // Two entries of a map that were told apart by colour and no longer are.
  for (const [group, entries] of groups) {
    if (mapsToLeave.has(group)) continue
    const seen = new Map()
    for (const [entry, all] of entries) {
      const strong = all.flatMap(l => l.words).filter(w => !w.variants.length && w.mapped && !w.left)
      const word = strong.find(w => w.util === 'bg') ?? strong.find(w => w.util === 'text')
      if (!word) continue
      const now = word.mapped.replace(/^bg-(info-wash|secondary)$/, 'bg-muted') // these three are one grey
      if (!seen.has(now)) seen.set(now, new Set())
      const before = seen.get(now)
      before.add(`${word.hue}${word.util === 'bg' && word.alpha == null && word.step >= 400 ? word.step : ''}`)
      if (before.size === 2) note(entry, 'merged')
    }
  }

  // 6. Colours written as values.
  for (const { node, text } of seenHex) if (!inSvg(node)) ask(node, 'data', [text.trim()])

  edits.sort((a, b) => b[0] - a[0] || b[1] - a[1])
  let code = source, limit = Infinity
  for (const [from, to, value] of edits) {
    const end = Math.min(to, limit) // neighbouring removals may share a space
    code = code.slice(0, from) + value + code.slice(end)
    limit = from
  }
  items.sort((a, b) => a.line - b.line)
  return { code, items, notes, stats }
}

/** Area name for the report. */
export function areaOf(file) {
  const f = file.replace(/\\/g, '/')
  for (const [name, pattern] of Object.entries(HELD_BACK)) if (pattern.test(f)) return name
  const m = /(?:^|\/)(app|components|lib|hooks)\/(.+)$/.exec(f)
  if (!m) return 'other'
  const parts = m[2].split('/')
  if (m[1] === 'app') return parts[0] === '(dashboard)' ? (parts.length > 2 ? parts[1] : 'dashboard shell') : parts.length > 1 ? parts[0].replace(/[()]/g, '') : 'app root'
  return parts.length > 1 ? (m[1] === 'components' ? parts[0] : m[1]) : m[1]
}

function* filesIn(target) {
  if (fs.statSync(target).isFile()) { yield target; return }
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(target, entry.name)
    if (entry.isDirectory()) yield* filesIn(full)
    else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) yield full
  }
}

function writeUp(results, held) {
  const sum = (list, pick) => list.reduce((n, r) => n + pick(r), 0)
  const code = classes => classes.slice(0, 8).map(c => `\`${c}\``).join(' ') + (classes.length > 8 ? ` and ${classes.length - 8} more` : '')
  const row = (name, list) => `| ${name} | ${sum(list, r => r.stats.changed)} | ${sum(list, r => r.stats.sizes)} | ${sum(list, r => r.stats.left)} | ${sum(list, r => r.items.length)} | ${sum(list, r => r.stats.kept)} |`
  const head = '| | Colour classes changed | Small text to 14px | Colour classes left | Places for a person | Black kept |\n|---|--:|--:|--:|--:|--:|'
  const areas = [...new Set(results.map(r => areaOf(r.file)))].sort()
  const active = results.filter(r => !held(r.file)), waiting = results.filter(r => held(r.file))
  const lines = ['# Colour codemod: dry run', '', head, row('Changed by a plain `--write`', active), row('Held back (tracking, landing)', waiting), row('**Everything**', results), '',
    '"Left" classes stay exactly as they are and are listed below. "Black kept" is a scrim, a video or a photo overlay, which really is black.', '', '## By area', '', head, ...areas.map(a => row(a, results.filter(r => areaOf(r.file) === a))), '']
  lines.push('## For a person', '')
  for (const [reason, title] of Object.entries(REASONS)) {
    const list = results.flatMap(r => r.items.filter(i => i.reason === reason))
    if (!list.length) continue
    lines.push(`### ${title} (${list.length})`, '', ...list.map(i => `- \`${i.file}:${i.line}\`${held(i.file) ? ' (held back)' : ''} ${code(i.classes)}`), '')
  }
  lines.push('## Changed automatically, but worth a look', '')
  for (const [kind, title] of Object.entries(NOTES)) {
    const list = results.flatMap(r => r.notes.filter(n => n.kind === kind))
    if (!list.length) continue
    const byFile = new Map()
    for (const n of list) byFile.set(n.file, [...(byFile.get(n.file) ?? []), n.line])
    lines.push(`### ${title} (${list.length})`, '', ...[...byFile].map(([f, l]) => `- \`${f}\` ${l.length > 1 ? 'lines' : 'line'} ${l.sort((a, b) => a - b).join(', ')}`), '')
  }
  lines.push('## By file', '', head, ...results.slice().sort((a, b) => b.stats.left + b.stats.changed - a.stats.left - a.stats.changed).map(r => row(`\`${r.file}\``, [r])), '')
  return lines.join('\n')
}

function main(args) {
  const write = args.includes('--write')
  const option = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  const include = new Set((option('include') ?? '').split(',').filter(Boolean))
  const targets = args.filter(a => !a.startsWith('--'))
  const unknown = args.filter(a => a.startsWith('--') && !/^--(dry|write|report=.+|include=.+)$/.test(a))
  if (unknown.length || !targets.length || (write && args.includes('--dry'))) {
    console.error('Usage: node scripts/route-colours.mjs [--dry | --write] [--include=tracking,landing] [--report=file.md] <files or folders>')
    process.exitCode = 1
    return
  }
  const held = file => Object.entries(HELD_BACK).some(([name, pattern]) => !include.has(name) && pattern.test(file))
  const results = []
  let written = 0
  for (const target of targets) for (const full of filesIn(target)) {
    const file = full.replace(/\\/g, '/')
    const source = fs.readFileSync(full, 'utf8')
    const result = convert(source, file)
    if (result.code === source && !result.items.length && !result.stats.kept) continue
    results.push({ file, ...result })
    if (write && result.code !== source && !held(file)) { fs.writeFileSync(full, result.code); written++ }
  }
  const report = option('report')
  if (report) fs.writeFileSync(report, writeUp(results, held))
  const total = name => results.reduce((n, r) => n + r.stats[name], 0)
  console.log(`${total('changed')} colour classes and ${total('sizes')} small sizes map by rule; ${total('left')} classes are left in ${results.reduce((n, r) => n + r.items.length, 0)} places for a person.`)
  console.log(write ? `${written} files written.` : 'Dry run: nothing was written.')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
