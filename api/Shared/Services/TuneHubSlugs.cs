using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using SessionApp.Api.Models;

namespace SessionApp.Api.Services;

/// <summary>
/// URL slugs for the tune-type and key landing pages (<c>/tunes/type/reels</c>,
/// <c>/tunes/type/reels/d-major</c>). Mirrors <c>frontend/src/seo/tuneHubs.ts</c>, and both
/// sides are pinned by the same test vectors, so a hub link the frontend builds always resolves
/// here.
/// </summary>
public static partial class TuneHubSlugs
{
    /// <summary>Tune types that get a hub page. <see cref="TuneType.Other"/> is a catch-all, not a genre.</summary>
    public static readonly IReadOnlyDictionary<TuneType, string> TypeSlugs = new Dictionary<TuneType, string>
    {
        [TuneType.Reel] = "reels",
        [TuneType.Jig] = "jigs",
        [TuneType.SlipJig] = "slip-jigs",
        [TuneType.Hornpipe] = "hornpipes",
        [TuneType.Polka] = "polkas",
        [TuneType.Slide] = "slides",
        [TuneType.Waltz] = "waltzes",
        [TuneType.March] = "marches",
        [TuneType.Strathspey] = "strathspeys",
        [TuneType.Barndance] = "barndances",
        [TuneType.Mazurka] = "mazurkas",
        [TuneType.Air] = "airs",
    };

    /// <summary>Every spelling of a mode, mapped to its slug word. Matches abcTools.ts MODE_ALIASES.</summary>
    private static readonly Dictionary<string, string> ModeWords = new(StringComparer.OrdinalIgnoreCase)
    {
        [""] = "major",
        ["maj"] = "major",
        ["major"] = "major",
        ["ion"] = "major",
        ["ionian"] = "major",
        ["m"] = "minor",
        ["min"] = "minor",
        ["minor"] = "minor",
        ["aeo"] = "minor",
        ["aeolian"] = "minor",
        ["mix"] = "mixolydian",
        ["mixolydian"] = "mixolydian",
        ["dor"] = "dorian",
        ["dorian"] = "dorian",
        ["phr"] = "phrygian",
        ["phrygian"] = "phrygian",
        ["lyd"] = "lydian",
        ["lydian"] = "lydian",
        ["loc"] = "locrian",
        ["locrian"] = "locrian",
    };

    [GeneratedRegex(@"^\s*([A-Ga-g])\s*([#b♯♭]?)\s*([A-Za-z ]*?)\s*$")]
    private static partial Regex KeyPattern();

    /// <summary>
    /// Slug for an ABC key such as <c>D</c>, <c>Em</c>, <c>Ador</c> or <c>F#min</c>
    /// (<c>d-major</c>, <c>e-minor</c>, <c>a-dorian</c>, <c>f-sharp-minor</c>). Null when the key
    /// isn't a plain tonic + mode (e.g. <c>HP</c>, <c>none</c>, or explicit accidentals), so it gets no hub.
    /// </summary>
    public static string? KeySlug(string? key)
    {
        if (string.IsNullOrWhiteSpace(key)) return null;
        var match = KeyPattern().Match(key);
        if (!match.Success) return null;

        var mode = match.Groups[3].Value.Replace(" ", string.Empty);
        if (!ModeWords.TryGetValue(mode, out var modeWord)) return null;

        var accidental = match.Groups[2].Value switch
        {
            "#" or "♯" => "-sharp",
            "b" or "♭" => "-flat",
            _ => string.Empty,
        };
        return $"{char.ToLowerInvariant(match.Groups[1].Value[0])}{accidental}-{modeWord}";
    }
}
