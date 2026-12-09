using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using SessionApp.Api.Models;
using Group = SessionApp.Api.Models.Group;

namespace SessionApp.Api.Services;

/// <summary>A city within a region or directly within a country, with its public-group count.</summary>
public record LocationCityDto(string Name, string Slug, int Count);

public record LocationRegionDto(string Name, string Slug, int Count, List<LocationCityDto> Cities);

/// <summary>
/// One country in the session-location tree (GET /api/groups/locations). <c>Cities</c> holds
/// cities of groups that gave no region.
/// </summary>
public record LocationCountryDto(string CountryCode, string Slug, int Count, List<LocationRegionDto> Regions, List<LocationCityDto> Cities);

/// <summary>
/// Structured group location (country → optional region → city) behind the
/// <c>/sessions/{country}/{region}/{city}</c> landing pages. Slug rules mirror
/// <c>frontend/src/seo/locations.ts</c>; both are pinned by the same test vectors.
/// </summary>
public static partial class GroupLocation
{
    public const int MaxPartLength = 100;

    [GeneratedRegex("^[A-Za-z]{2}$")]
    private static partial Regex CountryCodePattern();

    [GeneratedRegex("[^a-z0-9]+")]
    private static partial Regex NonSlugChars();

    /// <summary>
    /// Normalizes an ISO 3166-1 alpha-2 code to upper case. Blank input is valid and means "no
    /// country" (<paramref name="code"/> null); anything else that isn't two letters is invalid.
    /// </summary>
    public static bool TryNormalizeCountryCode(string? raw, out string? code)
    {
        code = null;
        if (string.IsNullOrWhiteSpace(raw)) return true;
        var trimmed = raw.Trim();
        if (!CountryCodePattern().IsMatch(trimmed)) return false;
        code = trimmed.ToUpperInvariant();
        return true;
    }

    /// <summary>Trimmed, length-capped free-text location part, or null when blank.</summary>
    public static string? CleanPart(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var trimmed = raw.Trim();
        return trimmed.Length > MaxPartLength ? trimmed[..MaxPartLength].TrimEnd() : trimmed;
    }

    /// <summary>"São Paulo" → "sao-paulo", "County Clare" → "county-clare". Null when nothing usable remains.</summary>
    public static string? Slug(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var decomposed = value.Trim().Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(decomposed.Length);
        foreach (var c in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) sb.Append(c);
        }
        var slug = NonSlugChars().Replace(sb.ToString().ToLowerInvariant(), "-").Trim('-');
        return slug.Length == 0 ? null : slug;
    }

    /// <summary>A group appears on location pages only once it has a country and a city.</summary>
    public static bool IsComplete(Group group) =>
        !string.IsNullOrWhiteSpace(group.CountryCode) && Slug(group.City) is not null;

    /// <summary>
    /// True when <paramref name="group"/> is in the location named by the slugs. Region and city
    /// are optional, so a country page matches every group in it.
    /// </summary>
    public static bool Matches(Group group, string countrySlug, string? regionSlug, string? citySlug)
    {
        if (!IsComplete(group)) return false;
        if (!string.Equals(group.CountryCode, countrySlug, StringComparison.OrdinalIgnoreCase)) return false;
        if (regionSlug is not null && Slug(group.Region) != regionSlug) return false;
        if (citySlug is not null && Slug(group.City) != citySlug) return false;
        return true;
    }

    /// <summary>
    /// Builds the country → region → city tree with group counts. Display names use the spelling
    /// most groups gave for a slug (ties: first in input order), so "dublin" and "Dublin" pool
    /// together under one name.
    /// </summary>
    public static List<LocationCountryDto> BuildTree(IEnumerable<Group> groups)
    {
        var complete = groups.Where(IsComplete).ToList();

        return complete
            .GroupBy(g => g.CountryCode!.ToUpperInvariant())
            .Select(country =>
            {
                var regions = country
                    .Where(g => Slug(g.Region) is not null)
                    .GroupBy(g => Slug(g.Region)!)
                    .Select(region => new LocationRegionDto(
                        PreferredName(region.Select(g => g.Region!)),
                        region.Key,
                        region.Count(),
                        Cities(region)))
                    .OrderByDescending(r => r.Count).ThenBy(r => r.Name, StringComparer.OrdinalIgnoreCase)
                    .ToList();

                return new LocationCountryDto(
                    country.Key,
                    country.Key.ToLowerInvariant(),
                    country.Count(),
                    regions,
                    Cities(country.Where(g => Slug(g.Region) is null)));
            })
            .OrderByDescending(c => c.Count).ThenBy(c => c.CountryCode, StringComparer.Ordinal)
            .ToList();
    }

    private static List<LocationCityDto> Cities(IEnumerable<Group> groups) =>
        groups
            .GroupBy(g => Slug(g.City)!)
            .Select(city => new LocationCityDto(PreferredName(city.Select(g => g.City!)), city.Key, city.Count()))
            .OrderByDescending(c => c.Count).ThenBy(c => c.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();

    private static string PreferredName(IEnumerable<string> spellings) =>
        spellings
            .Select(s => s.Trim())
            .GroupBy(s => s, StringComparer.Ordinal)
            .OrderByDescending(g => g.Count())
            .First()
            .Key;

    /// <summary>Site paths of every location page in the tree: countries, regions, and cities.</summary>
    public static IEnumerable<string> HubPaths(IEnumerable<LocationCountryDto> tree)
    {
        foreach (var country in tree)
        {
            var countryPath = $"/sessions/{country.Slug}";
            yield return countryPath;
            foreach (var region in country.Regions)
            {
                yield return $"{countryPath}/{region.Slug}";
                foreach (var city in region.Cities) yield return $"{countryPath}/{region.Slug}/{city.Slug}";
            }
            // Region-less cities share the second path segment with regions; a city whose slug is
            // also a region's in the same country resolves to the region, so it gets no page.
            var regionSlugs = country.Regions.Select(r => r.Slug).ToHashSet(StringComparer.Ordinal);
            foreach (var city in country.Cities.Where(c => !regionSlugs.Contains(c.Slug)))
            {
                yield return $"{countryPath}/{city.Slug}";
            }
        }
    }
}
