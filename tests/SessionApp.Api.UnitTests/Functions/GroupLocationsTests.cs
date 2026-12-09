extern alias publicapi;

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SessionApp.Api.Data;
using SessionApp.Api.Functions;
using SessionApp.Api.Models;
using SessionApp.Api.Services;
using SessionApp.Api.TestSupport;
using Xunit;
using LocationsGet = publicapi::SessionApp.Api.Functions.Groups.Locations.Get;

namespace SessionApp.Api.UnitTests.Functions;

public class GroupLocationsTests
{
    private static AppDbContext CreateDb()
    {
        var connection = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=:memory:");
        connection.Open();
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
        db.Database.EnsureCreated();
        return db;
    }

    private static Group AddGroup(AppDbContext db, string name, string? country, string? region, string? city, bool isPrivate = false)
    {
        var group = new Group { Name = name, Description = "", CountryCode = country, Region = region, City = city, IsPrivate = isPrivate };
        db.Groups.Add(group);
        return group;
    }

    [Fact]
    public async Task GetGroupLocations_BuildsTheTreeFromPublicGroupsOnly()
    {
        using var db = CreateDb();
        AddGroup(db, "A", "US", "Oregon", "Portland");
        AddGroup(db, "Secret", "US", "Oregon", "Portland", isPrivate: true);
        AddGroup(db, "B", "IE", null, "Galway");
        await db.SaveChangesAsync();

        var result = await new LocationsGet(db).GetGroupLocations(TestRequest.Anonymous());
        var tree = Assert.IsType<List<LocationCountryDto>>(Assert.IsType<OkObjectResult>(result).Value);

        Assert.Equal(2, tree.Count);
        Assert.Equal(1, tree.Single(c => c.CountryCode == "US").Count);
    }

    [Fact]
    public async Task GetGroupsByLocation_FiltersBySlugs_WithMemberCounts()
    {
        using var db = CreateDb();
        var portland = AddGroup(db, "Portland Trad", "US", "Oregon", "Portland");
        AddGroup(db, "Portland Maine", "US", "Maine", "Portland");
        AddGroup(db, "Hidden", "US", "Oregon", "Portland", isPrivate: true);
        foreach (var status in new[] { GroupMembershipStatus.Active, GroupMembershipStatus.Pending })
        {
            var user = new User { DisplayName = status.ToString(), Email = $"{status}@example.com" };
            db.Users.Add(user);
            db.GroupMemberships.Add(new GroupMembership { GroupId = portland.GroupId, UserId = user.UserId, Status = status });
        }
        await db.SaveChangesAsync();

        var handler = new LocationsGet(db);
        var oregon = await Groups(handler, new() { ["country"] = "US", ["region"] = "oregon", ["city"] = "portland" });
        var dto = Assert.Single(oregon);
        Assert.Equal(("Portland Trad", 1, "US", "Oregon"), (dto.Name, dto.MemberCount, dto.CountryCode, dto.Region));

        Assert.Equal(2, (await Groups(handler, new() { ["country"] = "us" })).Count);
        Assert.Equal(2, (await Groups(handler, new() { ["country"] = "us", ["city"] = "portland" })).Count);
        AddGroup(db, "No Region", "US", null, "Portland");
        await db.SaveChangesAsync();
        var regionless = await Groups(handler, new() { ["country"] = "us", ["city"] = "portland", ["regionless"] = "true" });
        Assert.Equal("No Region", Assert.Single(regionless).Name);
        Assert.IsType<BadRequestObjectResult>(await handler.GetGroupsByLocation(TestRequest.Anonymous()));
    }

    private static async Task<List<GroupDto>> Groups(LocationsGet handler, Dictionary<string, string> query)
    {
        var result = await handler.GetGroupsByLocation(TestRequest.Anonymous(query: query));
        return Assert.IsType<List<GroupDto>>(Assert.IsType<OkObjectResult>(result).Value);
    }
}
