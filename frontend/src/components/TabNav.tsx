"use client";

import type { ReactNode } from 'react'
import Link from '@/utils/routerCompat'
import { useRouter } from '@/utils/routerCompat'

export interface Tab {
  href: string
  label: string
  icon?: ReactNode
  badge?: number
}

/**
 * Unified segmented pill navigation used across detail and multi-view sections
 * (Tune Library, Practice Room, Group Details, Public Profile).
 *
 * When `mobileMode="select"` (default for 5+ tabs), collapses to a compact
 * native select on narrow screens. When `mobileMode="scroll"`, keeps the pill
 * bar as a single horizontally scrollable row.
 */
export function TabNav({
  tabs,
  activeHref,
  fallbackHref,
  label,
  mobileMode,
}: {
  tabs: Tab[]
  /** The current path; the tab matching it is highlighted. */
  activeHref: string
  /** Selected in the mobile picker when nothing matches — normally the section's index route. */
  fallbackHref: string
  /** Describes the section for screen readers, e.g. "Group Details". */
  label: string
  /** Defaults to "scroll" for <= 4 tabs and "select" for 5+ tabs. */
  mobileMode?: 'scroll' | 'select'
}) {
  const router = useRouter()
  const mode = mobileMode ?? (tabs.length <= 4 ? 'scroll' : 'select')

  return (
    <nav className="tab-nav" aria-label={`${label} Section Navigation`}>
      {mode === 'select' && (
        <div className="mobile-tab-select" style={{ marginBottom: '0.75rem' }}>
          <label>
            Jump to section
            <select
              value={tabs.find((t) => t.href === activeHref)?.href ?? fallbackHref}
              onChange={(e) => router.push(e.target.value)}
            >
              {tabs.map((tab) => (
                <option key={tab.href} value={tab.href}>
                  {tab.label}{tab.badge !== undefined ? ` (${tab.badge})` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div
        className={mode === 'scroll' ? 'tab-nav-pills tab-nav-scrollable' : 'tab-nav-pills'}
        style={mode === 'scroll' ? { display: 'inline-flex' } : undefined}
      >
        {tabs.map((tab) => {
          const active = activeHref === tab.href
          return (
            <Link
              key={tab.href}
              href={tab.href}
              prefetch={false}
              aria-current={active ? 'page' : undefined}
              className={`tab-nav-item${active ? ' active' : ''}`}
            >
              {tab.icon && <span className="tab-nav-icon" aria-hidden="true">{tab.icon}</span>}
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span className="tab-nav-badge">{tab.badge}</span>
              )}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
