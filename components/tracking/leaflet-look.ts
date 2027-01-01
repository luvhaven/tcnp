/** Leaflet's own zoom buttons, credit line and scale, in the app's lettering, sizes and colours. Goes on the box around a map. */
export const LEAFLET_LOOK = [
  '[&_.leaflet-container]:![font-family:inherit] [&_.leaflet-bar]:!overflow-hidden [&_.leaflet-bar]:!rounded-md [&_.leaflet-bar]:!border-[1.5px] [&_.leaflet-bar]:!border-input [&_.leaflet-bar]:!shadow-none',
  '[&_.leaflet-bar_a]:!h-11 [&_.leaflet-bar_a]:!w-11 [&_.leaflet-bar_a]:!border-border [&_.leaflet-bar_a]:!bg-card [&_.leaflet-bar_a]:!leading-[2.75rem] [&_.leaflet-bar_a]:!text-foreground',
  '[&_.leaflet-control-attribution]:!bg-card [&_.leaflet-control-attribution]:!text-caption [&_.leaflet-control-attribution]:!text-muted-foreground [&_.leaflet-control-attribution_a]:!text-foreground',
  '[&_.leaflet-control-scale-line]:!border-foreground [&_.leaflet-control-scale-line]:!bg-card [&_.leaflet-control-scale-line]:!text-caption [&_.leaflet-control-scale-line]:!text-foreground [&_.leaflet-control-scale-line]:![text-shadow:none]',
].join(' ')
