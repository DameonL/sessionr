using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Azure.Functions.Worker;
using Microsoft.EntityFrameworkCore;
using SessionApp.Api.Data;
using SessionApp.Api.Models;
using SessionApp.Api.Services;

namespace SessionApp.Api.Functions.Groups.Locations;

/// <summary>
/// Data for the /sessions location landing pages. Both routes sit under /api/groups, so the
/// Cloudflare purge every group write already issues (prefix "/api/groups") covers them.
/// </summary>
public class Get(AppDbContext db)
{
    /// <summary>GET /api/groups/locations — country → region → city tree of public groups, with counts.</summary>
    [Function("GetGroupLocations")]
    public async Task<IActionResult> GetGroupLocations(
        [HttpTrigger(AuthorizationLevel.Anonymous, "get", Route = "groups/locations")] HttpRequest req)
    {
        return new OkObjectResult(GroupLocation.BuildTree(await LoadPublicGroupsAsync()));
    }

    /// <summary>
    /// GET /api/groups/by-location?country=us&amp;region=oregon&amp;city=portland — public groups in a
    /// location. <c>country</c> is required; region and city narrow it. Slugs, as the tree returns them.
    /// <c>regionless=true</c> keeps only groups that gave no region (the /sessions/{country}/{city} pages).
    /// </summary>
    [Function("GetGroupsByLocation")]
    public async Task<IActionResult> GetGroupsByLocation(
        [HttpTrigger(AuthorizationLevel.Anonymous, "get", Route = "groups/by-location")] HttpRequest req)
    {
        var country = Normalize(req.Query["country"]);
        if (country is null)
        {
            return new BadRequestObjectResult("country is required.");
        }
        var region = Normalize(req.Query["region"]);
        var city = Normalize(req.Query["city"]);
        var regionless = string.Equals(req.Query["regionless"], "true", StringComparison.OrdinalIgnoreCase);

        var groups = (await LoadPublicGroupsAsync())
            .Where(g => GroupLocation.Matches(g, country, region, city))
            .Where(g => !regionless || GroupLocation.Slug(g.Region) is null)
            .OrderBy(g => g.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var groupIds = groups.Select(g => g.GroupId).ToList();
        var activeCounts = groupIds.Count == 0
            ? new Dictionary<Guid, int>()
            : (await db.GroupMemberships
                    .AsNoTracking()
                    .Where(m => groupIds.Contains(m.GroupId))
                    .ToListAsync())
                .Where(m => m.Status == GroupMembershipStatus.Active)
                .GroupBy(m => m.GroupId)
                .ToDictionary(g => g.Key, g => g.Count());

        return new OkObjectResult(groups.Select(g => new GroupDto(
            g.GroupId,
            g.Name,
            g.Description,
            g.City,
            activeCounts.TryGetValue(g.GroupId, out var count) ? count : 0,
            IsMember: false,
            IsPrivate: false,
            IsPending: false,
            g.CountryCode,
            g.Region)).ToList());
    }

    // Whole entities rather than a projection: legacy documents predate CountryCode/Region, and
    // materializing lets missing properties fall back to null (see the Cosmos modeling notes).
    // Session groups number in the hundreds, so loading the public ones is cheap.
    private Task<List<Group>> LoadPublicGroupsAsync() =>
        db.Groups.AsNoTracking().Where(g => !g.IsPrivate).ToListAsync();

    private static string? Normalize(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim().ToLowerInvariant();
}
