import { showToast } from '../state/appState'
import type { BadgeIconKey } from '../components/Icons'

export interface BadgeInfo {
  icon: BadgeIconKey
  label: string
  description: string
}

/** Mirrors the badge keys awarded server-side in api/Shared/Services/GamificationService.cs. */
export const BADGE_CATALOG: Record<string, BadgeInfo> = {
  'first-practice': {
    icon: 'sprout',
    label: 'First Steps',
    description: 'Logged your first practice.',
  },
  'streak-7': {
    icon: 'flame',
    label: 'Week Warrior',
    description: 'Practiced 7 days in a row.',
  },
  'streak-30': {
    icon: 'flame',
    label: 'Dedicated',
    description: 'Practiced 30 days in a row.',
  },
  'streak-100': {
    icon: 'flame',
    label: 'Century',
    description: 'Practiced 100 days in a row.',
  },
  'streak-365': {
    icon: 'flame',
    label: 'Marathon',
    description: 'Practiced 365 days in a row.',
  },
  'active-5': {
    icon: 'music',
    label: 'Getting Started',
    description: '5 tunes at Active status.',
  },
  'active-20': {
    icon: 'music',
    label: 'Session Ready',
    description: '20 tunes at Active status.',
  },
  'interval-first': {
    icon: 'headphones',
    label: 'Open Ears',
    description: 'Finished your first interval round.',
  },
  'interval-perfect': {
    icon: 'target',
    label: 'Perfect Pitch Gap',
    description: 'Got every interval right in a round of 10 or more.',
  },
  'interval-perfect-play': {
    icon: 'target',
    label: 'By Ear',
    description: 'A perfect round of 10 or more, played back on your instrument.',
  },
  'interval-rounds-10': {
    icon: 'headphones',
    label: 'Tuning In',
    description: 'Finished 10 interval rounds.',
  },
  'interval-rounds-50': {
    icon: 'headphones',
    label: 'Keen Ear',
    description: 'Finished 50 interval rounds.',
  },
  'interval-rounds-200': {
    icon: 'headphones',
    label: 'Golden Ear',
    description: 'Finished 200 interval rounds.',
  },
}

export function getBadgeInfo(badgeKey: string): BadgeInfo {
  return BADGE_CATALOG[badgeKey] ?? { icon: 'award', label: badgeKey, description: '' }
}

/** Shows one toast per newly-earned badge key, e.g. from a logPractice() response. */
export function showBadgeToasts(newBadges: string[] | undefined) {
  for (const key of newBadges ?? []) {
    const badge = getBadgeInfo(key)
    showToast(`Badge earned: ${badge.label}!`, 'success')
  }
}
