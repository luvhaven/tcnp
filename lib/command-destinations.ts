// What the Command Centre page links to, in the order it shows them.
// Plain data so the rules can be tested without rendering the page.

export type CommandIcon = 'map' | 'split' | 'monitor' | 'flights' | 'journeys' | 'incidents' | 'equipment'

export type CommandDestination = {
  href: string
  title: string
  /** One plain sentence: what the officer finds there. */
  detail: string
  icon: CommandIcon
}

export type CommandGroup = { id: 'watch' | 'manage'; title: string; items: CommandDestination[] }

/**
 * The Papa flight map and flight watch live on Alpha's Flight Tracking tab.
 * Command links to it instead of drawing the map itself: the map loads tiles
 * and asks for flight positions every 30 seconds, which Command paid for on
 * every visit whether or not anyone looked at it.
 */
export const PAPA_FLIGHTS_HREF = '/alpha?tab=tracking'

const LIVE_MAP: CommandDestination = {
  href: '/tracking/live',
  title: 'Live map',
  detail: 'Where officers and convoys are right now.',
  icon: 'map',
}

const MONITOR_AND_MAP: CommandDestination = {
  href: '/command/watch?from=command',
  title: 'Monitor + map',
  detail: 'Journey status and the live map side by side.',
  icon: 'split',
}

/**
 * `canOpenLiveMap` is the check /tracking/live applies (canViewLiveTracking),
 * so nothing listed here bounces the officer who taps it.
 */
export function commandGroups(canOpenLiveMap: boolean): CommandGroup[] {
  return [
    {
      id: 'watch',
      title: 'Watch live',
      items: [
        ...(canOpenLiveMap ? [LIVE_MAP, MONITOR_AND_MAP] : []),
        {
          href: '/operations-monitor',
          title: 'Operations monitor',
          detail: 'Every active journey and who is on it.',
          icon: 'monitor',
        },
        {
          href: PAPA_FLIGHTS_HREF,
          title: 'Papa flights',
          detail: 'Live flight map and arrival times for Papas in the air.',
          icon: 'flights',
        },
      ],
    },
    {
      id: 'manage',
      title: 'Plan and manage',
      items: [
        {
          href: '/journeys',
          title: 'Journeys',
          detail: "Plan a Papa's movement and follow its progress.",
          icon: 'journeys',
        },
        {
          href: '/incidents',
          title: 'Incidents',
          detail: 'Report a problem or follow up an open one.',
          icon: 'incidents',
        },
        {
          href: '/echo',
          title: 'Echo and equipment',
          detail: 'Equipment readiness and pre-programme checklists.',
          icon: 'equipment',
        },
      ],
    },
  ]
}
