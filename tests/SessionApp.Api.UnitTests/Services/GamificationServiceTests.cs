using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using SessionApp.Api.Data;
using SessionApp.Api.Models;
using SessionApp.Api.Services;

namespace SessionApp.Api.UnitTests.Services;

public class GamificationServiceTests : IDisposable
{
    private readonly SqliteConnection _connection;
    private readonly AppDbContext _db;
    private readonly GamificationService _service;

    public GamificationServiceTests()
    {
        _connection = new SqliteConnection("DataSource=:memory:");
        _connection.Open();
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite(_connection)
            .Options;
        _db = new AppDbContext(options);
        _db.Database.EnsureCreated();
        _service = new GamificationService(_db);
    }

    public void Dispose()
    {
        _db.Dispose();
        _connection.Dispose();
    }

    private async Task<User> SeedUserAsync(string name = "Player")
    {
        var user = new User
        {
            Email = $"{Guid.NewGuid():N}@example.com",
            DisplayName = name,
            Username = $"u{Guid.NewGuid():N}"[..16],
        };
        _db.Users.Add(user);
        await _db.SaveChangesAsync();
        return user;
    }

    [Theory]
    [InlineData("active-50")]
    [InlineData("active-100")]
    [InlineData("multi-rhythm")]
    [InlineData("key-explorer")]
    [InlineData("custom-setting")]
    [InlineData("practice-50")]
    [InlineData("practice-250")]
    [InlineData("rust-buster")]
    [InlineData("first-set")]
    [InlineData("sets-10")]
    [InlineData("first-group")]
    [InlineData("first-rsvp")]
    [InlineData("first-friend")]
    [InlineData("friends-5")]
    [InlineData("first-setting")]
    [InlineData("first-vote")]
    [InlineData("ear-first")]
    public void BadgeLabel_ReturnsHumanLabelForAllNewBadges(string badgeKey)
    {
        var label = GamificationService.BadgeLabel(badgeKey);
        Assert.NotEqual(badgeKey, label);
        Assert.False(string.IsNullOrWhiteSpace(label));
    }

    [Fact]
    public async Task CheckBadgesAsync_AwardsRepertoireBreadthCustomAndMilestonesWithBonusPoints()
    {
        var user = await SeedUserAsync();
        var types = new[] { TuneType.Reel, TuneType.Jig, TuneType.Hornpipe, TuneType.Polka };
        var keys = new[] { "Dmaj", "Gmaj", "Edor", "Ador", "Amix" };

        for (var i = 0; i < 50; i++)
        {
            var tune = new Tune
            {
                Title = $"Tune {i}",
                TuneType = types[i % types.Length],
                Key = keys[i % keys.Length],
                MasterAbcText = $"X:1\nT:Tune {i}\nK:{keys[i % keys.Length]}\nABCD|",
            };
            _db.Tunes.Add(tune);
            _db.UserTunes.Add(new UserTune
            {
                UserId = user.UserId,
                TuneId = tune.TuneId,
                Status = TuneStatus.Active,
                CustomAbcText = i == 0 ? "X:1\nT:Custom\nK:Dmaj\nDEFG|" : null,
            });
        }
        await _db.SaveChangesAsync();

        var earned = await _service.CheckBadgesAsync(user.UserId);

        Assert.Contains("active-5", earned);
        Assert.Contains("active-20", earned);
        Assert.Contains("active-50", earned);
        Assert.Contains("multi-rhythm", earned);
        Assert.Contains("key-explorer", earned);
        Assert.Contains("custom-setting", earned);
        Assert.DoesNotContain("active-100", earned);

        var bonusPoints = await _db.PointsTransactions
            .Where(t => t.UserId == user.UserId && t.Reason == PointsReason.BadgeMilestone)
            .SumAsync(t => t.Points);
        // active-50 (50) + multi-rhythm (25) + key-explorer (25) = 100
        Assert.Equal(100, bonusPoints);

        // Idempotent on second call
        var second = await _service.CheckBadgesAsync(user.UserId);
        Assert.Empty(second);
    }

    [Fact]
    public async Task AwardPointsAsync_WithPracticeContext_AwardsVolumeAndRustBuster()
    {
        var user = await SeedUserAsync();
        user.CurrentStreak = 1;
        user.StreakAnchorDate = DateTime.UtcNow.Date;
        await _db.SaveChangesAsync();

        var earned = await _service.AwardPointsAsync(
            user.UserId,
            PointsReason.PracticeLogged,
            "tune1:2026-12-08",
            user,
            saveImmediately: true,
            practiceContext: new PracticeContext(TotalPracticeCount: 250, PracticedRustyTune: true));

        Assert.Contains("first-practice", earned);
        Assert.Contains("practice-50", earned);
        Assert.Contains("practice-250", earned);
        Assert.Contains("rust-buster", earned);

        var milestonePoints = await _db.PointsTransactions
            .Where(t => t.UserId == user.UserId && t.Reason == PointsReason.BadgeMilestone)
            .SumAsync(t => t.Points);
        // practice-50 (50) + practice-250 (200) = 250
        Assert.Equal(250, milestonePoints);
    }

    [Fact]
    public async Task TargetedChecks_AwardSetGroupRsvpFriendContributionVoteAndEarBadges()
    {
        var user = await SeedUserAsync("Alice");

        // Sets: 10 sets -> first-set + sets-10 (+50 pts)
        for (var i = 0; i < 10; i++)
        {
            _db.Sets.Add(new Set { UserId = user.UserId, Title = $"Set {i}" });
        }
        await _db.SaveChangesAsync();
        var setBadges = await _service.CheckSetBadgesAsync(user.UserId);
        Assert.Equal(new[] { "first-set", "sets-10" }, setBadges);

        // Group + RSVP
        var group = new Group { Name = "Session", Description = "Weekly" };
        _db.Groups.Add(group);
        _db.GroupMemberships.Add(new GroupMembership { GroupId = group.GroupId, UserId = user.UserId, Status = GroupMembershipStatus.Active });
        var session = new GroupSession { GroupId = group.GroupId, Title = "Sunday", StartsAt = DateTime.UtcNow.AddDays(1), CreatedByUserId = user.UserId };
        _db.GroupSessions.Add(session);
        _db.SessionRsvps.Add(new SessionRsvp { GroupSessionId = session.GroupSessionId, UserId = user.UserId, Status = RsvpStatus.Going });
        await _db.SaveChangesAsync();

        Assert.Equal(new[] { "first-group" }, await _service.CheckGroupBadgesAsync(user.UserId));
        Assert.Equal(new[] { "first-rsvp" }, await _service.CheckRsvpBadgesAsync(user.UserId));

        // Friends: 5 accepted -> first-friend + friends-5 (+25 pts)
        for (var i = 0; i < 5; i++)
        {
            var friend = await SeedUserAsync($"Friend {i}");
            _db.Friendships.Add(new Friendship
            {
                RequesterId = friend.UserId,
                ReceiverId = user.UserId,
                Status = FriendshipStatus.Accepted,
            });
        }
        await _db.SaveChangesAsync();
        var friendBadges = await _service.CheckFriendBadgesAsync(user.UserId);
        Assert.Equal(new[] { "first-friend", "friends-5" }, friendBadges);

        // Setting contribution, Vote, Ear training
        var tune = new Tune { Title = "The Kesh", TuneType = TuneType.Jig, Key = "Gmaj", MasterAbcText = "X:1\nT:The Kesh\nK:Gmaj\nG3|" };
        _db.Tunes.Add(tune);
        var setting = new TuneSetting { TuneId = tune.TuneId, Key = "Gmaj", AbcText = "X:1\nT:The Kesh\nK:Gmaj\nG3|" };
        _db.TuneSettings.Add(setting);
        _db.TuneSettingVotes.Add(new TuneSettingVote { TuneSettingId = setting.TuneSettingId, UserId = user.UserId, Value = 1 });
        await _db.SaveChangesAsync();

        Assert.Equal(new[] { "first-setting" }, await _service.CheckContributionBadgesAsync(user.UserId));
        Assert.Equal(new[] { "first-vote" }, await _service.CheckVoteBadgesAsync(user.UserId));
        Assert.Equal(new[] { "ear-first" }, await _service.CheckEarTrainingBadgesAsync(user.UserId));

        // Verify total bonus points: sets-10 (50) + friends-5 (25) = 75
        var milestonePoints = await _db.PointsTransactions
            .Where(t => t.UserId == user.UserId && t.Reason == PointsReason.BadgeMilestone)
            .SumAsync(t => t.Points);
        Assert.Equal(75, milestonePoints);
    }
}
