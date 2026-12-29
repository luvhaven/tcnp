/**
 * Makes every font size in our own CSS follow the officer's text size.
 *
 * rem sizes already do. A size written in px (text-[11px]) would stay put while
 * the words around it grew, so it is turned into the same size in rem. Small
 * print, under 12px, may grow but never shrinks below the size it was designed at.
 */
const SIZE = /^(\d*\.?\d+)(px|rem)$/

function scalable(value) {
  const match = SIZE.exec(value.trim())
  if (!match) return value
  const px = match[2] === 'px' ? Number(match[1]) : Number(match[1]) * 16
  if (!px) return value
  const rem = `${Number((px / 16).toFixed(4))}rem`
  return px < 12 ? `max(${Number(px.toFixed(2))}px, ${rem})` : rem
}

const plugin = () => ({
  postcssPlugin: 'tcnp-scalable-text',
  // After Tailwind has written its classes. Leaflet's own controls keep their size.
  OnceExit(root) {
    if (/[\\/]node_modules[\\/]/.test(root.source?.input?.file ?? '')) return
    root.walkDecls('font-size', decl => { decl.value = scalable(decl.value) })
  },
})
plugin.postcss = true

module.exports = plugin
module.exports.scalable = scalable
