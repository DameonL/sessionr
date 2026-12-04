using System;
using System.Buffers;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace SessionApp.Api.Services;

/// <summary>
/// Pure, dependency-free primitives for turning a melody's absolute MIDI note
/// sequence into a transposition-invariant "fingerprint" (a semitone interval
/// sequence) and scoring how well a live-captured snippet matches one, via
/// local alignment (Smith–Waterman). Used by <see cref="TuneHeuristics"/> to
/// compute each tune's stored fingerprint, and by <see cref="TuneMatchIndex"/>
/// to score a played snippet against every candidate.
///
/// Deliberately independent of the EF models — this is math over int arrays.
/// </summary>
public static class MelodyFingerprint
{
    /// <summary>
    /// A candidate is worth surfacing at all above this confidence (0-100).
    /// Below this, the tune is still returned (nothing is hidden server-side)
    /// but callers should treat the result as "no confident match".
    /// </summary>
    public const int ConfidenceThresholdPercent = 40;

    /// <summary>
    /// A query shorter than this (in intervals) can't produce a meaningful
    /// confidence at all, regardless of coverage: a 1-interval query trivially
    /// clears any coverage ratio by matching one coincidental interval
    /// anywhere in a candidate — near-certain for a common interval against a
    /// 50-150 note fingerprint — which without this floor produced a spurious
    /// 100% "match" from as little as two arbitrary notes.
    /// </summary>
    private const int MinQueryLength = 4;

    /// <summary>Consecutive interval tokens hashed together for candidate narrowing.</summary>
    private const int ShingleLength = 5;

    // Smith-Waterman scoring, in doubled integer units so the affine gap costs
    // below (which include a half-point extend cost) stay exact integers. An
    // octave-off note (a known pitch-detector failure mode — see
    // pitchDetector.ts) gets partial credit rather than a full penalty.
    private const int ExactMatchScore = 4;
    private const int OctaveErrorScore = 2;
    private const int MismatchScore = -2;

    // A semitone out is the one wrong interval worth forgiving rather than punishing: it is
    // what a modal difference between two settings looks like (a C natural against a C sharp)
    // and also what the pitch detector's own jitter produces at a note boundary. Small on
    // purpose — enough that a near miss doesn't cost the same as an unrelated note, not enough
    // to make being a semitone wrong a cheap way to match. Measured on real recordings, +1
    // lifted every target; +2 started lifting the decoys with them.
    private const int NearMissScore = 1;

    // Affine gap costs (Gotoh's algorithm): opening a gap costs more than
    // continuing one already open, so a burst of several consecutive noise
    // notes — the common failure mode in a loud, busy session — is charged
    // once for the burst rather than once per note. In real (halved) units
    // this is gapOpen=-2, gapExtend=-0.5, versus a flat -1/note before.
    private const int GapOpenScore = -4;
    private const int GapExtendScore = -1;

    // A live-played query legitimately contains notes with no fingerprint
    // counterpart at all: rolls/cuts/trebles are full, articulated notes in
    // a recording even though TuneHeuristics strips ABC grace notes from the
    // stored fingerprint. Up to this many consecutive query intervals can
    // consolidate into a single step (see LocalAlign) when their signed sum
    // still lands on the candidate's next interval, so an ornament scores
    // like a clean match instead of paying a gap penalty per inserted note.
    private const int OrnamentConsolidationMax = 3;

    /// <summary>
    /// Collapses immediately-repeated pitches (A,A,B -> A,B) and diffs the rest into
    /// signed semitone intervals. Repeat-collapsing matters because the live capture
    /// structurally cannot represent a sustained/re-attacked identical pitch (see
    /// pitchDetector.ts's firedMidi debounce) — both sides of a comparison must be
    /// built the same way for the intervals to line up.
    /// </summary>
    public static int[] ToIntervals(IReadOnlyList<int> midis)
    {
        if (midis.Count < 2) return [];

        var collapsed = new List<int>(midis.Count) { midis[0] };
        for (var i = 1; i < midis.Count; i++)
        {
            if (midis[i] != collapsed[^1]) collapsed.Add(midis[i]);
        }

        if (collapsed.Count < 2) return [];

        var intervals = new int[collapsed.Count - 1];
        for (var i = 0; i < intervals.Length; i++)
        {
            intervals[i] = collapsed[i + 1] - collapsed[i];
        }
        return intervals;
    }

    public static string ToIntervalString(IReadOnlyList<int> midis) =>
        string.Join(',', ToIntervals(midis));

    /// <summary>
    /// Repeats a candidate's intervals until it is at least <paramref name="minLength"/> long.
    ///
    /// A ~20 second sample of someone playing covers more than one pass of a short tune, so the
    /// query is routinely *longer* than the stored fingerprint (measured: 127 query intervals
    /// against a 113-interval reel). <see cref="Confidence"/> normalises by query length, so
    /// whatever the candidate cannot reach is unalignable and caps the score no matter how well
    /// the tune was played — and the coverage floor can zero the correct answer outright. Players
    /// cycle a tune several times through; the fingerprint it is compared against should too.
    ///
    /// The junction between repeats is left as a plain concatenation: the interval from the
    /// tune's last note back to its first is not knowable from the interval sequence alone, and
    /// one wrong interval per lap is comfortably absorbed by local alignment's affine gaps.
    /// </summary>
    public static int[] TileToAtLeast(int[] intervals, int minLength)
    {
        if (intervals.Length == 0 || intervals.Length >= minLength) return intervals;

        var laps = (int)Math.Ceiling((double)minLength / intervals.Length);
        var tiled = new int[intervals.Length * laps];
        for (var lap = 0; lap < laps; lap++)
        {
            Array.Copy(intervals, 0, tiled, lap * intervals.Length, intervals.Length);
        }
        return tiled;
    }

    /// <summary>
    /// Parses a stored fingerprint back into intervals, skipping anything unparseable.
    /// Deliberately lenient: this runs over every row when TuneMatchIndex rebuilds, so one
    /// malformed legacy value (a stray trailing comma, a whitespace-only string) must degrade
    /// to "that tune isn't in the index" rather than throwing and leaving there to be no index.
    /// </summary>
    public static int[] ParseIntervalString(string? s)
    {
        if (string.IsNullOrWhiteSpace(s)) return [];

        var parts = s.Split(',');
        var parsed = new List<int>(parts.Length);
        foreach (var part in parts)
        {
            if (int.TryParse(part.Trim(), out var value))
            {
                parsed.Add(value);
            }
        }
        return parsed.ToArray();
    }

    /// <summary>
    /// Zero-allocation span parser mirroring <see cref="ParseIntervalString"/>, appending
    /// parsed intervals into <paramref name="destination"/> as <see cref="sbyte"/> (lossless
    /// for MIDI semitone differences in [-127, 127]). Avoids <c>string.Split</c> churn when
    /// streaming tens of thousands of fingerprints into <see cref="TuneMatchIndex"/>.
    /// </summary>
    public static int ParseIntervalsInto(ReadOnlySpan<char> s, List<sbyte> destination)
    {
        destination.Clear();
        if (s.IsEmpty) return 0;

        var start = 0;
        while (start < s.Length)
        {
            var comma = s[start..].IndexOf(',');
            var token = (comma < 0 ? s[start..] : s.Slice(start, comma)).Trim();
            if (int.TryParse(token, NumberStyles.Integer, CultureInfo.InvariantCulture, out var value))
            {
                destination.Add((sbyte)Math.Clamp(value, sbyte.MinValue, sbyte.MaxValue));
            }
            if (comma < 0) break;
            start += comma + 1;
        }
        return destination.Count;
    }

    /// <summary>Side length of the pitch-class transition matrix, and its flattened size.</summary>
    private const int PitchClasses = 12;
    private const int ProfileCells = PitchClasses * PitchClasses;

    /// <summary>
    /// How often each ordered pair of consecutive pitch classes occurs, as a flattened 12x12
    /// unit vector indexed <c>from * 12 + to</c>.
    ///
    /// This is deliberately *not* derivable from the interval fingerprint — collapsing a melody
    /// to intervals discards absolute pitch, which is the whole point of that representation but
    /// also throws away the tune's key/mode colour.
    ///
    /// Transitions rather than a plain histogram of note usage, because a histogram only
    /// describes a tune's note *inventory*, and a library is full of tunes that share one: two
    /// reels in D use the same seven notes in roughly the same proportions. Measured on the
    /// sample recordings, a histogram ranked one of them second behind a decoy it was separated
    /// from by 0.001 — a coin-flip — while this form ranked every recording first and roughly
    /// doubled the spread between the correct tune and the field, because it describes how the
    /// melody *moves* rather than what it is built from.
    /// </summary>
    public static double[] ToPitchClassProfile(IReadOnlyList<int> midis)
    {
        var counts = new double[ProfileCells];
        for (var i = 1; i < midis.Count; i++)
        {
            var from = ((midis[i - 1] % PitchClasses) + PitchClasses) % PitchClasses;
            var to = ((midis[i] % PitchClasses) + PitchClasses) % PitchClasses;
            counts[from * PitchClasses + to]++;
        }

        var norm = 0.0;
        foreach (var c in counts) norm += c * c;
        norm = Math.Sqrt(norm);
        if (norm == 0) return counts;

        for (var i = 0; i < ProfileCells; i++) counts[i] /= norm;
        return counts;
    }

    /// <summary>
    /// Serializes a profile as <c>index:value</c> pairs for the non-zero cells only. Most of the
    /// 144 cells are empty for any real tune — a melody only ever uses a handful of the possible
    /// transitions — so a sparse form keeps these rows close to the size of the plain histogram
    /// they replace, which matters because the match index materializes every row on rebuild.
    /// </summary>
    public static string ToPitchClassProfileString(IReadOnlyList<int> midis)
    {
        var profile = ToPitchClassProfile(midis);
        return string.Join(',', Enumerable.Range(0, ProfileCells)
            .Where(i => profile[i] > 0)
            .Select(i => $"{i}:{profile[i].ToString("0.#####", CultureInfo.InvariantCulture)}"));
    }

    /// <summary>
    /// Parses a stored profile, returning null if it isn't usable. Lenient for the same reason as
    /// <see cref="ParseIntervalString"/>: this runs over every row when the index rebuilds, so a
    /// malformed legacy value — including a profile written in the previous 12-value format —
    /// must cost that row alone and leave it scoring on alignment only.
    /// </summary>
    public static double[]? ParsePitchClassProfile(string? s)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;

        var parsed = new double[ProfileCells];
        var any = false;
        foreach (var part in s.Split(','))
        {
            var separator = part.IndexOf(':');
            if (separator <= 0) return null;

            if (!int.TryParse(part[..separator].Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var index)
                || index < 0 || index >= ProfileCells)
            {
                return null;
            }
            if (!double.TryParse(part[(separator + 1)..].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var value))
            {
                return null;
            }
            parsed[index] = value;
            any = true;
        }
        return any ? parsed : null;
    }

    private const double InvUShortMax = 1.0 / ushort.MaxValue;

    /// <summary>
    /// Zero-allocation span parser mirroring <see cref="ParsePitchClassProfile"/>, writing only
    /// the stored sparse cells into <paramref name="cells"/> and <paramref name="values"/>
    /// (quantized onto <c>0..65535</c> for <c>[0, 1]</c>, max error &lt; 1e-5). Clears both
    /// destinations and returns <see langword="false"/> on any malformed token.
    /// </summary>
    public static bool ParseSparsePitchClassProfileInto(
        ReadOnlySpan<char> s,
        List<byte> cells,
        List<ushort> values)
    {
        cells.Clear();
        values.Clear();
        var trimmedAll = s.Trim();
        if (trimmedAll.IsEmpty) return false;

        var start = 0;
        while (start < s.Length)
        {
            var comma = s[start..].IndexOf(',');
            var part = comma < 0 ? s[start..] : s.Slice(start, comma);
            var separator = part.IndexOf(':');
            if (separator <= 0)
            {
                cells.Clear();
                values.Clear();
                return false;
            }

            if (!int.TryParse(part[..separator].Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var index)
                || index < 0 || index >= ProfileCells)
            {
                cells.Clear();
                values.Clear();
                return false;
            }

            if (!double.TryParse(part[(separator + 1)..].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var value))
            {
                cells.Clear();
                values.Clear();
                return false;
            }

            cells.Add((byte)index);
            values.Add((ushort)Math.Clamp(Math.Round(value * ushort.MaxValue), 0, ushort.MaxValue));

            if (comma < 0) break;
            start += comma + 1;
        }

        return cells.Count > 0;
    }

    /// <summary>
    /// Cosine similarity (0-1) between two pitch-class transition profiles, maximised over all
    /// twelve transpositions.
    ///
    /// Rotating both axes together is what keeps this transposition-invariant, matching the
    /// interval fingerprint's existing guarantee. Comparing profiles in place instead is
    /// measurably better when the player is in the tune's usual key and measurably worse
    /// otherwise — a query transposed by three semitones dropped every test recording back below
    /// the surfacing threshold, while this form scored identically either way.
    /// </summary>
    public static double PitchClassSimilarity(double[] query, double[] candidate)
    {
        if (query.Length != ProfileCells || candidate.Length != ProfileCells) return 0;

        var best = 0.0;
        for (var rotation = 0; rotation < PitchClasses; rotation++)
        {
            var dot = 0.0;
            for (var from = 0; from < PitchClasses; from++)
            {
                for (var to = 0; to < PitchClasses; to++)
                {
                    var rotated = ((from + rotation) % PitchClasses) * PitchClasses + (to + rotation) % PitchClasses;
                    dot += query[from * PitchClasses + to] * candidate[rotated];
                }
            }
            if (dot > best) best = dot;
        }
        return best;
    }

    /// <summary>
    /// Sparse counterpart to <see cref="PitchClassSimilarity(double[], double[])"/> operating
    /// directly on the non-zero quantized cells stored by <see cref="TuneMatchIndex"/>.
    /// Evaluates only non-zero transitions across all 12 transpositions (~4-5x faster and
    /// mathematically equivalent to the dense 144-cell dot product within quantization error).
    /// </summary>
    public static double PitchClassSimilarity(
        double[] query,
        ReadOnlySpan<byte> candidateCells,
        ReadOnlySpan<ushort> candidateValues)
    {
        if (query.Length != ProfileCells || candidateCells.IsEmpty || candidateCells.Length != candidateValues.Length)
        {
            return 0;
        }

        var best = 0.0;
        for (var rotation = 0; rotation < PitchClasses; rotation++)
        {
            var dot = 0.0;
            for (var k = 0; k < candidateCells.Length; k++)
            {
                var cell = candidateCells[k];
                var from = cell / PitchClasses;
                var to = cell - (from * PitchClasses);
                var qFrom = from + rotation;
                if (qFrom >= PitchClasses) qFrom -= PitchClasses;
                var qTo = to + rotation;
                if (qTo >= PitchClasses) qTo -= PitchClasses;
                dot += query[qFrom * PitchClasses + qTo] * (candidateValues[k] * InvUShortMax);
            }
            if (dot > best) best = dot;
        }
        return best;
    }

    /// <summary>
    /// Share of the final score contributed by pitch-class similarity rather than by melodic
    /// alignment. Alignment stays dominant deliberately: the profile is a coarse signal that
    /// says "this is the right key and mode colour", which many tunes in a library share, so
    /// it is here to break ties and lift a correct-but-noisy alignment over the threshold, not
    /// to identify a tune on its own.
    /// </summary>
    private const double PitchClassWeight = 0.3;

    /// <summary>
    /// Pitch-class similarity below this counts for nothing, and the range above it is rescaled
    /// onto 0-100.
    ///
    /// Set from where unrelated tunes actually land rather than fitted to an outcome: measured
    /// against the sample recordings, the mean similarity of every *wrong* tune fell between
    /// 0.47 and 0.56, so a floor here makes a typical decoy contribute nothing and only a
    /// genuinely similar profile score at all. Raising it trades absolute confidence for margin.
    /// </summary>
    private const double PitchClassFloor = 0.5;

    /// <summary>
    /// Blends the melodic alignment confidence (0-100) with pitch-class similarity. Falls back
    /// to alignment alone when a candidate has no stored profile, so a library that hasn't been
    /// backfilled yet degrades to the previous behaviour rather than scoring everything as zero.
    /// </summary>
    public static double FusedConfidence(double alignmentConfidence, double[]? query, double[]? candidate)
    {
        if (query is null || candidate is null) return alignmentConfidence;

        var similarity = PitchClassSimilarity(query, candidate);
        var scaled = Math.Clamp((similarity - PitchClassFloor) / (1 - PitchClassFloor), 0, 1) * 100;
        return alignmentConfidence * (1 - PitchClassWeight) + scaled * PitchClassWeight;
    }

    /// <summary>Sparse-candidate overload of <see cref="FusedConfidence(double, double[]?, double[]?)"/>.</summary>
    public static double FusedConfidence(
        double alignmentConfidence,
        double[]? query,
        ReadOnlySpan<byte> candidateCells,
        ReadOnlySpan<ushort> candidateValues)
    {
        if (query is null || candidateCells.IsEmpty) return alignmentConfidence;

        var similarity = PitchClassSimilarity(query, candidateCells, candidateValues);
        var scaled = Math.Clamp((similarity - PitchClassFloor) / (1 - PitchClassFloor), 0, 1) * 100;
        return alignmentConfidence * (1 - PitchClassWeight) + scaled * PitchClassWeight;
    }

    /// <summary>Hashes a single k-length shingle window of signed semitone intervals.</summary>
    public static long HashShingle(ReadOnlySpan<sbyte> window)
    {
        long hash = 17;
        for (var j = 0; j < window.Length; j++)
        {
            hash = hash * 31 + window[j];
        }
        return hash;
    }

    /// <summary>Hashes every length-<see cref="ShingleLength"/> window of consecutive intervals.</summary>
    public static IEnumerable<long> Shingles(int[] intervals, int k = ShingleLength)
    {
        if (intervals.Length < k) yield break;
        for (var i = 0; i <= intervals.Length - k; i++)
        {
            long hash = 17;
            for (var j = 0; j < k; j++)
            {
                hash = hash * 31 + intervals[i + j];
            }
            yield return hash;
        }
    }

    public readonly record struct AlignmentResult(int Score, int MatchedLength);

    /// <summary>
    /// Best-scoring contiguous local alignment of <paramref name="query"/> against
    /// <paramref name="candidate"/> (Smith–Waterman with affine gap costs, via
    /// Gotoh's three-matrix formulation). Local — not global — alignment is what
    /// makes this work for a short excerpt of a longer, possibly multi-part tune:
    /// the unmatched head/tail of the candidate isn't penalized.
    ///
    /// Uses a 4-row rolling ring buffer for H/hLen (OrnamentConsolidationMax + 1)
    /// and a 1-row E buffer rented from <see cref="ArrayPool{T}"/> instead of six
    /// full 2D matrices, avoiding multi-megabyte GC churn per match request.
    /// </summary>
    public static AlignmentResult LocalAlign(int[] query, int[] candidate)
    {
        if (query.Length == 0 || candidate.Length == 0) return new AlignmentResult(0, 0);

        const int ringRows = OrnamentConsolidationMax + 1;
        var rows = query.Length + 1;
        var cols = candidate.Length + 1;
        var ringSize = ringRows * cols;

        var pool = ArrayPool<int>.Shared;
        var h = pool.Rent(ringSize);
        var hLen = pool.Rent(ringSize);
        var e = pool.Rent(cols);
        var eLen = pool.Rent(cols);

        try
        {
            Array.Clear(h, 0, ringSize);
            Array.Clear(hLen, 0, ringSize);

            // Row/col 0 represent "no notes consumed yet" — a gap can't already be
            // open there, so extending from it must never look cheaper than opening
            // a fresh one.
            const int negInf = int.MinValue / 4;
            Array.Fill(e, negInf, 0, cols);
            Array.Clear(eLen, 0, cols);

            var bestScore = 0;
            var bestLen = 0;

            for (var i = 1; i < rows; i++)
            {
                var curRow = (i % ringRows) * cols;
                var prevRow = ((i - 1) % ringRows) * cols;
                h[curRow] = 0;
                hLen[curRow] = 0;

                var fVal = negInf;
                var fLenVal = 0;

                for (var j = 1; j < cols; j++)
                {
                    var eOpen = h[prevRow + j] + GapOpenScore;
                    var eExtend = e[j] + GapExtendScore;
                    if (eOpen >= eExtend)
                    {
                        e[j] = eOpen;
                        eLen[j] = hLen[prevRow + j] + 1;
                    }
                    else
                    {
                        e[j] = eExtend;
                        eLen[j] = eLen[j] + 1;
                    }

                    var fOpen = h[curRow + j - 1] + GapOpenScore;
                    var fExtend = fVal + GapExtendScore;
                    if (fOpen >= fExtend)
                    {
                        fVal = fOpen;
                        fLenVal = hLen[curRow + j - 1] + 1;
                    }
                    else
                    {
                        fVal = fExtend;
                        fLenVal++;
                    }

                    var delta = Math.Abs(query[i - 1] - candidate[j - 1]);
                    var subScore = delta == 0 ? ExactMatchScore
                        : delta == 12 || delta == 24 ? OctaveErrorScore
                        : delta == 1 ? NearMissScore
                        : MismatchScore;
                    var diag = h[prevRow + j - 1] + subScore;

                    var best = 0;
                    var bestCellLen = 0;
                    if (diag > best) { best = diag; bestCellLen = hLen[prevRow + j - 1] + 1; }
                    if (e[j] > best) { best = e[j]; bestCellLen = eLen[j]; }
                    if (fVal > best) { best = fVal; bestCellLen = fLenVal; }

                    // Ornament consolidation: k consecutive query notes (an
                    // articulated roll/cut/treble with no fingerprint counterpart)
                    // collapsing into the single candidate interval at j, scored
                    // like a normal match/octave step instead of k gap penalties.
                    var ornamentSum = query[i - 1];
                    for (var k = 2; k <= OrnamentConsolidationMax && i - k >= 0; k++)
                    {
                        ornamentSum += query[i - k];
                        var ornamentDelta = ornamentSum - candidate[j - 1];
                        var ornamentScore = ornamentDelta == 0 ? ExactMatchScore
                            : Math.Abs(ornamentDelta) == 12 || Math.Abs(ornamentDelta) == 24 ? OctaveErrorScore
                            : (int?)null;
                        if (ornamentScore is null) continue;

                        var kRow = ((i - k) % ringRows) * cols;
                        var ornamentVal = h[kRow + j - 1] + ornamentScore.Value;
                        if (ornamentVal > best) { best = ornamentVal; bestCellLen = hLen[kRow + j - 1] + k; }
                    }

                    h[curRow + j] = best;
                    hLen[curRow + j] = best == 0 ? 0 : bestCellLen;

                    if (best > bestScore)
                    {
                        bestScore = best;
                        bestLen = bestCellLen;
                    }
                }
            }

            return new AlignmentResult(bestScore, bestLen);
        }
        finally
        {
            pool.Return(h);
            pool.Return(hLen);
            pool.Return(e);
            pool.Return(eLen);
        }
    }

    /// <summary>
    /// Compact <see cref="sbyte"/> candidate overload of <see cref="LocalAlign(int[], int[])"/>
    /// with optional in-place virtual tiling (equivalent to <see cref="TileToAtLeast"/> without
    /// allocating a tiled array per candidate).
    /// </summary>
    public static AlignmentResult LocalAlign(
        ReadOnlySpan<int> query,
        ReadOnlySpan<sbyte> candidate,
        bool tileToQueryLength = false)
    {
        if (query.IsEmpty || candidate.IsEmpty) return new AlignmentResult(0, 0);

        var effectiveCandidateLength = candidate.Length;
        if (tileToQueryLength && effectiveCandidateLength < query.Length)
        {
            var laps = (query.Length + effectiveCandidateLength - 1) / effectiveCandidateLength;
            effectiveCandidateLength *= laps;
        }

        const int ringRows = OrnamentConsolidationMax + 1;
        var rows = query.Length + 1;
        var cols = effectiveCandidateLength + 1;
        var ringSize = ringRows * cols;

        var pool = ArrayPool<int>.Shared;
        var h = pool.Rent(ringSize);
        var hLen = pool.Rent(ringSize);
        var e = pool.Rent(cols);
        var eLen = pool.Rent(cols);

        try
        {
            Array.Clear(h, 0, ringSize);
            Array.Clear(hLen, 0, ringSize);

            const int negInf = int.MinValue / 4;
            Array.Fill(e, negInf, 0, cols);
            Array.Clear(eLen, 0, cols);

            var bestScore = 0;
            var bestLen = 0;
            var rawCandidateLength = candidate.Length;

            for (var i = 1; i < rows; i++)
            {
                var curRow = (i % ringRows) * cols;
                var prevRow = ((i - 1) % ringRows) * cols;
                h[curRow] = 0;
                hLen[curRow] = 0;

                var fVal = negInf;
                var fLenVal = 0;
                var qVal = query[i - 1];
                var candIdx = 0;

                for (var j = 1; j < cols; j++)
                {
                    var candVal = (int)candidate[candIdx];
                    if (++candIdx == rawCandidateLength) candIdx = 0;

                    var eOpen = h[prevRow + j] + GapOpenScore;
                    var eExtend = e[j] + GapExtendScore;
                    if (eOpen >= eExtend)
                    {
                        e[j] = eOpen;
                        eLen[j] = hLen[prevRow + j] + 1;
                    }
                    else
                    {
                        e[j] = eExtend;
                        eLen[j] = eLen[j] + 1;
                    }

                    var fOpen = h[curRow + j - 1] + GapOpenScore;
                    var fExtend = fVal + GapExtendScore;
                    if (fOpen >= fExtend)
                    {
                        fVal = fOpen;
                        fLenVal = hLen[curRow + j - 1] + 1;
                    }
                    else
                    {
                        fVal = fExtend;
                        fLenVal++;
                    }

                    var delta = Math.Abs(qVal - candVal);
                    var subScore = delta == 0 ? ExactMatchScore
                        : delta == 12 || delta == 24 ? OctaveErrorScore
                        : delta == 1 ? NearMissScore
                        : MismatchScore;
                    var diag = h[prevRow + j - 1] + subScore;

                    var best = 0;
                    var bestCellLen = 0;
                    if (diag > best) { best = diag; bestCellLen = hLen[prevRow + j - 1] + 1; }
                    if (e[j] > best) { best = e[j]; bestCellLen = eLen[j]; }
                    if (fVal > best) { best = fVal; bestCellLen = fLenVal; }

                    var ornamentSum = qVal;
                    for (var k = 2; k <= OrnamentConsolidationMax && i - k >= 0; k++)
                    {
                        ornamentSum += query[i - k];
                        var ornamentDelta = ornamentSum - candVal;
                        var ornamentScore = ornamentDelta == 0 ? ExactMatchScore
                            : Math.Abs(ornamentDelta) == 12 || Math.Abs(ornamentDelta) == 24 ? OctaveErrorScore
                            : (int?)null;
                        if (ornamentScore is null) continue;

                        var kRow = ((i - k) % ringRows) * cols;
                        var ornamentVal = h[kRow + j - 1] + ornamentScore.Value;
                        if (ornamentVal > best) { best = ornamentVal; bestCellLen = hLen[kRow + j - 1] + k; }
                    }

                    h[curRow + j] = best;
                    hLen[curRow + j] = best == 0 ? 0 : bestCellLen;

                    if (best > bestScore)
                    {
                        bestScore = best;
                        bestLen = bestCellLen;
                    }
                }
            }

            return new AlignmentResult(bestScore, bestLen);
        }
        finally
        {
            pool.Return(h);
            pool.Return(hLen);
            pool.Return(e);
            pool.Return(eLen);
        }
    }

    /// <summary>
    /// Confidence (0-100) for an alignment of a query of the given length.
    /// Normalized against a hypothetical perfect self-match of the query, and
    /// discounted if the winning alignment covered too little of the query to
    /// be meaningful (avoids a short lucky peak inside a long noisy candidate
    /// scoring artificially high).
    /// </summary>
    public static double Confidence(AlignmentResult result, int queryLength)
    {
        if (queryLength < MinQueryLength) return 0;

        // Raised from 0.6: a noisier session query needs more of itself to
        // actually land in the winning alignment before a peak is trusted,
        // without going so high it fights local alignment's own tolerance
        // for a genuinely partial excerpt.
        const double minCoverage = 0.65;
        var coverage = (double)result.MatchedLength / queryLength;
        if (coverage < minCoverage) return 0;

        var perfectScore = queryLength * ExactMatchScore;
        var raw = perfectScore == 0 ? 0 : (double)result.Score / perfectScore;
        return Math.Clamp(raw, 0, 1) * 100;
    }
}
