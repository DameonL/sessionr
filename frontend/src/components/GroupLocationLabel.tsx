"use client";

import Link from '@/utils/routerCompat'
import { formatLocation, groupLocationPath, type GroupLocationFields } from '../seo/locations'
import { IconMapPin } from './Icons'

/**
 * "Portland, Oregon, United States" with a map pin, linked to the group's /sessions location page
 * when its location is complete. Renders nothing for a group with no location at all.
 */
export function GroupLocationLabel({
  location,
  className,
  iconSize = 13,
}: {
  location: GroupLocationFields
  className?: string
  iconSize?: number
}) {
  const text = formatLocation(location)
  if (!text) return null
  const path = groupLocationPath(location)
  const content = (
    <>
      <IconMapPin size={iconSize} /> {text}
    </>
  )
  return path ? (
    <Link href={path} className={className} style={{ color: 'var(--accent)' }} prefetch={false}>
      {content}
    </Link>
  ) : (
    <span className={className} style={{ color: 'var(--accent)' }}>
      {content}
    </span>
  )
}
