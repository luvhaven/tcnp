/**
 * Framing maths for the headshot cropper (components/profile/HeadshotCropDialog).
 * The photo sits behind a square window; `pan` is how far its centre is moved
 * from the window's centre, in screen pixels, and `scale` is screen pixels per
 * photo pixel. Kept here, away from React, so it can be tested directly.
 */

export type FrameSize = { w: number; h: number }
export type FramePoint = { x: number; y: number }

/** The furthest the photo can move each way before the window shows a gap. */
export function maxPan(natural: FrameSize, scale: number, viewport: number): FramePoint {
  return {
    x: Math.max(0, (natural.w * scale - viewport) / 2),
    y: Math.max(0, (natural.h * scale - viewport) / 2),
  }
}

/** Keeps the photo covering the whole window. */
export function clampPan(pan: FramePoint, natural: FrameSize, scale: number, viewport: number): FramePoint {
  const max = maxPan(natural, scale, viewport)
  return {
    x: Math.min(max.x, Math.max(-max.x, pan.x)),
    y: Math.min(max.y, Math.max(-max.y, pan.y)),
  }
}

/**
 * Where a photo starts in the window before anyone has moved it. A tall photo
 * (someone standing, or a half-length portrait) starts at its top edge, where
 * the head is: the middle of such a photo is the body. A wide or square photo
 * has no spare height, so it starts centred.
 */
export function initialPan(natural: FrameSize, scale: number, viewport: number): FramePoint {
  return { x: 0, y: maxPan(natural, scale, viewport).y }
}
