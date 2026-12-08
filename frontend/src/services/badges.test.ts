import { describe, it, expect } from 'vitest'
import { BADGE_CATALOG, getBadgeInfo } from './badges'

describe('badges', () => {
  it.each(Object.keys(BADGE_CATALOG))('describes %s with an icon, label and description', (key) => {
    const badge = getBadgeInfo(key)

    expect(badge.icon).not.toBe('')
    expect(badge.label).not.toBe('')
    expect(badge.description).not.toBe('')
  })

  it('covers exactly the badge keys the server awards', () => {
    // Mirrors GamificationService.BadgeLabel in api/Shared/Services/GamificationService.cs.
    // A badge added there without a catalog entry here renders as a bare key with an award icon.
    expect(Object.keys(BADGE_CATALOG).sort()).toEqual([
      'active-100',
      'active-20',
      'active-5',
      'active-50',
      'custom-setting',
      'ear-first',
      'first-friend',
      'first-group',
      'first-practice',
      'first-rsvp',
      'first-set',
      'first-setting',
      'first-vote',
      'friends-5',
      'interval-first',
      'interval-perfect',
      'interval-perfect-play',
      'interval-rounds-10',
      'interval-rounds-200',
      'interval-rounds-50',
      'key-explorer',
      'multi-rhythm',
      'practice-250',
      'practice-50',
      'rust-buster',
      'sets-10',
      'streak-100',
      'streak-30',
      'streak-365',
      'streak-7',
    ])
  })

  it('falls back to a generic badge for an unknown key', () => {
    const badge = getBadgeInfo('streak-1000')

    expect(badge.icon).toBe('award')
    expect(badge.label).toBe('streak-1000') // shows the raw key rather than nothing
    expect(badge.description).toBe('')
  })

  it('gives every catalog badge a distinct icon', () => {
    const icons = Object.values(BADGE_CATALOG).map((b) => b.icon)

    expect(new Set(icons).size).toBe(icons.length)
  })

  it('has a distinct label per badge', () => {
    const labels = Object.values(BADGE_CATALOG).map((b) => b.label)

    expect(new Set(labels).size).toBe(labels.length)
  })
})
