import * as React from "react"
import { cn } from "@/lib/utils"
import { thumbImgProps } from "@/lib/photo-thumb"

const Avatar = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full",
      className
    )}
    {...props}
  />
))
Avatar.displayName = "Avatar"

const AvatarImage = React.forwardRef<
  HTMLImageElement,
  React.ImgHTMLAttributes<HTMLImageElement> & {
    /** Show the stored photo itself, for a large avatar. Left out, a photo that has a small copy shows that (lib/photo-thumb.ts). */
    full?: boolean
  }
>(({ className, alt = "", src, full = false, onError, ...props }, ref) => {
  const thumb = typeof src === "string" && src && !full ? thumbImgProps(src) : null
  // object-cover: without it, non-square uploads (phone photos are almost
  // never square) stretched to fit and distorted every face in the app
  return <img
    ref={ref}
    src={thumb ? thumb.src : src}
    loading="lazy"
    decoding="async"
    onError={event => {
      // A small copy that did not load is swapped for the photo; only the photo failing is reported.
      if (thumb?.onError && event.currentTarget.getAttribute("src") !== src) thumb.onError(event)
      else onError?.(event)
    }}
    // Decorative by default: the name is always rendered beside the avatar,
    // so a screen reader announcing the image too would just repeat it.
    alt={alt}
    className={cn("aspect-square h-full w-full object-cover", className)}
    {...props}
  />
})
AvatarImage.displayName = "AvatarImage"

const AvatarFallback = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "flex h-full w-full items-center justify-center rounded-full bg-muted text-caption font-bold text-foreground",
      className
    )}
    {...props}
  />
))
AvatarFallback.displayName = "AvatarFallback"

export { Avatar, AvatarImage, AvatarFallback }
