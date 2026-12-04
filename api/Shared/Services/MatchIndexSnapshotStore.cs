using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Azure.Cosmos;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SessionApp.Api.Data;
using SessionApp.Api.Models;

namespace SessionApp.Api.Services;

/// <summary>Deduplicated per-tune metadata shared across a tune's master and setting entries.</summary>
public readonly record struct MatchTuneMeta(
    Guid TuneId,
    string Title,
    string TuneType,
    byte Difficulty);

/// <summary>
/// Compact entry pointing into the flat <see cref="MatchIndexPayload"/> interval and sparse
/// pitch-class profile arenas (eliminating ~150k per-entry heap arrays).
/// </summary>
public readonly record struct MatchEntryMeta(
    int TuneIdx,
    Guid? TuneSettingId,
    string Key,
    int IntervalOffset,
    ushort IntervalLen,
    int PcpOffset,
    byte PcpLen);

/// <summary>
/// Raw compact fingerprint corpus before CSR shingle indexes are constructed.
/// </summary>
public sealed class MatchIndexPayload(
    MatchTuneMeta[] tunes,
    MatchEntryMeta[] entries,
    sbyte[] intervals,
    byte[] pcpCells,
    ushort[] pcpValues)
{
    public MatchTuneMeta[] Tunes { get; } = tunes;
    public MatchEntryMeta[] Entries { get; } = entries;
    public sbyte[] Intervals { get; } = intervals;
    public byte[] PcpCells { get; } = pcpCells;
    public ushort[] PcpValues { get; } = pcpValues;
}

public sealed record PersistedMatchSnapshot(MatchIndexPayload Payload, DateTime BuiltAtUtc);

/// <summary>
/// Optional persistence layer for pre-built <see cref="TuneMatchIndex"/> snapshots so cold-starting
/// Functions instances load a single ~6 MB compressed binary payload (~1-2s) instead of scanning
/// 79k+ Cosmos documents (63+ MB JSON) on every cold start.
/// </summary>
public interface IMatchIndexSnapshotStore
{
    Task<PersistedMatchSnapshot?> TryLoadAsync(CancellationToken ct = default);
    Task SaveAsync(MatchIndexPayload payload, DateTime builtAtUtc, CancellationToken ct = default);
}

/// <summary>
/// Versioned Brotli-compressed binary codec for <see cref="MatchIndexPayload"/>.
/// CSR shingle indexes are intentionally omitted from the serialized form because they rebuild
/// deterministically from the flat interval arena in &lt;1s and would bloat the stored snapshot.
/// </summary>
public static class MatchIndexBinaryCodec
{
    public const int FormatVersion = 1;
    private static readonly byte[] Magic = "SMIX"u8.ToArray();

    public static byte[] Serialize(MatchIndexPayload payload)
    {
        using var output = new MemoryStream();
        using (var brotli = new BrotliStream(output, CompressionLevel.Optimal, leaveOpen: true))
        using (var writer = new BinaryWriter(brotli, Encoding.UTF8, leaveOpen: false))
        {
            writer.Write(Magic);
            writer.Write(FormatVersion);

            writer.Write(payload.Tunes.Length);
            Span<byte> guidBuf = stackalloc byte[16];
            foreach (var tune in payload.Tunes)
            {
                tune.TuneId.TryWriteBytes(guidBuf);
                writer.Write(guidBuf);
                writer.Write(tune.Title);
                writer.Write(tune.TuneType);
                writer.Write(tune.Difficulty);
            }

            writer.Write(payload.Entries.Length);
            foreach (var entry in payload.Entries)
            {
                writer.Write(entry.TuneIdx);
                if (entry.TuneSettingId is { } settingId)
                {
                    writer.Write(true);
                    settingId.TryWriteBytes(guidBuf);
                    writer.Write(guidBuf);
                }
                else
                {
                    writer.Write(false);
                }
                writer.Write(entry.Key);
                writer.Write(entry.IntervalLen);
                writer.Write(entry.PcpLen);
            }

            writer.Write(payload.Intervals.Length);
            writer.Write(MemoryMarshal.AsBytes(payload.Intervals.AsSpan()));

            writer.Write(payload.PcpCells.Length);
            writer.Write(payload.PcpCells);
            if (BitConverter.IsLittleEndian)
            {
                writer.Write(MemoryMarshal.AsBytes(payload.PcpValues.AsSpan()));
            }
            else
            {
                foreach (var v in payload.PcpValues)
                {
                    writer.Write(v);
                }
            }
        }

        return output.ToArray();
    }

    public static MatchIndexPayload? Deserialize(byte[] compressed)
    {
        if (compressed.Length < 8) return null;

        try
        {
            using var input = new MemoryStream(compressed, writable: false);
            using var brotli = new BrotliStream(input, CompressionMode.Decompress, leaveOpen: false);
            using var reader = new BinaryReader(brotli, Encoding.UTF8, leaveOpen: false);

            var magic = reader.ReadBytes(Magic.Length);
            if (magic.Length != Magic.Length || !magic.AsSpan().SequenceEqual(Magic))
            {
                return null;
            }

            var version = reader.ReadInt32();
            if (version != FormatVersion)
            {
                return null;
            }

            var internPool = new Dictionary<string, string>(64, StringComparer.Ordinal);
            string Intern(string value)
            {
                if (internPool.TryGetValue(value, out var existing)) return existing;
                internPool[value] = value;
                return value;
            }

            var tuneCount = reader.ReadInt32();
            if (tuneCount < 0) return null;
            var tunes = new MatchTuneMeta[tuneCount];
            Span<byte> guidBuf = stackalloc byte[16];
            for (var i = 0; i < tuneCount; i++)
            {
                if (reader.Read(guidBuf) != 16) return null;
                var tuneId = new Guid(guidBuf);
                var title = reader.ReadString();
                var tuneType = Intern(reader.ReadString());
                var difficulty = reader.ReadByte();
                tunes[i] = new MatchTuneMeta(tuneId, title, tuneType, difficulty);
            }

            var entryCount = reader.ReadInt32();
            if (entryCount < 0) return null;
            var entries = new MatchEntryMeta[entryCount];
            var intervalOffset = 0;
            var pcpOffset = 0;
            for (var i = 0; i < entryCount; i++)
            {
                var tuneIdx = reader.ReadInt32();
                if ((uint)tuneIdx >= (uint)tuneCount) return null;

                Guid? settingId = null;
                if (reader.ReadBoolean())
                {
                    if (reader.Read(guidBuf) != 16) return null;
                    settingId = new Guid(guidBuf);
                }

                var key = Intern(reader.ReadString());
                var intervalLen = reader.ReadUInt16();
                var pcpLen = reader.ReadByte();
                entries[i] = new MatchEntryMeta(tuneIdx, settingId, key, intervalOffset, intervalLen, pcpOffset, pcpLen);
                intervalOffset += intervalLen;
                pcpOffset += pcpLen;
            }

            var intervalCount = reader.ReadInt32();
            if (intervalCount != intervalOffset) return null;
            var intervals = new sbyte[intervalCount];
            ReadExact(reader, MemoryMarshal.AsBytes(intervals.AsSpan()));

            var pcpCount = reader.ReadInt32();
            if (pcpCount != pcpOffset) return null;
            var pcpCells = new byte[pcpCount];
            ReadExact(reader, pcpCells.AsSpan());

            var pcpValues = new ushort[pcpCount];
            if (BitConverter.IsLittleEndian)
            {
                ReadExact(reader, MemoryMarshal.AsBytes(pcpValues.AsSpan()));
            }
            else
            {
                for (var i = 0; i < pcpCount; i++)
                {
                    pcpValues[i] = reader.ReadUInt16();
                }
            }

            return new MatchIndexPayload(tunes, entries, intervals, pcpCells, pcpValues);
        }
        catch (Exception ex) when (ex is EndOfStreamException or InvalidDataException or IOException)
        {
            return null;
        }
    }

    private static void ReadExact(BinaryReader reader, Span<byte> destination)
    {
        var total = 0;
        while (total < destination.Length)
        {
            var read = reader.Read(destination[total..]);
            if (read == 0)
            {
                throw new EndOfStreamException("Unexpected end of compressed match-index snapshot.");
            }
            total += read;
        }
    }
}

/// <summary>
/// Persists the Brotli-compressed match-index snapshot as chunked documents inside the existing
/// <c>LibraryStats</c> Cosmos container under a dedicated partition key (<c>"match-index-snapshot"</c>).
///
/// Reusing <c>LibraryStats</c> avoids adding a 26th container (Cosmos shared-throughput databases
/// cap at 25 containers, which <see cref="AppDbContext"/> already fills) and requires no extra
/// Azure storage account, IAM role, or VNet configuration. EF Core's <c>LibraryStats</c> queries
/// filter on <c>$type == "LibraryStats"</c> and point-read <see cref="LibraryStats.SingletonId"/>,
/// so snapshot documents are invisible to it.
///
/// All operations are best-effort: on SQLite (local dev / unit tests) this store is a no-op, and
/// any Cosmos read/write error degrades cleanly to a live streaming rebuild.
/// </summary>
public sealed class CosmosMatchIndexSnapshotStore(IServiceScopeFactory scopeFactory) : IMatchIndexSnapshotStore
{
    public const string SnapshotPartitionKeyValue = "match-index-snapshot";
    public const string ManifestDocumentId = "match-index-manifest";

    // ~900 KB binary -> ~1.2 MB base64 JSON per document, well under Cosmos DB's 2 MB item cap.
    private const int ChunkPayloadMaxBytes = 900 * 1024;
    private const int MaxSupportedSnapshotBytes = 64 * 1024 * 1024;
    private const int MaxParallelChunkReads = 4;

    private static readonly PartitionKey SnapshotPartitionKey = new(SnapshotPartitionKeyValue);

    private sealed record ManifestInfo(
        int FormatVersion,
        string GenerationId,
        DateTime BuiltAtUtc,
        int ChunkCount,
        int TotalBytes);

    public async Task<PersistedMatchSnapshot?> TryLoadAsync(CancellationToken ct = default)
    {
        try
        {
            using var scope = scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            if (!db.Database.IsCosmos())
            {
                return null;
            }

            var container = GetContainer(db);
            var manifest = await TryReadManifestAsync(container, ct);
            if (manifest is null
                || manifest.FormatVersion != MatchIndexBinaryCodec.FormatVersion
                || string.IsNullOrWhiteSpace(manifest.GenerationId)
                || manifest.ChunkCount <= 0
                || manifest.TotalBytes <= 0
                || manifest.TotalBytes > MaxSupportedSnapshotBytes)
            {
                return null;
            }

            var chunkBuffers = new byte[manifest.ChunkCount][];
            using var gate = new SemaphoreSlim(MaxParallelChunkReads, MaxParallelChunkReads);
            var missingOrCorrupt = false;

            var tasks = new Task[manifest.ChunkCount];
            for (var i = 0; i < manifest.ChunkCount; i++)
            {
                var chunkIndex = i;
                tasks[i] = Task.Run(async () =>
                {
                    await gate.WaitAsync(ct);
                    try
                    {
                        var bytes = await TryReadChunkAsync(container, manifest.GenerationId, chunkIndex, ct);
                        if (bytes is null)
                        {
                            Volatile.Write(ref missingOrCorrupt, true);
                            return;
                        }
                        chunkBuffers[chunkIndex] = bytes;
                    }
                    finally
                    {
                        gate.Release();
                    }
                }, ct);
            }

            await Task.WhenAll(tasks);
            if (Volatile.Read(ref missingOrCorrupt))
            {
                return null;
            }

            var assembledLength = 0;
            foreach (var chunk in chunkBuffers)
            {
                assembledLength += chunk.Length;
            }
            if (assembledLength != manifest.TotalBytes)
            {
                return null;
            }

            var combined = new byte[assembledLength];
            var offset = 0;
            foreach (var chunk in chunkBuffers)
            {
                Buffer.BlockCopy(chunk, 0, combined, offset, chunk.Length);
                offset += chunk.Length;
            }

            var payload = MatchIndexBinaryCodec.Deserialize(combined);
            return payload is null ? null : new PersistedMatchSnapshot(payload, manifest.BuiltAtUtc);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[MatchIndexSnapshotStore] Could not load persisted snapshot (will rebuild from Cosmos):\n{ex}");
            return null;
        }
    }

    public async Task SaveAsync(MatchIndexPayload payload, DateTime builtAtUtc, CancellationToken ct = default)
    {
        try
        {
            using var scope = scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            if (!db.Database.IsCosmos())
            {
                return;
            }

            var container = GetContainer(db);
            var previousManifest = await TryReadManifestAsync(container, ct);

            var compressed = MatchIndexBinaryCodec.Serialize(payload);
            var generationId = Guid.CreateVersion7().ToString("N");
            var chunkCount = Math.Max(1, (compressed.Length + ChunkPayloadMaxBytes - 1) / ChunkPayloadMaxBytes);

            // Write all chunks sequentially under the new generation first (keeps RU spikes low
            // and guarantees concurrent readers never see a half-written generation).
            for (var i = 0; i < chunkCount; i++)
            {
                ct.ThrowIfCancellationRequested();
                var start = i * ChunkPayloadMaxBytes;
                var len = Math.Min(ChunkPayloadMaxBytes, compressed.Length - start);
                var base64 = Convert.ToBase64String(compressed, start, len);

                using var stream = BuildChunkJsonStream(generationId, i, base64);
                using var response = await container.UpsertItemStreamAsync(stream, SnapshotPartitionKey, cancellationToken: ct);
                if (!response.IsSuccessStatusCode)
                {
                    Console.Error.WriteLine(
                        $"[MatchIndexSnapshotStore] Failed to write chunk {i}/{chunkCount} (HTTP {(int)response.StatusCode}): {response.ErrorMessage}");
                    return;
                }
            }

            // Flip the manifest last so readers switch atomically to the new generation.
            using (var manifestStream = BuildManifestJsonStream(
                generationId, builtAtUtc, chunkCount, compressed.Length, payload.Entries.Length))
            using (var manifestResponse = await container.UpsertItemStreamAsync(
                manifestStream, SnapshotPartitionKey, cancellationToken: ct))
            {
                if (!manifestResponse.IsSuccessStatusCode)
                {
                    Console.Error.WriteLine(
                        $"[MatchIndexSnapshotStore] Failed to write manifest (HTTP {(int)manifestResponse.StatusCode}): {manifestResponse.ErrorMessage}");
                    return;
                }
            }

            // Best-effort cleanup of the previous generation's chunks so storage stays bounded.
            if (previousManifest is not null
                && !string.Equals(previousManifest.GenerationId, generationId, StringComparison.Ordinal))
            {
                for (var i = 0; i < previousManifest.ChunkCount; i++)
                {
                    try
                    {
                        using var _ = await container.DeleteItemStreamAsync(
                            ChunkDocumentId(previousManifest.GenerationId, i),
                            SnapshotPartitionKey,
                            cancellationToken: ct);
                    }
                    catch
                    {
                        // Ignore cleanup failures (e.g. already deleted by another instance).
                    }
                }
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[MatchIndexSnapshotStore] Could not save persisted snapshot (safe to ignore):\n{ex}");
        }
    }

    private static Container GetContainer(AppDbContext db) =>
        db.Database.GetCosmosClient().GetContainer(db.Database.GetCosmosDatabaseId(), nameof(LibraryStats));

    private static string ChunkDocumentId(string generationId, int index) =>
        $"match-index-chunk-{generationId}-{index}";

    private static async Task<ManifestInfo?> TryReadManifestAsync(Container container, CancellationToken ct)
    {
        using var response = await container.ReadItemStreamAsync(
            ManifestDocumentId, SnapshotPartitionKey, cancellationToken: ct);
        if (response.StatusCode == HttpStatusCode.NotFound || !response.IsSuccessStatusCode || response.Content is null)
        {
            return null;
        }

        using var doc = await JsonDocument.ParseAsync(response.Content, cancellationToken: ct);
        var root = doc.RootElement;
        if (!root.TryGetProperty("formatVersion", out var fvEl) || !fvEl.TryGetInt32(out var formatVersion)
            || !root.TryGetProperty("generationId", out var genEl)
            || !root.TryGetProperty("builtAtUtc", out var builtEl) || !builtEl.TryGetDateTime(out var builtAt)
            || !root.TryGetProperty("chunkCount", out var ccEl) || !ccEl.TryGetInt32(out var chunkCount)
            || !root.TryGetProperty("totalBytes", out var tbEl) || !tbEl.TryGetInt32(out var totalBytes))
        {
            return null;
        }

        var generationId = genEl.GetString();
        if (string.IsNullOrWhiteSpace(generationId)) return null;

        return new ManifestInfo(
            formatVersion,
            generationId,
            DateTime.SpecifyKind(builtAt, DateTimeKind.Utc),
            chunkCount,
            totalBytes);
    }

    private static async Task<byte[]?> TryReadChunkAsync(
        Container container,
        string generationId,
        int chunkIndex,
        CancellationToken ct)
    {
        using var response = await container.ReadItemStreamAsync(
            ChunkDocumentId(generationId, chunkIndex), SnapshotPartitionKey, cancellationToken: ct);
        if (!response.IsSuccessStatusCode || response.Content is null)
        {
            return null;
        }

        using var doc = await JsonDocument.ParseAsync(response.Content, cancellationToken: ct);
        if (!doc.RootElement.TryGetProperty("data", out var dataEl) || dataEl.ValueKind != JsonValueKind.String)
        {
            return null;
        }

        return dataEl.GetBytesFromBase64();
    }

    private static MemoryStream BuildChunkJsonStream(string generationId, int chunkIndex, string base64Data)
    {
        var ms = new MemoryStream(base64Data.Length + 256);
        using (var writer = new Utf8JsonWriter(ms))
        {
            writer.WriteStartObject();
            writer.WriteString("id", ChunkDocumentId(generationId, chunkIndex));
            writer.WriteString("PartitionKey", SnapshotPartitionKeyValue);
            writer.WriteString("$type", "MatchIndexSnapshotChunk");
            writer.WriteString("generationId", generationId);
            writer.WriteNumber("chunkIndex", chunkIndex);
            writer.WriteString("data", base64Data);
            writer.WriteEndObject();
        }
        ms.Position = 0;
        return ms;
    }

    private static MemoryStream BuildManifestJsonStream(
        string generationId,
        DateTime builtAtUtc,
        int chunkCount,
        int totalBytes,
        int entryCount)
    {
        var ms = new MemoryStream(512);
        using (var writer = new Utf8JsonWriter(ms))
        {
            writer.WriteStartObject();
            writer.WriteString("id", ManifestDocumentId);
            writer.WriteString("PartitionKey", SnapshotPartitionKeyValue);
            writer.WriteString("$type", "MatchIndexSnapshotManifest");
            writer.WriteNumber("formatVersion", MatchIndexBinaryCodec.FormatVersion);
            writer.WriteString("generationId", generationId);
            writer.WriteString("builtAtUtc", builtAtUtc.ToUniversalTime());
            writer.WriteNumber("chunkCount", chunkCount);
            writer.WriteNumber("totalBytes", totalBytes);
            writer.WriteNumber("entryCount", entryCount);
            writer.WriteEndObject();
        }
        ms.Position = 0;
        return ms;
    }
}
