using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SessionApp.Api.Data;
using SessionApp.Api.Models;

namespace SessionApp.Api.Services;

/// <summary>
/// Central entry point for awarding gamification points and evaluating badge thresholds.
/// Every gamified action should call into GamificationService rather than writing to
/// PointsTransactions/UserBadges directly, so badge logic lives in one place instead of
/// scattered across endpoints. The badge catalog itself is static — no admin UI or database
/// table, just code, so adding a badge is a code change, not a migration.
/// </summary>
public class GamificationService(AppDbContext db)
{
    private static readonly Dictionary<PointsReason, int> PointsByReason = new()
    {
        [PointsReason.PracticeLogged] = 5,
        [PointsReason.IntervalRound] = 5,
    };

    private const int Streak7BonusPoints = 25;
    private const int Streak30BonusPoints = 100;
    private const int Streak100BonusPoints = 300;
    private const int Streak365BonusPoints = 1000;

    private const int ActiveTunesForFirstBadge = 5;
    private const int ActiveTunesForSecondBadge = 20;
    private const int ActiveTunesForThirdBadge = 50;
    private const int ActiveTunesForFourthBadge = 100;
    private const int Active50BonusPoints = 50;
    private const int Active100BonusPoints = 150;

    private const int MultiRhythmThreshold = 4;
    private const int KeyExplorerThreshold = 5;
    private const int BreadthBadgeBonusPoints = 25;

    private const int PracticeLogsFirstMilestone = 50;
    private const int PracticeLogsSecondMilestone = 250;
    private const int Practice50BonusPoints = 50;
    private const int Practice250BonusPoints = 200;

    private const int SetsSecondMilestone = 10;
    private const int Sets10BonusPoints = 50;

    private const int FriendsSecondMilestone = 5;
    private const int Friends5BonusPoints = 25;

    /// <summary>Interval rounds that score points per local day; later rounds are recorded at 0.
    /// Matches a round to one tune's practice log, and keeps the drill from being farmed.</summary>
    public const int IntervalRoundsScoredPerDay = 3;
    /// <summary>The shortest round the trainer offers; anything shorter isn't a round.</summary>
    public const int IntervalRoundMinQuestions = 5;
    /// <summary>A perfect round only counts at this length, so five lucky guesses don't earn it.</summary>
    private const int IntervalPerfectMinQuestions = 10;
    private static readonly int[] IntervalRoundMilestones = [10, 50, 200];

    /// <summary>Human-readable label for a badge key, for display in feeds/notifications. Badge labels live
    /// only in code (there is no badge table), so this is the single source of truth for them.</summary>
    public static string BadgeLabel(string badgeKey) => badgeKey switch
    {
        "first-practice" => "First Practice",
        "active-5" => "5 Active Tunes",
        "active-20" => "20 Active Tunes",
        "active-50" => "50 Active Tunes",
        "active-100" => "100 Active Tunes",
        "multi-rhythm" => "All-Rounder",
        "key-explorer" => "Key Explorer",
        "custom-setting" => "Personal Touch",
        "practice-50" => "50 Practice Sessions",
        "practice-250" => "250 Practice Sessions",
        "rust-buster" => "Rust Buster",
        "first-set" => "Set Builder",
        "sets-10" => "10 Medley Sets",
        "first-group" => "Joined the Circle",
        "first-rsvp" => "See You There",
        "first-friend" => "Session Buddy",
        "friends-5" => "5 Session Friends",
        "first-setting" => "Tune Scribe",
        "first-vote" => "Taste Maker",
        "ear-first" => "Learned by Ear",
        "streak-7" => "7-Day Streak",
        "streak-30" => "30-Day Streak",
        "streak-100" => "100-Day Streak",
        "streak-365" => "365-Day Streak",
        "interval-first" => "First Interval Round",
        "interval-perfect" => "Perfect Interval Round",
        "interval-perfect-play" => "Perfect Round by Ear",
        "interval-rounds-10" => "10 Interval Rounds",
        "interval-rounds-50" => "50 Interval Rounds",
        "interval-rounds-200" => "200 Interval Rounds",
        _ => badgeKey,
    };

    /// <summary>True if the badge key is a streak milestone (e.g. "streak-30"), yielding the day count.</summary>
    public static bool TryGetStreakDays(string badgeKey, out int days)
    {
        days = 0;
        return badgeKey.StartsWith("streak-", StringComparison.Ordinal)
            && int.TryParse(badgeKey.AsSpan(7), out days);
    }

    /// <summary>
    /// Awards points for a qualifying action, unless the same (user, reason, sourceId) has
    /// already been awarded — the idempotency guard against double-clicks/retried requests.
    /// Returns the keys of any badges newly earned as a result.
    /// </summary>
    public async Task<IReadOnlyList<string>> AwardPointsAsync(
        Guid userId,
        PointsReason reason,
        string sourceId,
        User? user = null,
        bool saveImmediately = true,
        PracticeContext? practiceContext = null)
    {
        var existingTransactions = await db.PointsTransactions
            .AsNoTracking()
            .Where(t => t.UserId == userId && t.SourceId == sourceId)
            .ToListAsync();
        var alreadyAwarded = existingTransactions.Any(t => t.Reason == reason);
        if (alreadyAwarded)
        {
            return Array.Empty<string>();
        }

        db.PointsTransactions.Add(new PointsTransaction
        {
            UserId = userId,
            Points = PointsByReason[reason],
            Reason = reason,
            SourceId = sourceId,
        });

        var newBadges = await EvaluateBadgesAsync(userId, user, saveImmediately: false, practiceContext);

        if (saveImmediately)
        {
            await db.SaveChangesAsync();
        }

        return newBadges;
    }

    /// <summary>
    /// Records one finished interval-training round: 5 points for each of the day's first
    /// IntervalRoundsScoredPerDay rounds, 0 after that, plus any interval badges it earns.
    /// </summary>
    public async Task<IntervalRoundResult> RecordIntervalRoundAsync(
        Guid userId, Guid roundId, int questionCount, int correctCount, bool answeredByPlaying, DateTime localToday)
    {
        var roundSuffix = $":{roundId}";
        var alreadyRecorded = await db.PointsTransactions
            .AsNoTracking()
            .Where(t => t.UserId == userId && t.Reason == PointsReason.IntervalRound && t.SourceId!.EndsWith(roundSuffix))
            .Select(t => t.SourceId)
            .FirstOrDefaultAsync();
        if (alreadyRecorded != null)
        {
            return new IntervalRoundResult(0, false, Array.Empty<string>());
        }

        var todayPrefix = $"interval:{localToday:yyyy-MM-dd}:";
        var scoredToday = (await db.PointsTransactions
            .AsNoTracking()
            .Where(t => t.UserId == userId && t.Reason == PointsReason.IntervalRound && t.SourceId!.StartsWith(todayPrefix))
            .Select(t => t.SourceId)
            .Take(IntervalRoundsScoredPerDay)
            .ToListAsync())
            .Count;
        var capReached = scoredToday >= IntervalRoundsScoredPerDay;
        var points = capReached ? 0 : PointsByReason[PointsReason.IntervalRound];

        db.PointsTransactions.Add(new PointsTransaction
        {
            UserId = userId,
            Points = points,
            Reason = PointsReason.IntervalRound,
            SourceId = $"{todayPrefix}{roundId}",
        });

        var user = await db.Users.SingleAsync(u => u.UserId == userId);
        user.IntervalRoundsCompleted++;

        var earnedKeys = await LoadEarnedKeysAsync(userId);
        var newlyEarned = new List<string>();
        void Award(string key)
        {
            if (!earnedKeys.Add(key)) return;
            db.UserBadges.Add(new UserBadge { UserId = userId, BadgeKey = key });
            newlyEarned.Add(key);
        }

        Award("interval-first");
        var perfect = questionCount >= IntervalPerfectMinQuestions && correctCount == questionCount;
        if (perfect) Award("interval-perfect");
        if (perfect && answeredByPlaying) Award("interval-perfect-play");

        foreach (var milestone in IntervalRoundMilestones)
        {
            if (user.IntervalRoundsCompleted >= milestone) Award($"interval-rounds-{milestone}");
        }

        await db.SaveChangesAsync();
        return new IntervalRoundResult(points, capReached, newlyEarned);
    }

    /// <summary>
    /// Re-evaluates repertoire/streak badge thresholds without an accompanying points award —
    /// for state changes that can newly qualify a badge on their own (e.g. a tune's status
    /// flipping to Active or saving a custom ABC setting).
    /// </summary>
    public async Task<IReadOnlyList<string>> CheckBadgesAsync(Guid userId) =>
        await EvaluateBadgesAsync(userId, user: null, saveImmediately: true, practiceContext: null);

    /// <summary>Evaluates set-building badges (`first-set`, `sets-10`).</summary>
    public async Task<IReadOnlyList<string>> CheckSetBadgesAsync(Guid userId)
    {
        var earnedKeys = await LoadEarnedKeysAsync(userId);
        if (earnedKeys.Contains("first-set") && earnedKeys.Contains("sets-10"))
            return Array.Empty<string>();

        var setCount = (await db.Sets
            .AsNoTracking()
            .Where(s => s.UserId == userId)
            .Select(s => s.SetId)
            .Take(SetsSecondMilestone)
            .ToListAsync())
            .Count;

        var newlyEarned = new List<string>();
        if (setCount >= 1) AwardDirect(userId, earnedKeys, newlyEarned, "first-set");
        if (setCount >= SetsSecondMilestone) AwardDirect(userId, earnedKeys, newlyEarned, "sets-10", Sets10BonusPoints);

        return await PersistDirectAwardsAsync(newlyEarned);
    }

    /// <summary>Evaluates group membership badge (`first-group`).</summary>
    public async Task<IReadOnlyList<string>> CheckGroupBadgesAsync(Guid userId)
    {
        var earnedKeys = await LoadEarnedKeysAsync(userId);
        if (earnedKeys.Contains("first-group")) return Array.Empty<string>();

        var hasActiveGroup = await db.GroupMemberships
            .AsNoTracking()
            .Where(m => m.UserId == userId && m.Status == GroupMembershipStatus.Active)
            .Select(m => m.GroupMembershipId)
            .FirstOrDefaultAsync() != Guid.Empty;

        var newlyEarned = new List<string>();
        if (hasActiveGroup) AwardDirect(userId, earnedKeys, newlyEarned, "first-group");

        return await PersistDirectAwardsAsync(newlyEarned);
    }

    /// <summary>Evaluates session RSVP badge (`first-rsvp`).</summary>
    public async Task<IReadOnlyList<string>> CheckRsvpBadgesAsync(Guid userId)
    {
        var earnedKeys = await LoadEarnedKeysAsync(userId);
        if (earnedKeys.Contains("first-rsvp")) return Array.Empty<string>();

        var hasGoingRsvp = await db.SessionRsvps
            .AsNoTracking()
            .Where(r => r.UserId == userId && r.Status == RsvpStatus.Going)
            .Select(r => r.SessionRsvpId)
            .FirstOrDefaultAsync() != Guid.Empty;

        var newlyEarned = new List<string>();
        if (hasGoingRsvp) AwardDirect(userId, earnedKeys, newlyEarned, "first-rsvp");

        return await PersistDirectAwardsAsync(newlyEarned);
    }

    /// <summary>Evaluates friend connection badges (`first-friend`, `friends-5`).</summary>
    public async Task<IReadOnlyList<string>> CheckFriendBadgesAsync(Guid userId)
    {
        var earnedKeys = await LoadEarnedKeysAsync(userId);
        if (earnedKeys.Contains("first-friend") && earnedKeys.Contains("friends-5"))
            return Array.Empty<string>();

        var acceptedCount = (await db.Friendships
            .AsNoTracking()
            .Where(f => (f.RequesterId == userId || f.ReceiverId == userId) && f.Status == FriendshipStatus.Accepted)
            .Select(f => f.FriendshipId)
            .Take(FriendsSecondMilestone)
            .ToListAsync())
            .Count;

        var newlyEarned = new List<string>();
        if (acceptedCount >= 1) AwardDirect(userId, earnedKeys, newlyEarned, "first-friend");
        if (acceptedCount >= FriendsSecondMilestone) AwardDirect(userId, earnedKeys, newlyEarned, "friends-5", Friends5BonusPoints);

        return await PersistDirectAwardsAsync(newlyEarned);
    }

    /// <summary>Evaluates community ABC setting contribution badge (`first-setting`).</summary>
    public async Task<IReadOnlyList<string>> CheckContributionBadgesAsync(Guid userId)
    {
        var earnedKeys = await LoadEarnedKeysAsync(userId);
        if (earnedKeys.Contains("first-setting")) return Array.Empty<string>();

        var newlyEarned = new List<string>();
        AwardDirect(userId, earnedKeys, newlyEarned, "first-setting");

        return await PersistDirectAwardsAsync(newlyEarned);
    }

    /// <summary>Evaluates community setting vote badge (`first-vote`).</summary>
    public async Task<IReadOnlyList<string>> CheckVoteBadgesAsync(Guid userId)
    {
        var earnedKeys = await LoadEarnedKeysAsync(userId);
        if (earnedKeys.Contains("first-vote")) return Array.Empty<string>();

        var hasVote = await db.TuneSettingVotes
            .AsNoTracking()
            .Where(v => v.UserId == userId)
            .Select(v => v.TuneSettingVoteId)
            .FirstOrDefaultAsync() != Guid.Empty;

        var newlyEarned = new List<string>();
        if (hasVote) AwardDirect(userId, earnedKeys, newlyEarned, "first-vote");

        return await PersistDirectAwardsAsync(newlyEarned);
    }

    /// <summary>Evaluates ear-training completion badge (`ear-first`).</summary>
    public async Task<IReadOnlyList<string>> CheckEarTrainingBadgesAsync(Guid userId)
    {
        var earnedKeys = await LoadEarnedKeysAsync(userId);
        if (earnedKeys.Contains("ear-first")) return Array.Empty<string>();

        var newlyEarned = new List<string>();
        AwardDirect(userId, earnedKeys, newlyEarned, "ear-first");

        return await PersistDirectAwardsAsync(newlyEarned);
    }

    private async Task<HashSet<string>> LoadEarnedKeysAsync(Guid userId) =>
        (await db.UserBadges
            .AsNoTracking()
            .Where(b => b.UserId == userId)
            .Select(b => b.BadgeKey)
            .ToListAsync())
            .ToHashSet();

    private void AwardDirect(
        Guid userId,
        HashSet<string> earnedKeys,
        List<string> newlyEarned,
        string key,
        int bonusPoints = 0,
        PointsReason bonusReason = PointsReason.BadgeMilestone)
    {
        if (!earnedKeys.Add(key)) return;
        db.UserBadges.Add(new UserBadge { UserId = userId, BadgeKey = key });
        if (bonusPoints > 0)
        {
            db.PointsTransactions.Add(new PointsTransaction
            {
                UserId = userId,
                Points = bonusPoints,
                Reason = bonusReason,
                SourceId = key,
            });
        }
        newlyEarned.Add(key);
    }

    private async Task<IReadOnlyList<string>> PersistDirectAwardsAsync(List<string> newlyEarned)
    {
        if (newlyEarned.Count > 0)
        {
            await db.SaveChangesAsync();
        }
        return newlyEarned;
    }

    private async Task<IReadOnlyList<string>> EvaluateBadgesAsync(
        Guid userId,
        User? user,
        bool saveImmediately,
        PracticeContext? practiceContext)
    {
        var earnedKeys = await LoadEarnedKeysAsync(userId);
        var newlyEarned = new List<string>();

        void Award(string key, int bonusPoints = 0, PointsReason bonusReason = PointsReason.BadgeMilestone) =>
            AwardDirect(userId, earnedKeys, newlyEarned, key, bonusPoints, bonusReason);

        user ??= await db.Users.SingleAsync(u => u.UserId == userId);
        var effectiveStreak = PracticeStreakCalculator.EffectiveStreak(user.CurrentStreak, user.StreakAnchorDate, DateTime.UtcNow);

        if (effectiveStreak > 0)
        {
            Award("first-practice");
            if (effectiveStreak >= 7) Award("streak-7", Streak7BonusPoints, PointsReason.StreakMilestone);
            if (effectiveStreak >= 30) Award("streak-30", Streak30BonusPoints, PointsReason.StreakMilestone);
            if (effectiveStreak >= 100) Award("streak-100", Streak100BonusPoints, PointsReason.StreakMilestone);
            if (effectiveStreak >= 365) Award("streak-365", Streak365BonusPoints, PointsReason.StreakMilestone);
        }

        if (practiceContext is not null)
        {
            if (practiceContext.TotalPracticeCount >= PracticeLogsFirstMilestone)
                Award("practice-50", Practice50BonusPoints);
            if (practiceContext.TotalPracticeCount >= PracticeLogsSecondMilestone)
                Award("practice-250", Practice250BonusPoints);
            if (practiceContext.PracticedRustyTune)
                Award("rust-buster");
        }

        var userTunes = await db.UserTunes.AsNoTracking().Where(ut => ut.UserId == userId).ToListAsync();
        var activeTunes = userTunes.Where(ut => ut.Status == TuneStatus.Active).ToList();
        var activeCount = activeTunes.Count;

        if (activeCount >= ActiveTunesForFirstBadge) Award("active-5");
        if (activeCount >= ActiveTunesForSecondBadge) Award("active-20");
        if (activeCount >= ActiveTunesForThirdBadge) Award("active-50", Active50BonusPoints);
        if (activeCount >= ActiveTunesForFourthBadge) Award("active-100", Active100BonusPoints);

        if (!earnedKeys.Contains("custom-setting") &&
            userTunes.Any(ut => !string.IsNullOrWhiteSpace(ut.CustomAbcText)))
        {
            Award("custom-setting");
        }

        // Only query Tune metadata when either breadth badge is still unearned and enough active tunes exist.
        if (activeCount >= MultiRhythmThreshold &&
            (!earnedKeys.Contains("multi-rhythm") || !earnedKeys.Contains("key-explorer")))
        {
            var activeTuneIds = activeTunes.Select(ut => ut.TuneId).Distinct().ToList();
            var tuneMeta = await db.Tunes
                .AsNoTracking()
                .Where(t => activeTuneIds.Contains(t.TuneId))
                .Select(t => new { t.TuneType, t.Key })
                .ToListAsync();

            var distinctTypes = tuneMeta.Select(t => t.TuneType).Distinct().Count();
            if (distinctTypes >= MultiRhythmThreshold)
                Award("multi-rhythm", BreadthBadgeBonusPoints);

            var distinctKeys = tuneMeta
                .Select(t => (t.Key ?? string.Empty).Trim().ToLowerInvariant())
                .Where(k => k.Length > 0)
                .Distinct()
                .Count();
            if (distinctKeys >= KeyExplorerThreshold)
                Award("key-explorer", BreadthBadgeBonusPoints);
        }

        if (saveImmediately && db.ChangeTracker.HasChanges())
        {
            await db.SaveChangesAsync();
        }
        return newlyEarned;
    }
}

/// <summary>Extra practice-log facts already known by the caller so EvaluateBadgesAsync avoids duplicate queries.</summary>
public record PracticeContext(int TotalPracticeCount, bool PracticedRustyTune);

/// <summary>What recording an interval round produced; see GamificationService.RecordIntervalRoundAsync.</summary>
public record IntervalRoundResult(int PointsAwarded, bool DailyCapReached, IReadOnlyList<string> NewBadges);
