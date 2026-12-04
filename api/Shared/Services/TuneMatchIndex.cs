using System;
using System.Buffers;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Azure.Cosmos;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SessionApp.Api.Data;
using SessionApp.Api.Models;

namespace SessionApp.Api.Services;

public record TuneMatchCandidateDto(
    Guid TuneId, string Title, string TuneType, string Key,
    int Difficulty, double Confidence, Guid? MatchedTuneSettingId);

/// <summary>
/// Compact in-memory index of every tune's (and distinct tune setting's) melodic fingerprint,
/// used to identify a live-played snippet against the full tune library without a per-request
/// database round trip.
///
/// Memory layout is engineered for 23k+ tunes / 55k+ settings inside an Azure Functions worker:
/// - Deduplicates tune metadata once per tune and skips settings whose fingerprint + pitch-class
///   profile are identical to the master or an earlier setting (~33% fewer entries).
/// - Packs all intervals into one flat <see cref="sbyte"/> arena and all sparse pitch-class
///   profiles into flat <see cref="byte"/>/<see cref="ushort"/> arenas (eliminating ~150k per-entry
///   heap arrays).
/// - Uses two-pass Compressed Sparse Row (CSR) flat <see cref="int"/> arrays with per-entry
///   shingle deduplication instead of <c>Dictionary&lt;long, List&lt;int&gt;&gt;</c>, cutting
///   steady-state memory from ~551 MB down to ~52 MB (~10x) with zero LOH list-growth churn.
/// - Cold starts load a ~6 MB Brotli-compressed binary snapshot from <see cref="IMatchIndexSnapshotStore"/>
///   in ~1-2s instead of scanning 79k+ Cosmos documents (63+ MB JSON); cache misses and explicit
///   refreshes stream <c>Tunes</c> then <c>TuneSettings</c> sequentially to keep peak RAM bounded.
/// </summary>
public class TuneMatchIndex(
    IServiceScopeFactory scopeFactory,
    IMatchIndexSnapshotStore? snapshotStore = null)
{
    private readonly record struct ShingleSlice(int Offset, int Count);

    private sealed class CsrShingleIndex(Dictionary<long, ShingleSlice> slices, int[] postings)
    {
        public static readonly CsrShingleIndex Empty = new([], []);
        public Dictionary<long, ShingleSlice> Slices { get; } = slices;
        public int[] Postings { get; } = postings;
    }

    /// <summary>
    /// Payload arrays and their CSR shingle indexes are always published and read together as
    /// one immutable unit so concurrent readers never observe mismatched structures.
    /// </summary>
    private sealed record Snapshot(
        MatchIndexPayload Payload,
        CsrShingleIndex ShingleIndex,
        CsrShingleIndex FallbackShingleIndex,
        DateTime BuiltAt)
    {
        public static readonly Snapshot Empty = new(
            new MatchIndexPayload([], [], [], [], []),
            CsrShingleIndex.Empty,
            CsrShingleIndex.Empty,
            DateTime.MinValue);
    }

    private static readonly TimeSpan RefreshInterval = TimeSpan.FromHours(6);
    private static readonly TimeSpan RebuildTimeout = TimeSpan.FromSeconds(180);
    private static readonly TimeSpan ColdFailureCooldown = TimeSpan.FromSeconds(15);

    private const int ShingleLength = 5;
    private const int ShingleLengthFallback = 3;
    private const int MaxShortlist = 150;
    private const int MaxFallbackShortlist = 300;
    private const int FullSweepThreshold = 200;

    private readonly IMatchIndexSnapshotStore _snapshotStore = snapshotStore ?? new CosmosMatchIndexSnapshotStore(scopeFactory);
    private readonly object _rebuildGate = new();
    private Task? _inflightRebuild;
    private DateTime _lastColdRebuildFailureUtc = DateTime.MinValue;
    private readonly LibraryChangeStampChecker _stampChecker = new(scopeFactory, nameof(TuneMatchIndex));

    // volatile so a rebuild published on one thread is visible to readers on
    // another without them needing to take a lock.
    private volatile Snapshot _snapshot = Snapshot.Empty;

    /// <summary>Warms the index if cold or stale. Used by host startup background warmup.</summary>
    public Task WarmupAsync(CancellationToken ct = default) => EnsureFreshAsync(ct);

    /// <summary>Rebuilds the index from the database now, bypassing any cached snapshot.</summary>
    public Task ForceRefreshAsync(CancellationToken ct = default) => RebuildAsync(ct, force: true);

    /// <summary>Number of indexed tune/setting entries currently loaded in memory.</summary>
    public int EntryCount => _snapshot.Payload.Entries.Length;

    /// <param name="queryPitchClasses">
    /// The query's pitch-class profile, or null to score on melodic alignment alone. Absolute
    /// pitch is gone by the time a melody has been reduced to intervals, so this has to be
    /// passed alongside rather than derived here.
    /// </param>
    public async Task<IReadOnlyList<TuneMatchCandidateDto>> MatchAsync(
        int[] queryIntervals, int topN = 5, double[]? queryPitchClasses = null, CancellationToken ct = default)
    {
        await EnsureFreshAsync(ct);
        // Captured once so this whole request scores against one consistent
        // snapshot even if a rebuild swaps _snapshot concurrently.
        var snapshot = _snapshot;
        var payload = snapshot.Payload;

        if (queryIntervals.Length == 0 || payload.Entries.Length == 0)
        {
            return [];
        }

        var shortlist = BuildShortlist(snapshot, queryIntervals, queryPitchClasses);

        // Multiple settings (and the master) can match the same tune; keep only each tune's best
        // score (strict '>' preserves the master entry when scores tie because masters precede settings).
        var bestByTune = new Dictionary<Guid, (double Confidence, MatchTuneMeta Tune, MatchEntryMeta Entry)>();
        var querySpan = queryIntervals.AsSpan();

        for (var i = 0; i < shortlist.Count; i++)
        {
            var entry = payload.Entries[shortlist[i]];
            var candIntervals = payload.Intervals.AsSpan(entry.IntervalOffset, entry.IntervalLen);
            var alignmentResult = MelodyFingerprint.LocalAlign(querySpan, candIntervals, tileToQueryLength: true);
            var alignment = MelodyFingerprint.Confidence(alignmentResult, queryIntervals.Length);

            // Zero alignment means the query never lined up with this tune at all; pitch-class
            // colour alone must not be able to resurrect it into the results.
            if (alignment <= 0) continue;

            var confidence = entry.PcpLen > 0
                ? MelodyFingerprint.FusedConfidence(
                    alignment,
                    queryPitchClasses,
                    payload.PcpCells.AsSpan(entry.PcpOffset, entry.PcpLen),
                    payload.PcpValues.AsSpan(entry.PcpOffset, entry.PcpLen))
                : alignment;

            var tune = payload.Tunes[entry.TuneIdx];
            if (!bestByTune.TryGetValue(tune.TuneId, out var existing) || confidence > existing.Confidence)
            {
                bestByTune[tune.TuneId] = (confidence, tune, entry);
            }
        }

        if (bestByTune.Count == 0)
        {
            return [];
        }

        return bestByTune.Values
            .OrderByDescending(x => x.Confidence)
            .Take(topN)
            .Select(x => new TuneMatchCandidateDto(
                x.Tune.TuneId,
                x.Tune.Title,
                x.Tune.TuneType,
                x.Entry.Key,
                x.Tune.Difficulty,
                Math.Round(x.Confidence, 1),
                x.Entry.TuneSettingId))
            .ToList();
    }

    private static List<int> BuildShortlist(
        Snapshot snapshot,
        int[] queryIntervals,
        double[]? queryPitchClasses)
    {
        var payload = snapshot.Payload;
        var entryCount = payload.Entries.Length;

        if (entryCount <= FullSweepThreshold)
        {
            var all = new List<int>(entryCount);
            for (var i = 0; i < entryCount; i++) all.Add(i);
            return all;
        }

        if (queryIntervals.Length >= ShingleLength)
        {
            var top = VoteByShingles(snapshot.ShingleIndex, entryCount, queryIntervals, ShingleLength, MaxShortlist);
            if (top.Count > 0) return top;
        }

        if (queryIntervals.Length >= ShingleLengthFallback)
        {
            var top = VoteByShingles(snapshot.FallbackShingleIndex, entryCount, queryIntervals, ShingleLengthFallback, MaxShortlist);
            if (top.Count > 0) return top;
        }

        if (queryPitchClasses is not null)
        {
            var pq = new PriorityQueue<int, double>(MaxFallbackShortlist + 1);
            for (var i = 0; i < entryCount; i++)
            {
                var entry = payload.Entries[i];
                if (entry.PcpLen == 0) continue;

                var sim = MelodyFingerprint.PitchClassSimilarity(
                    queryPitchClasses,
                    payload.PcpCells.AsSpan(entry.PcpOffset, entry.PcpLen),
                    payload.PcpValues.AsSpan(entry.PcpOffset, entry.PcpLen));

                if (pq.Count < MaxFallbackShortlist)
                {
                    pq.Enqueue(i, sim);
                }
                else if (pq.TryPeek(out _, out var minSim) && sim > minSim)
                {
                    pq.DequeueEnqueue(i, sim);
                }
            }

            if (pq.Count > 0)
            {
                var result = new List<int>(pq.Count);
                while (pq.Count > 0) result.Add(pq.Dequeue());
                result.Reverse();
                return result;
            }
        }

        var fallbackCount = Math.Min(entryCount, MaxFallbackShortlist);
        var fallback = new List<int>(fallbackCount);
        for (var i = 0; i < fallbackCount; i++) fallback.Add(i);
        return fallback;
    }

    private static List<int> VoteByShingles(
        CsrShingleIndex index,
        int entryCount,
        int[] queryIntervals,
        int shingleLength,
        int limit)
    {
        if (index.Slices.Count == 0 || entryCount == 0) return [];

        var pool = ArrayPool<int>.Shared;
        var votes = pool.Rent(entryCount);
        try
        {
            Array.Clear(votes, 0, entryCount);
            var anyVotes = false;
            var postings = index.Postings;

            foreach (var hash in MelodyFingerprint.Shingles(queryIntervals, shingleLength))
            {
                if (!index.Slices.TryGetValue(hash, out var slice)) continue;
                var end = slice.Offset + slice.Count;
                for (var p = slice.Offset; p < end; p++)
                {
                    votes[postings[p]]++;
                }
                anyVotes = true;
            }

            if (!anyVotes) return [];

            var pq = new PriorityQueue<int, int>(limit + 1);
            for (var idx = 0; idx < entryCount; idx++)
            {
                var count = votes[idx];
                if (count == 0) continue;

                if (pq.Count < limit)
                {
                    pq.Enqueue(idx, count);
                }
                else if (pq.TryPeek(out _, out var minVotes) && count > minVotes)
                {
                    pq.DequeueEnqueue(idx, count);
                }
            }

            var result = new List<int>(pq.Count);
            while (pq.Count > 0) result.Add(pq.Dequeue());
            result.Reverse();
            return result;
        }
        finally
        {
            pool.Return(votes);
        }
    }

    private async Task EnsureFreshAsync(CancellationToken ct)
    {
        var snapshot = _snapshot;
        if (snapshot.BuiltAt == DateTime.MinValue)
        {
            await RebuildAsync(ct, force: false);
            return;
        }

        var isStale = DateTime.UtcNow - snapshot.BuiltAt >= RefreshInterval
            || await _stampChecker.HasChangedSinceAsync(snapshot.BuiltAt, ct);

        if (!isStale)
        {
            return;
        }

        // Stale-while-revalidate on large libraries: serve the existing warm snapshot immediately
        // while refreshing asynchronously so live user requests never block on a full Cosmos scan.
        // On small libraries (local dev / tests, <= 200 entries), rebuild synchronously (<5 ms) so
        // freshly-stamped changes are immediately visible on the very next call.
        if (snapshot.Payload.Entries.Length > FullSweepThreshold)
        {
            StartBackgroundRebuild(force: true);
        }
        else
        {
            await RebuildAsync(ct, force: true);
        }
    }

    private void StartBackgroundRebuild(bool force)
    {
        lock (_rebuildGate)
        {
            if (_inflightRebuild is { IsCompleted: false })
            {
                return;
            }

            _inflightRebuild = Task.Run(() => ExecuteRebuildAndClearAsync(force, isBackgroundRefresh: true));
        }
    }

    /// <summary>
    /// Shares one in-flight rebuild task across concurrent callers and decouples the DB queries
    /// from any single caller's <see cref="CancellationToken"/> so a client timeout cannot abort
    /// a cold rebuild mid-flight and strand subsequent requests with an empty snapshot.
    /// </summary>
    private async Task RebuildAsync(CancellationToken ct, bool force)
    {
        Task rebuildTask;
        lock (_rebuildGate)
        {
            if (_inflightRebuild is { IsCompleted: false } existing)
            {
                rebuildTask = existing;
            }
            else
            {
                var current = _snapshot;
                if (!force && current.BuiltAt != DateTime.MinValue && DateTime.UtcNow - current.BuiltAt < RefreshInterval)
                {
                    return;
                }

                if (!force
                    && current.BuiltAt == DateTime.MinValue
                    && _lastColdRebuildFailureUtc != DateTime.MinValue
                    && DateTime.UtcNow - _lastColdRebuildFailureUtc < ColdFailureCooldown)
                {
                    throw new InvalidOperationException(
                        "Tune match index rebuild recently failed; backing off briefly before retrying.");
                }

                rebuildTask = Task.Run(() => ExecuteRebuildAndClearAsync(force, isBackgroundRefresh: false));
                _inflightRebuild = rebuildTask;
            }
        }

        await rebuildTask.WaitAsync(ct);
    }

    private async Task ExecuteRebuildAndClearAsync(bool force, bool isBackgroundRefresh)
    {
        var needsFollowUpRefresh = false;
        try
        {
            needsFollowUpRefresh = await ExecuteRebuildAsync(force);
            lock (_rebuildGate)
            {
                _lastColdRebuildFailureUtc = DateTime.MinValue;
            }
        }
        catch (Exception ex)
        {
            if (isBackgroundRefresh)
            {
                Console.Error.WriteLine($"[TuneMatchIndex] Background refresh failed (continuing with existing snapshot):\n{ex}");
                return;
            }

            if (_snapshot.BuiltAt == DateTime.MinValue)
            {
                lock (_rebuildGate)
                {
                    _lastColdRebuildFailureUtc = DateTime.UtcNow;
                }
            }
            throw;
        }
        finally
        {
            lock (_rebuildGate)
            {
                _inflightRebuild = null;
            }
        }

        if (needsFollowUpRefresh)
        {
            StartBackgroundRebuild(force: true);
        }
    }

    private async Task<bool> ExecuteRebuildAsync(bool force)
    {
        using var timeoutCts = new CancellationTokenSource(RebuildTimeout);
        var rebuildCt = timeoutCts.Token;

        // Fast path on cold start: load the ~6 MB Brotli-compressed snapshot persisted in Cosmos
        // (~1-2s) instead of scanning 79k+ documents (63+ MB JSON). If the persisted snapshot is
        // older than LibraryStats.TunesChangedAt, publish it immediately and kick off a background
        // refresh once this cold load clears.
        if (!force && _snapshot.BuiltAt == DateTime.MinValue)
        {
            var persisted = await _snapshotStore.TryLoadAsync(rebuildCt);
            if (persisted is not null)
            {
                var loadedSnapshot = BuildSnapshot(persisted.Payload, persisted.BuiltAtUtc, rebuildCt);
                _snapshot = loadedSnapshot;

                return DateTime.UtcNow - persisted.BuiltAtUtc >= RefreshInterval
                    || await _stampChecker.HasChangedSinceAsync(persisted.BuiltAtUtc, rebuildCt);
            }
        }

        var payload = await BuildPayloadFromDatabaseAsync(rebuildCt);
        var builtAt = DateTime.UtcNow;
        var freshSnapshot = BuildSnapshot(payload, builtAt, rebuildCt);

        // Single atomic swap: readers immediately see the new snapshot even while SaveAsync persists it.
        _snapshot = freshSnapshot;

        if (payload.Entries.Length > 0)
        {
            await _snapshotStore.SaveAsync(payload, builtAt, rebuildCt);
        }

        return false;
    }

    private async Task<MatchIndexPayload> BuildPayloadFromDatabaseAsync(CancellationToken ct)
    {
        var builder = new PayloadBuilder();

        using var scope = scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        if (db.Database.IsCosmos())
        {
            await StreamFromCosmosAsync(db, builder, ct);
        }
        else
        {
            await StreamFromRelationalAsync(db, builder, ct);
        }

        return builder.Build();
    }

    /// <summary>
    /// Streams <c>Tunes</c> first, then <c>TuneSettings</c> sequentially using the Cosmos SDK
    /// stream iterator + <see cref="JsonDocument"/> page-by-page. Avoids EF Core's projection
    /// shaper, Newtonsoft.Json <c>JObject</c> allocations, and buffering 79k raw objects in RAM,
    /// while capping cross-partition concurrency to avoid Cosmos 429 RU bursts.
    /// </summary>
    private static async Task StreamFromCosmosAsync(
        AppDbContext db,
        PayloadBuilder builder,
        CancellationToken ct)
    {
        var client = db.Database.GetCosmosClient();
        var databaseId = db.Database.GetCosmosDatabaseId();
        var queryOptions = new QueryRequestOptions
        {
            MaxItemCount = 1000,
            MaxConcurrency = 4,
            MaxBufferedItemCount = 2000,
        };

        var tunesContainer = client.GetContainer(databaseId, nameof(Tune));
        const string tunesSql =
            "SELECT c.id, c.TuneId, c.Title, c.TuneType, c.Key, c.Difficulty, c.FingerprintIntervals, c.PitchClassProfile FROM c";

        using (var iterator = tunesContainer.GetItemQueryStreamIterator(tunesSql, requestOptions: queryOptions))
        {
            while (iterator.HasMoreResults)
            {
                ct.ThrowIfCancellationRequested();
                using var response = await iterator.ReadNextAsync(ct);
                if (response.StatusCode == HttpStatusCode.NotFound) break;
                response.EnsureSuccessStatusCode();
                if (response.Content is null) continue;

                using var doc = await JsonDocument.ParseAsync(response.Content, cancellationToken: ct);
                if (!doc.RootElement.TryGetProperty("Documents", out var documents)
                    || documents.ValueKind != JsonValueKind.Array)
                {
                    continue;
                }

                foreach (var item in documents.EnumerateArray())
                {
                    var tuneId = TryGetGuid(item, "TuneId") ?? TryGetGuid(item, "id");
                    if (tuneId is null) continue;

                    var title = TryGetString(item, "Title") ?? string.Empty;
                    var tuneType = TryGetTuneTypeString(item);
                    var key = TryGetString(item, "Key") ?? string.Empty;
                    var difficulty = TryGetInt(item, "Difficulty") ?? 0;
                    var fp = TryGetString(item, "FingerprintIntervals");
                    var pcp = TryGetString(item, "PitchClassProfile");

                    builder.AddTune(tuneId.Value, title, tuneType, key, difficulty, fp, pcp);
                }
            }
        }

        var settingsContainer = client.GetContainer(databaseId, nameof(TuneSetting));
        const string settingsSql =
            "SELECT c.id, c.TuneSettingId, c.TuneId, c.Key, c.FingerprintIntervals, c.PitchClassProfile FROM c " +
            "WHERE IS_DEFINED(c.FingerprintIntervals) AND c.FingerprintIntervals != null AND c.FingerprintIntervals != \"\"";

        using (var iterator = settingsContainer.GetItemQueryStreamIterator(settingsSql, requestOptions: queryOptions))
        {
            while (iterator.HasMoreResults)
            {
                ct.ThrowIfCancellationRequested();
                using var response = await iterator.ReadNextAsync(ct);
                if (response.StatusCode == HttpStatusCode.NotFound) break;
                response.EnsureSuccessStatusCode();
                if (response.Content is null) continue;

                using var doc = await JsonDocument.ParseAsync(response.Content, cancellationToken: ct);
                if (!doc.RootElement.TryGetProperty("Documents", out var documents)
                    || documents.ValueKind != JsonValueKind.Array)
                {
                    continue;
                }

                foreach (var item in documents.EnumerateArray())
                {
                    var tuneId = TryGetGuid(item, "TuneId");
                    var settingId = TryGetGuid(item, "TuneSettingId") ?? TryGetGuid(item, "id");
                    if (tuneId is null || settingId is null) continue;

                    var key = TryGetString(item, "Key") ?? string.Empty;
                    var fp = TryGetString(item, "FingerprintIntervals");
                    var pcp = TryGetString(item, "PitchClassProfile");

                    builder.AddSetting(tuneId.Value, settingId.Value, key, fp, pcp);
                }
            }
        }
    }

    private static async Task StreamFromRelationalAsync(
        AppDbContext db,
        PayloadBuilder builder,
        CancellationToken ct)
    {
        var tunesQuery = db.Tunes
            .AsNoTracking()
            .Select(t => new
            {
                t.TuneId,
                t.Title,
                t.TuneType,
                t.Key,
                Difficulty = (int?)t.Difficulty,
                t.FingerprintIntervals,
                t.PitchClassProfile,
            })
            .AsAsyncEnumerable();

        await foreach (var t in tunesQuery.WithCancellation(ct))
        {
            builder.AddTune(
                t.TuneId,
                t.Title ?? string.Empty,
                t.TuneType.ToString(),
                t.Key ?? string.Empty,
                t.Difficulty ?? 0,
                t.FingerprintIntervals,
                t.PitchClassProfile);
        }

        var settingsQuery = db.TuneSettings
            .AsNoTracking()
            .Where(s => s.FingerprintIntervals != null && s.FingerprintIntervals != "")
            .Select(s => new
            {
                s.TuneId,
                s.TuneSettingId,
                s.Key,
                s.FingerprintIntervals,
                s.PitchClassProfile,
            })
            .AsAsyncEnumerable();

        await foreach (var s in settingsQuery.WithCancellation(ct))
        {
            builder.AddSetting(
                s.TuneId,
                s.TuneSettingId,
                s.Key ?? string.Empty,
                s.FingerprintIntervals,
                s.PitchClassProfile);
        }
    }

    private static Guid? TryGetGuid(JsonElement item, string propertyName)
    {
        if (!item.TryGetProperty(propertyName, out var el) || el.ValueKind != JsonValueKind.String)
        {
            return null;
        }
        return el.TryGetGuid(out var guid) ? guid : null;
    }

    private static string? TryGetString(JsonElement item, string propertyName)
    {
        if (!item.TryGetProperty(propertyName, out var el) || el.ValueKind != JsonValueKind.String)
        {
            return null;
        }
        return el.GetString();
    }

    private static int? TryGetInt(JsonElement item, string propertyName)
    {
        if (!item.TryGetProperty(propertyName, out var el) || el.ValueKind != JsonValueKind.Number)
        {
            return null;
        }
        return el.TryGetInt32(out var val) ? val : null;
    }

    private static string TryGetTuneTypeString(JsonElement item)
    {
        if (!item.TryGetProperty("TuneType", out var el)) return string.Empty;
        if (el.ValueKind == JsonValueKind.String) return el.GetString() ?? string.Empty;
        if (el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var numeric))
        {
            return ((TuneType)numeric).ToString();
        }
        return string.Empty;
    }

    private static Snapshot BuildSnapshot(MatchIndexPayload payload, DateTime builtAt, CancellationToken ct)
    {
        var shingleIndex = BuildCsrShingleIndex(payload, ShingleLength, ct);
        var fallbackShingleIndex = BuildCsrShingleIndex(payload, ShingleLengthFallback, ct);
        return new Snapshot(payload, shingleIndex, fallbackShingleIndex, builtAt);
    }

    /// <summary>
    /// Two-pass CSR shingle index builder: counts distinct shingles per entry, allocates one exact
    /// flat <see cref="int"/> posting array via prefix sums, and fills it in pass two. Eliminates
    /// per-shingle <c>List&lt;int&gt;</c> objects, capacity overallocation, LOH doubling churn,
    /// and duplicate repeat postings within the same entry.
    /// </summary>
    private static CsrShingleIndex BuildCsrShingleIndex(
        MatchIndexPayload payload,
        int shingleLength,
        CancellationToken ct)
    {
        var entries = payload.Entries;
        if (entries.Length == 0) return CsrShingleIndex.Empty;

        var intervals = payload.Intervals;
        var counts = new Dictionary<long, int>(shingleLength == ShingleLength ? 200_000 : 16_000);
        var seenInEntry = new HashSet<long>(256);

        for (var e = 0; e < entries.Length; e++)
        {
            if ((e & 0x3FF) == 0) ct.ThrowIfCancellationRequested();

            var entry = entries[e];
            if (entry.IntervalLen < shingleLength) continue;

            seenInEntry.Clear();
            var span = intervals.AsSpan(entry.IntervalOffset, entry.IntervalLen);
            var lastStart = span.Length - shingleLength;
            for (var i = 0; i <= lastStart; i++)
            {
                var hash = MelodyFingerprint.HashShingle(span.Slice(i, shingleLength));
                if (seenInEntry.Add(hash))
                {
                    ref var count = ref CollectionsMarshal.GetValueRefOrAddDefault(counts, hash, out _);
                    count++;
                }
            }
        }

        if (counts.Count == 0) return CsrShingleIndex.Empty;

        var slices = new Dictionary<long, ShingleSlice>(counts.Count);
        var cursors = new Dictionary<long, int>(counts.Count);
        var totalPostings = 0;
        foreach (var (hash, count) in counts)
        {
            slices[hash] = new ShingleSlice(totalPostings, count);
            cursors[hash] = totalPostings;
            totalPostings += count;
        }
        counts = null!;

        var postings = new int[totalPostings];
        for (var e = 0; e < entries.Length; e++)
        {
            if ((e & 0x3FF) == 0) ct.ThrowIfCancellationRequested();

            var entry = entries[e];
            if (entry.IntervalLen < shingleLength) continue;

            seenInEntry.Clear();
            var span = intervals.AsSpan(entry.IntervalOffset, entry.IntervalLen);
            var lastStart = span.Length - shingleLength;
            for (var i = 0; i <= lastStart; i++)
            {
                var hash = MelodyFingerprint.HashShingle(span.Slice(i, shingleLength));
                if (seenInEntry.Add(hash))
                {
                    ref var pos = ref CollectionsMarshal.GetValueRefOrNullRef(cursors, hash);
                    postings[pos++] = e;
                }
            }
        }

        return new CsrShingleIndex(slices, postings);
    }

    /// <summary>
    /// Streaming builder that parses raw tune and setting fingerprints straight into flat arenas
    /// and discards duplicate settings for the same tune on the fly.
    /// </summary>
    private sealed class PayloadBuilder
    {
        private readonly Dictionary<string, string> _internPool = new(64, StringComparer.Ordinal);
        private readonly List<MatchTuneMeta> _tunes = [];
        private readonly Dictionary<Guid, int> _tuneIdxById = [];
        private readonly Dictionary<int, List<int>> _entriesByTuneIdx = [];
        private readonly List<MatchEntryMeta> _entries = [];
        private readonly List<sbyte> _intervals = [];
        private readonly List<byte> _pcpCells = [];
        private readonly List<ushort> _pcpValues = [];

        private readonly List<sbyte> _tempIntervals = new(512);
        private readonly List<byte> _tempPcpCells = new(64);
        private readonly List<ushort> _tempPcpValues = new(64);

        public void AddTune(
            Guid tuneId,
            string title,
            string tuneType,
            string key,
            int difficulty,
            string? fingerprintIntervals,
            string? pitchClassProfile)
        {
            var meta = new MatchTuneMeta(
                tuneId,
                title,
                Intern(tuneType),
                (byte)Math.Clamp(difficulty, 0, byte.MaxValue));

            // Last-wins rather than Add: a duplicate TuneId across Cosmos partitions is a data
            // anomaly, not a reason to leave the whole endpoint without an index.
            int tuneIdx;
            if (_tuneIdxById.TryGetValue(tuneId, out var existingIdx))
            {
                _tunes[existingIdx] = meta;
                tuneIdx = existingIdx;
            }
            else
            {
                tuneIdx = _tunes.Count;
                _tunes.Add(meta);
                _tuneIdxById[tuneId] = tuneIdx;
            }

            AppendEntryIfDistinct(tuneIdx, null, key, fingerprintIntervals, pitchClassProfile);
        }

        public void AddSetting(
            Guid tuneId,
            Guid tuneSettingId,
            string key,
            string? fingerprintIntervals,
            string? pitchClassProfile)
        {
            if (!_tuneIdxById.TryGetValue(tuneId, out var tuneIdx)) return;
            AppendEntryIfDistinct(tuneIdx, tuneSettingId, key, fingerprintIntervals, pitchClassProfile);
        }

        public MatchIndexPayload Build() => new(
            _tunes.ToArray(),
            _entries.ToArray(),
            _intervals.ToArray(),
            _pcpCells.ToArray(),
            _pcpValues.ToArray());

        private void AppendEntryIfDistinct(
            int tuneIdx,
            Guid? settingId,
            string key,
            string? fingerprintIntervals,
            string? pitchClassProfile)
        {
            if (string.IsNullOrWhiteSpace(fingerprintIntervals)) return;
            var intervalCount = MelodyFingerprint.ParseIntervalsInto(fingerprintIntervals.AsSpan(), _tempIntervals);
            if (intervalCount == 0) return;

            var clampedIntervalCount = Math.Min(intervalCount, ushort.MaxValue);
            MelodyFingerprint.ParseSparsePitchClassProfileInto(
                pitchClassProfile.AsSpan(), _tempPcpCells, _tempPcpValues);

            var newIntervalsSpan = CollectionsMarshal.AsSpan(_tempIntervals)[..clampedIntervalCount];
            var newPcpCellsSpan = CollectionsMarshal.AsSpan(_tempPcpCells);
            var newPcpValuesSpan = CollectionsMarshal.AsSpan(_tempPcpValues);

            if (_entriesByTuneIdx.TryGetValue(tuneIdx, out var existingEntries))
            {
                var intervalsArena = CollectionsMarshal.AsSpan(_intervals);
                var pcpCellsArena = CollectionsMarshal.AsSpan(_pcpCells);
                var pcpValuesArena = CollectionsMarshal.AsSpan(_pcpValues);

                foreach (var existingEntryIdx in existingEntries)
                {
                    var existing = _entries[existingEntryIdx];
                    if (existing.IntervalLen == clampedIntervalCount
                        && existing.PcpLen == newPcpCellsSpan.Length
                        && intervalsArena.Slice(existing.IntervalOffset, existing.IntervalLen).SequenceEqual(newIntervalsSpan)
                        && pcpCellsArena.Slice(existing.PcpOffset, existing.PcpLen).SequenceEqual(newPcpCellsSpan)
                        && pcpValuesArena.Slice(existing.PcpOffset, existing.PcpLen).SequenceEqual(newPcpValuesSpan))
                    {
                        return;
                    }
                }
            }
            else
            {
                existingEntries = [];
                _entriesByTuneIdx[tuneIdx] = existingEntries;
            }

            var intervalOffset = _intervals.Count;
            _intervals.AddRange(newIntervalsSpan);

            var pcpOffset = _pcpCells.Count;
            if (newPcpCellsSpan.Length > 0)
            {
                _pcpCells.AddRange(newPcpCellsSpan);
                _pcpValues.AddRange(newPcpValuesSpan);
            }

            var entryIdx = _entries.Count;
            _entries.Add(new MatchEntryMeta(
                tuneIdx,
                settingId,
                Intern(key),
                intervalOffset,
                (ushort)clampedIntervalCount,
                pcpOffset,
                (byte)newPcpCellsSpan.Length));
            existingEntries.Add(entryIdx);
        }

        private string Intern(string value)
        {
            if (_internPool.TryGetValue(value, out var existing)) return existing;
            _internPool[value] = value;
            return value;
        }
    }
}
