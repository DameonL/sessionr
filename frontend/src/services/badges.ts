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
    icon: 'calendar-check',
    label: 'Dedicated',
    description: 'Practiced 30 days in a row.',
  },
  'streak-100': {
    icon: 'medal',
    label: 'Century',
    description: 'Practiced 100 days in a row.',
  },
  'streak-365': {
    icon: 'crown',
    label: 'Marathon',
    description: 'Practiced 365 days in a row.',
  },
  'active-5': {
    icon: 'music',
    label: 'Getting Started',
    description: '5 tunes at Active status.',
  },
  'active-20': {
    icon: 'book-open',
    label: 'Session Ready',
    description: '20 tunes at Active status.',
  },
  'active-50': {
    icon: 'layers',
    label: 'Session Regular',
    description: '50 tunes at Active status (+50 bonus points).',
  },
  'active-100': {
    icon: 'library',
    label: 'Walking Tunebook',
    description: '100 tunes at Active status (+150 bonus points).',
  },
  'multi-rhythm': {
    icon: 'compass',
    label: 'All-Rounder',
    description: 'Active tunes across 4 or more rhythm types (+25 bonus points).',
  },
  'key-explorer': {
    icon: 'key-round',
    label: 'Key Explorer',
    description: 'Active tunes in 5 or more distinct keys (+25 bonus points).',
  },
  'custom-setting': {
    icon: 'feather',
    label: 'Personal Touch',
    description: 'Saved a custom ABC setting on a repertoire tune.',
  },
  'practice-50': {
    icon: 'repeat-2',
    label: 'Fifty Passes',
    description: 'Logged 50 total practice sessions (+50 bonus points).',
  },
  'practice-250': {
    icon: 'star',
    label: 'Seasoned Player',
    description: 'Logged 250 total practice sessions (+200 bonus points).',
  },
  'rust-buster': {
    icon: 'refresh-cw',
    label: 'Rust Buster',
    description: 'Practiced a tune after 30+ days without practice.',
  },
  'first-set': {
    icon: 'list-music',
    label: 'Set Builder',
    description: 'Created your first medley set.',
  },
  'sets-10': {
    icon: 'disc',
    label: 'Session Leader',
    description: 'Created 10 medley sets (+50 bonus points).',
  },
  'first-group': {
    icon: 'users',
    label: 'Joined the Circle',
    description: 'Joined your first session group.',
  },
  'first-rsvp': {
    icon: 'calendar',
    label: 'See You There',
    description: 'RSVPed Going to a group session.',
  },
  'first-friend': {
    icon: 'user-check',
    label: 'Session Buddy',
    description: 'Connected with your first friend.',
  },
  'friends-5': {
    icon: 'heart-handshake',
    label: 'Full Table',
    description: 'Connected with 5 session friends (+25 bonus points).',
  },
  'first-setting': {
    icon: 'pen-tool',
    label: 'Tune Scribe',
    description: 'Submitted an alternate ABC setting to the library.',
  },
  'first-vote': {
    icon: 'thumbs-up',
    label: 'Taste Maker',
    description: 'Voted on a community tune setting.',
  },
  'ear-first': {
    icon: 'ear',
    label: 'Learned by Ear',
    description: 'Completed a tune in the Ear Trainer.',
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
    icon: 'mic',
    label: 'By Ear',
    description: 'A perfect round of 10 or more, played back on your instrument.',
  },
  'interval-rounds-10': {
    icon: 'waveform',
    label: 'Tuning In',
    description: 'Finished 10 interval rounds.',
  },
  'interval-rounds-50': {
    icon: 'sparkles',
    label: 'Keen Ear',
    description: 'Finished 50 interval rounds.',
  },
  'interval-rounds-200': {
    icon: 'trophy',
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
