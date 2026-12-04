using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SessionApp.Api.Data;
using SessionApp.Api.Models;
using SessionApp.Api.Services;

namespace SessionApp.Api.UnitTests.Services;

/// <summary>
/// The index is a cache over the tune library, not a query: it reads every fingerprint once and
/// then scores entirely in memory. That makes an in-memory SQLite database an honest stand-in here
/// — the Cosmos-specific query behaviour it depends on is covered by the integration suite.
/// </summary>
public class TuneMatchIndexTests : IDisposable
{
    private readonly SqliteConnection _connection;
    private readonly ServiceProvider _services;
    private readonly TuneHeuristics _heuristics = new();

    public TuneMatchIndexTests()
    {
        // Held open for the lifetime of the test: an in-memory SQLite database exists
        // only while at least one connection to it does.
        _connection = new SqliteConnection("Data Source=:memory:");
        _connection.Open();

        var services = new ServiceCollection();
        services.AddDbContext<AppDbContext>(options => options.UseSqlite(_connection));
        _services = services.BuildServiceProvider();

        using var scope = _services.CreateScope();
        scope.ServiceProvider.GetRequiredService<AppDbContext>().Database.EnsureCreated();
    }

    public void Dispose()
    {
        _services.Dispose();
        _connection.Dispose();
        GC.SuppressFinalize(this);
    }

    private TuneMatchIndex NewIndex() => new(_services.GetRequiredService<IServiceScopeFactory>());

    private Tune AddTune(string title, string abc, string key = "D", TuneType type = TuneType.Reel)
    {
        using var scope = _services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        var tune = new Tune { Title = title, Key = key, TuneType = type, MasterAbcText = abc };
        _heuristics.Apply(tune);
        db.Tunes.Add(tune);
        db.SaveChanges();
        return tune;
    }

    private void AddSetting(Guid tuneId, string abc, string key = "D")
    {
        using var scope = _services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        var probe = new Tune { MasterAbcText = abc, Key = key, TuneType = TuneType.Reel };
        _heuristics.Apply(probe);

        db.TuneSettings.Add(new TuneSetting
        {
            TuneId = tuneId,
            Key = key,
            AbcText = abc,
            SubmitterName = "Test",
            FingerprintIntervals = probe.FingerprintIntervals,
        });
        db.SaveChanges();
    }

    /// <summary>Mimics LibraryStatsSupport.MarkTunesChangedAsync, which the write paths call.</summary>
    private void MarkTunesChanged()
    {
        using var scope = _services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        var stats = db.LibraryStats.FirstOrDefault(s => s.LibraryStatsId == LibraryStats.SingletonId);
        if (stats is null)
        {
            db.LibraryStats.Add(new LibraryStats { TuneCount = 0, TunesChangedAt = DateTime.UtcNow });
        }
        else
        {
            stats.TunesChangedAt = DateTime.UtcNow;
        }
        db.SaveChanges();
    }

    private int[] FingerprintOf(string abc, string key = "D")
    {
        var probe = new Tune { MasterAbcText = abc, Key = key, TuneType = TuneType.Reel };
        _heuristics.Apply(probe);
        return MelodyFingerprint.ParseIntervalString(probe.FingerprintIntervals);
    }

    private const string CooleysAbc = "K:Edor\nEBBA B2EB|B2AB dBAG|FDAD BDAD|FDAD dAGF|";
    private const string DrowsyMaggieAbc = "K:Edor\nEBBA B2EB|B2AB defg|afec dBAF|DEFD E2ge|";
    private const string BankOfIrelandAbc = "K:G\nGABc dedB|dedB dedB|GABc dedB|c2A2 AGEG|";

    [Fact]
    public async Task MatchAsync_AnEmptyLibraryYieldsNothing()
    {
        var result = await NewIndex().MatchAsync(FingerprintOf(CooleysAbc));

        Assert.Empty(result);
    }

    [Fact]
    public async Task MatchAsync_AnEmptyQueryYieldsNothing()
    {
        AddTune("Cooley's", CooleysAbc);

        Assert.Empty(await NewIndex().MatchAsync([]));
    }

    [Fact]
    public async Task MatchAsync_FindsTheTuneItWasPlayedFrom()
    {
        var cooleys = AddTune("Cooley's", CooleysAbc);
        AddTune("Drowsy Maggie", DrowsyMaggieAbc);
        AddTune("The Bank of Ireland", BankOfIrelandAbc);

        var result = await NewIndex().MatchAsync(FingerprintOf(CooleysAbc));

        Assert.Equal(cooleys.TuneId, result[0].TuneId);
        Assert.Equal("Cooley's", result[0].Title);
        Assert.Equal(100, result[0].Confidence);
    }

    [Fact]
    public async Task MatchAsync_IdentifiesATuneFromAShortExcerptOfIt()
    {
        var cooleys = AddTune("Cooley's", CooleysAbc);
        AddTune("Drowsy Maggie", DrowsyMaggieAbc);
        AddTune("The Bank of Ireland", BankOfIrelandAbc);

        // Only the second bar, as if the player joined halfway in.
        var result = await NewIndex().MatchAsync(FingerprintOf("K:Edor\nB2AB dBAG"));

        Assert.Equal(cooleys.TuneId, result[0].TuneId);
        Assert.True(result[0].Confidence > MelodyFingerprint.ConfidenceThresholdPercent);
    }

    [Fact]
    public async Task MatchAsync_IdentifiesATunePlayedInADifferentKey()
    {
        // The fingerprint is interval-based, so the same tune a tone up still matches.
        var cooleys = AddTune("Cooley's", CooleysAbc);
        AddTune("The Bank of Ireland", BankOfIrelandAbc);

        var transposed = FingerprintOf("K:F#dor\nF#c#c#B c#2F#c#|c#2Bc# ec#BA");
        var result = await NewIndex().MatchAsync(transposed);

        Assert.Equal(cooleys.TuneId, result[0].TuneId);
    }

    [Fact]
    public async Task MatchAsync_RanksTheRightTuneAboveTheOthers()
    {
        AddTune("Cooley's", CooleysAbc);
        var maggie = AddTune("Drowsy Maggie", DrowsyMaggieAbc);
        AddTune("The Bank of Ireland", BankOfIrelandAbc);

        var result = await NewIndex().MatchAsync(FingerprintOf(DrowsyMaggieAbc));

        Assert.Equal(maggie.TuneId, result[0].TuneId);
        Assert.True(result.Count < 2 || result[0].Confidence >= result[1].Confidence);
    }

    [Fact]
    public async Task MatchAsync_ReturnsResultsInDescendingConfidence()
    {
        AddTune("Cooley's", CooleysAbc);
        AddTune("Drowsy Maggie", DrowsyMaggieAbc);
        AddTune("The Bank of Ireland", BankOfIrelandAbc);

        var result = await NewIndex().MatchAsync(FingerprintOf(CooleysAbc));

        Assert.Equal([.. result.Select(r => r.Confidence).OrderDescending()], result.Select(r => r.Confidence));
    }

    [Fact]
    public async Task MatchAsync_HonoursTopN()
    {
        for (var i = 0; i < 6; i++)
        {
            AddTune($"Variant {i}", CooleysAbc);
        }

        Assert.Equal(2, (await NewIndex().MatchAsync(FingerprintOf(CooleysAbc), topN: 2)).Count);
    }

    [Fact]
    public async Task MatchAsync_ReportsATunesBestSettingRatherThanOneRowPerSetting()
    {
        var cooleys = AddTune("Cooley's", CooleysAbc);
        AddSetting(cooleys.TuneId, CooleysAbc);
        AddSetting(cooleys.TuneId, DrowsyMaggieAbc); // a wildly divergent "setting"

        var result = await NewIndex().MatchAsync(FingerprintOf(CooleysAbc));

        Assert.Single(result);
        Assert.Equal(cooleys.TuneId, result[0].TuneId);
    }

    [Fact]
    public async Task MatchAsync_PointsAtTheSettingThatActuallyMatched()
    {
        // The master ABC is one tune; a submitted setting is a different melody. Playing
        // the setting must surface the tune *and* name the setting that matched.
        var tune = AddTune("Two Faces", CooleysAbc);
        AddSetting(tune.TuneId, DrowsyMaggieAbc);

        var result = await NewIndex().MatchAsync(FingerprintOf(DrowsyMaggieAbc));

        Assert.Equal(tune.TuneId, result[0].TuneId);
        Assert.NotNull(result[0].MatchedTuneSettingId);
    }

    [Fact]
    public async Task MatchAsync_LeavesTheSettingIdNullWhenTheMasterAbcIsWhatMatched()
    {
        var tune = AddTune("Cooley's", CooleysAbc);
        AddSetting(tune.TuneId, DrowsyMaggieAbc);

        var result = await NewIndex().MatchAsync(FingerprintOf(CooleysAbc));

        Assert.Null(result[0].MatchedTuneSettingId);
    }

    [Fact]
    public async Task MatchAsync_SkipsTunesWithNoFingerprintYet()
    {
        AddTune("Cooley's", CooleysAbc);

        using (var scope = _services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.Tunes.Add(new Tune { Title = "Never Analysed", Key = "D", MasterAbcText = "K:D\nDEFG" });
            db.SaveChanges(); // FingerprintIntervals left null
        }

        var result = await NewIndex().MatchAsync(FingerprintOf(CooleysAbc));

        Assert.DoesNotContain(result, r => r.Title == "Never Analysed");
    }

    [Fact]
    public async Task MatchAsync_PicksUpATuneAddedAfterTheIndexWasBuilt()
    {
        var index = NewIndex();
        AddTune("Cooley's", CooleysAbc);
        await index.MatchAsync(FingerprintOf(CooleysAbc)); // builds the index

        // An import in the Private process can't invalidate this index directly — it stamps
        // LibraryStats, and the index notices. Without that, the new tune stays unidentifiable
        // until the 30-minute TTL expires and someone wonders why the import "didn't work".
        AddTune("Drowsy Maggie", DrowsyMaggieAbc);
        MarkTunesChanged();

        var result = await index.MatchAsync(FingerprintOf(DrowsyMaggieAbc));

        Assert.Contains(result, r => r.Title == "Drowsy Maggie");
    }

    [Fact]
    public async Task MatchAsync_DoesNotRebuildWhenNothingHasChanged()
    {
        var index = NewIndex();
        var cooleys = AddTune("Cooley's", CooleysAbc);
        await index.MatchAsync(FingerprintOf(CooleysAbc));

        // No stamp, so the un-stamped addition must NOT appear: this is what proves the previous
        // test passes because of the stamp rather than because every call rebuilds anyway.
        AddTune("Drowsy Maggie", DrowsyMaggieAbc);

        var result = await index.MatchAsync(FingerprintOf(CooleysAbc));

        Assert.Contains(result, r => r.TuneId == cooleys.TuneId);
        Assert.DoesNotContain(result, r => r.Title == "Drowsy Maggie");
    }

    [Theory]
    [InlineData(" ")]
    [InlineData("")]
    [InlineData("1,,2")]
    [InlineData("2,-3,")]
    [InlineData("1,x,2")]
    public async Task MatchAsync_SurvivesAMalformedStoredFingerprint(string fingerprint)
    {
        AddTune("Cooley's", CooleysAbc);

        using (var scope = _services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.Tunes.Add(new Tune
            {
                Title = "Corrupt Fingerprint",
                Key = "D",
                MasterAbcText = "K:D\nDEFG",
                FingerprintIntervals = fingerprint,
            });
            db.SaveChanges();
        }

        // The whole index rebuilds on this call, so a throw here would take out every match,
        // not just the one bad row — the real failure mode this guards against.
        var result = await NewIndex().MatchAsync(FingerprintOf(CooleysAbc));

        Assert.Contains(result, r => r.Title == "Cooley's");
    }

    [Fact]
    public async Task MatchAsync_AnUnrecognizableQueryReturnsNoConfidentMatch()
    {
        AddTune("Cooley's", CooleysAbc);
        AddTune("Drowsy Maggie", DrowsyMaggieAbc);

        int[] noise = [11, -7, 6, -11, 9, -6, 10, -9, 7, -10];
        var result = await NewIndex().MatchAsync(noise);

        Assert.True(result.All(r => r.Confidence < MelodyFingerprint.ConfidenceThresholdPercent),
            $"expected nothing confident, got [{string.Join(", ", result.Select(r => $"{r.Title} {r.Confidence}"))}]");
    }

    [Fact]
    public async Task MatchAsync_CarriesTheTuneMetadataNeededToRenderAResult()
    {
        var tune = AddTune("Cooley's", CooleysAbc, key: "Edor", type: TuneType.Reel);

        var match = (await NewIndex().MatchAsync(FingerprintOf(CooleysAbc)))[0];

        Assert.Equal(tune.Title, match.Title);
        Assert.Equal("Reel", match.TuneType);
        Assert.Equal("Edor", match.Key);
        Assert.Equal(tune.Difficulty, match.Difficulty);
    }

    [Fact]
    public async Task MatchAsync_ServesTheCachedSnapshotRatherThanRereadingTheLibrary()
    {
        AddTune("Cooley's", CooleysAbc);
        var index = NewIndex();
        await index.MatchAsync(FingerprintOf(CooleysAbc)); // builds the snapshot

        AddTune("Drowsy Maggie", DrowsyMaggieAbc);

        // The new tune is invisible until the 30-minute TTL lapses or a refresh is forced.
        var stale = await index.MatchAsync(FingerprintOf(DrowsyMaggieAbc));
        Assert.DoesNotContain(stale, r => r.Title == "Drowsy Maggie");
    }

    [Fact]
    public async Task ForceRefreshAsync_PicksUpLibraryChangesImmediately()
    {
        AddTune("Cooley's", CooleysAbc);
        var index = NewIndex();
        await index.MatchAsync(FingerprintOf(CooleysAbc));

        var maggie = AddTune("Drowsy Maggie", DrowsyMaggieAbc);
        await index.ForceRefreshAsync();

        var result = await index.MatchAsync(FingerprintOf(DrowsyMaggieAbc));
        Assert.Equal(maggie.TuneId, result[0].TuneId);
    }

    [Fact]
    public async Task ForceRefreshAsync_OnAnEmptyLibraryIsSafe()
    {
        var index = NewIndex();

        await index.ForceRefreshAsync();

        Assert.Empty(await index.MatchAsync(FingerprintOf(CooleysAbc)));
    }

    [Fact]
    public async Task MatchAsync_ConcurrentCallersOnAColdIndexAllGetTheSameAnswer()
    {
        var cooleys = AddTune("Cooley's", CooleysAbc);
        AddTune("Drowsy Maggie", DrowsyMaggieAbc);
        var index = NewIndex();
        var query = FingerprintOf(CooleysAbc);

        var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => index.MatchAsync(query)));

        Assert.All(results, r => Assert.Equal(cooleys.TuneId, r[0].TuneId));
    }

    [Fact]
    public async Task MatchAsync_FallsBackToThreeGramShinglesOnLargeLibraryWhenFiveGramsMiss()
    {
        // Seed > FullSweepThreshold (200) entries so BuildShortlist uses shingle indexes.
        using (var scope = _services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            for (var i = 0; i < 210; i++)
            {
                var decoy = new Tune
                {
                    Title = $"Decoy {i}",
                    Key = "D",
                    TuneType = TuneType.Reel,
                    MasterAbcText = "K:D\nDEFG ABcd|",
                    FingerprintIntervals = $"1,2,1,{(i % 7) + 3},-2,-1,2,3",
                };
                db.Tunes.Add(decoy);
            }
            db.SaveChanges();
        }

        var cooleys = AddTune("Cooley's", CooleysAbc);
        var index = NewIndex();

        // A 4-interval snippet cannot hit the 5-gram index, so it must fall back to 3-grams.
        var shortQuery = FingerprintOf(CooleysAbc).Take(4).ToArray();
        var result = await index.MatchAsync(shortQuery);

        Assert.Contains(result, r => r.TuneId == cooleys.TuneId);
    }

    [Fact]
    public async Task MatchAsync_CanceledCallerDoesNotAbortSharedColdRebuild()
    {
        var cooleys = AddTune("Cooley's", CooleysAbc);
        var index = NewIndex();
        var query = FingerprintOf(CooleysAbc);

        using var cts = new CancellationTokenSource();
        cts.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => index.MatchAsync(query, ct: cts.Token));

        // A subsequent healthy caller must still get results from the completed index.
        var result = await index.MatchAsync(query);
        Assert.Equal(cooleys.TuneId, result[0].TuneId);
    }

    [Fact]
    public async Task MatchAsync_DeduplicatesSettingsIdenticalToMasterWhilePreservingDistinctSettings()
    {
        var ct = TestContext.Current.CancellationToken;
        var tune = AddTune("Cooley's", CooleysAbc);

        // Two settings identical to master (same fingerprint + pitch-class profile) and one distinct.
        using (var scope = _services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.TuneSettings.Add(new TuneSetting
            {
                TuneId = tune.TuneId,
                Key = "D",
                AbcText = CooleysAbc,
                SubmitterName = "Dup1",
                FingerprintIntervals = tune.FingerprintIntervals,
                PitchClassProfile = tune.PitchClassProfile,
            });
            db.TuneSettings.Add(new TuneSetting
            {
                TuneId = tune.TuneId,
                Key = "D",
                AbcText = CooleysAbc,
                SubmitterName = "Dup2",
                FingerprintIntervals = tune.FingerprintIntervals,
                PitchClassProfile = tune.PitchClassProfile,
            });
            db.SaveChanges();
        }
        AddSetting(tune.TuneId, DrowsyMaggieAbc);

        var index = NewIndex();
        var masterResult = await index.MatchAsync(FingerprintOf(CooleysAbc), ct: ct);
        var distinctResult = await index.MatchAsync(FingerprintOf(DrowsyMaggieAbc), ct: ct);

        // Only 2 entries indexed (master + distinct setting), duplicates dropped cleanly.
        Assert.Equal(2, index.EntryCount);
        Assert.Equal(tune.TuneId, masterResult[0].TuneId);
        Assert.Null(masterResult[0].MatchedTuneSettingId);
        Assert.Equal(tune.TuneId, distinctResult[0].TuneId);
        Assert.NotNull(distinctResult[0].MatchedTuneSettingId);
    }

    [Fact]
    public async Task MatchIndexBinaryCodec_RoundTripsSnapshotAndColdStartLoadsFromStore()
    {
        var ct = TestContext.Current.CancellationToken;
        var cooleys = AddTune("Cooley's", CooleysAbc, key: "Edor");
        var maggie = AddTune("Drowsy Maggie", DrowsyMaggieAbc, key: "Edor");
        AddSetting(cooleys.TuneId, BankOfIrelandAbc, key: "G");

        var store = new InMemorySnapshotStore();
        var writerIndex = new TuneMatchIndex(_services.GetRequiredService<IServiceScopeFactory>(), store);
        await writerIndex.ForceRefreshAsync(ct);

        Assert.Equal(1, store.SaveCount);
        Assert.NotNull(store.CompressedBytes);

        // Remove all rows from the DB so a fresh TuneMatchIndex MUST serve from the persisted snapshot.
        using (var scope = _services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.TuneSettings.RemoveRange(db.TuneSettings);
            db.Tunes.RemoveRange(db.Tunes);
            db.SaveChanges();
        }

        var readerIndex = new TuneMatchIndex(_services.GetRequiredService<IServiceScopeFactory>(), store);
        var matchCooleys = await readerIndex.MatchAsync(FingerprintOf(CooleysAbc), ct: ct);
        var matchMaggie = await readerIndex.MatchAsync(FingerprintOf(DrowsyMaggieAbc), ct: ct);
        var matchSetting = await readerIndex.MatchAsync(FingerprintOf(BankOfIrelandAbc), ct: ct);

        Assert.Equal(1, store.LoadCount);
        Assert.Equal(cooleys.TuneId, matchCooleys[0].TuneId);
        Assert.Null(matchCooleys[0].MatchedTuneSettingId);
        Assert.Equal(maggie.TuneId, matchMaggie[0].TuneId);
        Assert.Equal(cooleys.TuneId, matchSetting[0].TuneId);
        Assert.NotNull(matchSetting[0].MatchedTuneSettingId);
    }

    [Fact]
    public async Task MatchAsync_StaleWhileRevalidateOnLargeLibraryServesWarmSnapshotImmediately()
    {
        var ct = TestContext.Current.CancellationToken;
        // Seed > FullSweepThreshold (200) entries so EnsureFreshAsync uses stale-while-revalidate.
        using (var scope = _services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            for (var i = 0; i < 205; i++)
            {
                db.Tunes.Add(new Tune
                {
                    Title = $"Decoy {i}",
                    Key = "D",
                    TuneType = TuneType.Reel,
                    MasterAbcText = "K:D\nDEFG|",
                    FingerprintIntervals = $"1,2,1,{(i % 7) + 3},-2,-1,2,3",
                });
            }
            db.SaveChanges();
        }
        var cooleys = AddTune("Cooley's", CooleysAbc);

        var index = NewIndex();
        var initial = await index.MatchAsync(FingerprintOf(CooleysAbc), ct: ct);
        Assert.Equal(cooleys.TuneId, initial[0].TuneId);

        // Add a new tune and stamp TunesChangedAt; next MatchAsync must return immediately from the
        // warm snapshot while the background refresh runs and eventually surfaces the new tune.
        AddTune("Drowsy Maggie", DrowsyMaggieAbc);
        MarkTunesChanged();

        var duringRefresh = await index.MatchAsync(FingerprintOf(CooleysAbc), ct: ct);
        Assert.Equal(cooleys.TuneId, duringRefresh[0].TuneId);

        // Wait briefly for the background refresh to publish the new snapshot.
        var deadline = DateTime.UtcNow.AddSeconds(5);
        IReadOnlyList<TuneMatchCandidateDto> refreshed = [];
        while (DateTime.UtcNow < deadline)
        {
            refreshed = await index.MatchAsync(FingerprintOf(DrowsyMaggieAbc), ct: ct);
            if (refreshed.Any(r => r.Title == "Drowsy Maggie")) break;
            await Task.Delay(50, ct);
        }

        Assert.Contains(refreshed, r => r.Title == "Drowsy Maggie");
    }

    private sealed class InMemorySnapshotStore : IMatchIndexSnapshotStore
    {
        public byte[]? CompressedBytes { get; private set; }
        public DateTime BuiltAtUtc { get; private set; }
        public int LoadCount { get; private set; }
        public int SaveCount { get; private set; }

        public Task<PersistedMatchSnapshot?> TryLoadAsync(CancellationToken ct = default)
        {
            LoadCount++;
            if (CompressedBytes is null) return Task.FromResult<PersistedMatchSnapshot?>(null);
            var payload = MatchIndexBinaryCodec.Deserialize(CompressedBytes);
            return Task.FromResult(payload is null ? null : new PersistedMatchSnapshot(payload, BuiltAtUtc));
        }

        public Task SaveAsync(MatchIndexPayload payload, DateTime builtAtUtc, CancellationToken ct = default)
        {
            SaveCount++;
            CompressedBytes = MatchIndexBinaryCodec.Serialize(payload);
            BuiltAtUtc = builtAtUtc;
            return Task.CompletedTask;
        }
    }
}
