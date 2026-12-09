"use client";

import { useMemo } from 'react'
import { REGION_OPTIONS, countryOptions } from '../seo/locations'

export interface LocationValue {
  countryCode: string
  region: string
  city: string
}

export const EMPTY_LOCATION: LocationValue = { countryCode: '', region: '', city: '' }

/**
 * Country → region → city inputs for a session group. A group with a country and a city is listed
 * on the /sessions location pages, so the country is a fixed list and, for the countries in
 * REGION_OPTIONS, so is the region: free text would split one place across spellings.
 */
export function LocationFields({
  value,
  onChange,
  disabled,
}: {
  value: LocationValue
  onChange: (next: LocationValue) => void
  disabled?: boolean
}) {
  const countries = useMemo(countryOptions, [])
  const regionConfig = REGION_OPTIONS[value.countryCode]
  // Keep a stored region selectable even if it predates the fixed list.
  const regionChoices =
    regionConfig && value.region && !regionConfig.regions.includes(value.region)
      ? [value.region, ...regionConfig.regions]
      : regionConfig?.regions

  const labelStyle = { display: 'block', marginBottom: '0.25rem', fontWeight: 600 } as const

  return (
    <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.75rem' }} disabled={disabled}>
      <legend style={{ ...labelStyle, padding: 0 }}>Location</legend>
      <p className="tune-meta" style={{ margin: '-0.4rem 0 0', fontSize: '0.85rem' }}>
        Public groups with a country and city are listed on the sessions-by-location pages.
      </p>
      <div className="form-row">
        <label>
          Country
          <select
            value={value.countryCode}
            onChange={(e) => {
              const countryCode = e.target.value
              const nextRegions = REGION_OPTIONS[countryCode]?.regions
              onChange({
                ...value,
                countryCode,
                region: nextRegions && !nextRegions.includes(value.region) ? '' : value.region,
              })
            }}
          >
            <option value="">Select a country…</option>
            {countries.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {regionConfig ? regionConfig.label : 'Region, state, or county (optional)'}
          {regionChoices ? (
            <select value={value.region} onChange={(e) => onChange({ ...value, region: e.target.value })}>
              <option value="">Select…</option>
              {regionChoices.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              maxLength={100}
              value={value.region}
              onChange={(e) => onChange({ ...value, region: e.target.value })}
            />
          )}
        </label>
      </div>
      <label>
        City or town
        <input
          type="text"
          maxLength={100}
          placeholder="e.g. Ennis"
          value={value.city}
          onChange={(e) => onChange({ ...value, city: e.target.value })}
        />
      </label>
    </fieldset>
  )
}
