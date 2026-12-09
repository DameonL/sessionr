extern alias publicapi;

using System;
using System.Linq;
using System.Threading.Tasks;
using System.Xml.Linq;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SessionApp.Api.Data;
using SessionApp.Api.Models;
using SessionApp.Api.Services;
using SessionApp.Api.TestSupport;
using Xunit;
using SitemapGet = publicapi::SessionApp.Api.Functions.Sitemap.Get;

namespace SessionApp.Api.UnitTests.Functions;

public class SitemapTests
{
    private static AppDbContext CreateInMemoryDb()
    {
        var connection = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=:memory:");
        connection.Open();
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite(connection)
            .Options;
        var db = new AppDbContext(options);
        db.Database.EnsureCreated();
        return db;
    }

    private static SitemapGet NewHandler(AppDbContext db)
    {
        // The tune index reads through its own scopes; point them at the same in-memory database.
        var connection = (Microsoft.Data.Sqlite.SqliteConnection)db.Database.GetDbConnection();
        var services = new ServiceCollection();
        services.AddDbContext<AppDbContext>(options => options.UseSqlite(connection));
        var provider = services.BuildServiceProvider();
        return new SitemapGet(db, new TuneLibraryIndex(provider.GetRequiredService<IServiceScopeFactory>()));
    }

    private static HttpRequest CreateGetRequest() => new DefaultHttpContext().Request;

    [Fact]
    public async Task GetSitemapIndex_ReturnsValidSitemapIndexXml()
    {
        using var db = CreateInMemoryDb();
        var handler = NewHandler(db);

        var result = await handler.GetSitemapIndex(CreateGetRequest());
        var content = Assert.IsType<ContentResult>(result);
        Assert.Equal("application/xml; charset=utf-8", content.ContentType);

        var doc = XDocument.Parse(content.Content!);
        XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
        var locs = doc.Descendants(ns + "loc");
        Assert.Contains(locs, x => x.Value == "https://sessionr.org/sitemap-static.xml");
        Assert.Contains(locs, x => x.Value == "https://sessionr.org/sitemap-tunes.xml");
        Assert.Contains(locs, x => x.Value == "https://sessionr.org/sitemap-groups.xml");
        Assert.Contains(locs, x => x.Value == "https://sessionr.org/sitemap-sets.xml");
        Assert.DoesNotContain(locs, x => x.Value.Contains("profile"));
    }

    [Fact]
    public async Task GetTunesSitemap_IncludesTunes()
    {
        using var db = CreateInMemoryDb();
        var tuneId = Guid.NewGuid();
        db.Tunes.Add(new Tune
        {
            TuneId = tuneId,
            Title = "Cooley's Reel",
            TuneType = TuneType.Reel,
            Key = "Edor",
            MasterAbcText = "X:1\nT:Cooley's Reel\nR:reel\nK:Edor\nEBBA|",
        });
        await db.SaveChangesAsync();

        var handler = NewHandler(db);
        var result = await handler.GetTunesSitemap(CreateGetRequest());
        var content = Assert.IsType<ContentResult>(result);
        var doc = XDocument.Parse(content.Content!);
        XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
        var locs = doc.Descendants(ns + "loc");
        Assert.Single(locs, x => x.Value == $"https://sessionr.org/tunes/{tuneId}");
    }

    [Fact]
    public async Task GetGroupsSitemap_ExcludesPrivateGroups()
    {
        using var db = CreateInMemoryDb();
        var publicGroupId = Guid.NewGuid();
        var privateGroupId = Guid.NewGuid();
        db.Groups.AddRange(
            new Group { GroupId = publicGroupId, Name = "Public Session", IsPrivate = false },
            new Group { GroupId = privateGroupId, Name = "Secret Session", IsPrivate = true }
        );
        await db.SaveChangesAsync();

        var handler = NewHandler(db);
        var result = await handler.GetGroupsSitemap(CreateGetRequest());
        var content = Assert.IsType<ContentResult>(result);
        var doc = XDocument.Parse(content.Content!);
        XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
        var locs = doc.Descendants(ns + "loc");
        Assert.Contains(locs, x => x.Value == $"https://sessionr.org/group/{publicGroupId}");
        Assert.DoesNotContain(locs, x => x.Value == $"https://sessionr.org/group/{privateGroupId}");
    }

    [Fact]
    public async Task GetSetsSitemap_IncludesPublicOwnerSets_ExcludesPrivateOwnersAndProfiles()
    {
        using var db = CreateInMemoryDb();
        var publicUserId = Guid.NewGuid();
        var privateUserId = Guid.NewGuid();
        var publicSetId = Guid.NewGuid();
        var privateSetId = Guid.NewGuid();

        db.Users.AddRange(
            new User { UserId = publicUserId, DisplayName = "Public Player", Email = "pub@example.com", Username = "pubplayer", IsProfilePrivate = false },
            new User { UserId = privateUserId, DisplayName = "Private Player", Email = "priv@example.com", Username = "privplayer", IsProfilePrivate = true }
        );
        db.Sets.AddRange(
            new Set { SetId = publicSetId, UserId = publicUserId, Title = "Jig Set" },
            new Set { SetId = privateSetId, UserId = privateUserId, Title = "Hidden Set" }
        );
        await db.SaveChangesAsync();

        var handler = NewHandler(db);
        var result = await handler.GetSetsSitemap(CreateGetRequest());
        var content = Assert.IsType<ContentResult>(result);
        var doc = XDocument.Parse(content.Content!);
        XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
        var locs = doc.Descendants(ns + "loc");
        Assert.Contains(locs, x => x.Value == $"https://sessionr.org/set/{publicSetId}");
        Assert.DoesNotContain(locs, x => x.Value == $"https://sessionr.org/set/{privateSetId}");
        Assert.DoesNotContain(locs, x => x.Value.Contains("/profile/"));
    }

    [Fact]
    public async Task GetSitemapIndex_SplitsTunesAcrossPagesWhenAbovePageLimit()
    {
        using var db = CreateInMemoryDb();
        db.LibraryStats.Add(new LibraryStats { TuneCount = 5001 });
        await db.SaveChangesAsync();

        var handler = NewHandler(db);
        var result = await handler.GetSitemapIndex(CreateGetRequest());
        var content = Assert.IsType<ContentResult>(result);
        var doc = XDocument.Parse(content.Content!);
        XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
        var locs = doc.Descendants(ns + "loc").Select(x => x.Value).ToList();

        Assert.Contains("https://sessionr.org/sitemap-tunes.xml?page=1", locs);
        Assert.Contains("https://sessionr.org/sitemap-tunes.xml?page=2", locs);
    }

    [Fact]
    public async Task GetTunesSitemap_PaginatesAtFiveThousandEntries()
    {
        using var db = CreateInMemoryDb();
        for (var i = 0; i < 5001; i++)
        {
            db.Tunes.Add(new Tune
            {
                Title = $"Tune {i}",
                TuneType = TuneType.Reel,
                Key = "D",
                MasterAbcText = "K:D\nDEFG|",
                CreatedAt = DateTime.MinValue,
            });
        }
        await db.SaveChangesAsync();

        var handler = NewHandler(db);
        var page1 = Assert.IsType<ContentResult>(await handler.GetTunesSitemap(TestRequest.Anonymous()));
        var page2Req = TestRequest.Anonymous(query: new System.Collections.Generic.Dictionary<string, string> { ["page"] = "2" });
        var page2 = Assert.IsType<ContentResult>(await handler.GetTunesSitemap(page2Req));

        XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
        var doc1 = XDocument.Parse(page1.Content!);
        var doc2 = XDocument.Parse(page2.Content!);

        // Page 1 also carries the type/key hub URLs; the 5,000 cap applies to tune pages.
        Assert.Equal(5000, doc1.Descendants(ns + "loc").Count(l => !l.Value.Contains("/tunes/type/")));
        Assert.Single(doc2.Descendants(ns + "url"));
        Assert.Empty(doc2.Descendants(ns + "lastmod"));
    }

    [Fact]
    public async Task GetTunesSitemap_FirstPageListsTypeHubsAndOnlyWellStockedKeyHubs()
    {
        using var db = CreateInMemoryDb();
        for (var i = 0; i < SitemapGet.MinKeyHubTunes; i++)
        {
            // Mixed spellings of one key must pool into a single hub.
            db.Tunes.Add(new Tune { Title = $"Reel {i}", TuneType = TuneType.Reel, Key = i % 2 == 0 ? "Em" : "Emin", MasterAbcText = "K:Em\nE|" });
        }
        db.Tunes.Add(new Tune { Title = "Lone Jig", TuneType = TuneType.Jig, Key = "D", MasterAbcText = "K:D\nD|" });
        db.Tunes.Add(new Tune { Title = "Odd One", TuneType = TuneType.Other, Key = "D", MasterAbcText = "K:D\nD|" });
        await db.SaveChangesAsync();

        XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
        var handler = NewHandler(db);
        var page1 = XDocument.Parse(Assert.IsType<ContentResult>(await handler.GetTunesSitemap(CreateGetRequest())).Content!)
            .Descendants(ns + "loc").Select(x => x.Value).ToList();

        Assert.Contains("https://sessionr.org/tunes/type/reels", page1);
        Assert.Contains("https://sessionr.org/tunes/type/reels/e-minor", page1);
        Assert.Contains("https://sessionr.org/tunes/type/jigs", page1);
        Assert.DoesNotContain("https://sessionr.org/tunes/type/jigs/d-major", page1);
        Assert.DoesNotContain(page1, loc => loc.Contains("/type/other"));

        var req = new DefaultHttpContext().Request;
        req.QueryString = new QueryString("?page=2");
        var page2 = XDocument.Parse(Assert.IsType<ContentResult>(await handler.GetTunesSitemap(req)).Content!)
            .Descendants(ns + "loc").Select(x => x.Value).ToList();
        Assert.DoesNotContain(page2, loc => loc.Contains("/tunes/type/"));
    }

    [Fact]
    public async Task GetGroupsSitemap_ListsLocationPagesForPublicGroupsOnly()
    {
        using var db = CreateInMemoryDb();
        db.Groups.Add(new Group { Name = "Open", Description = "", CountryCode = "US", Region = "Oregon", City = "Portland" });
        db.Groups.Add(new Group { Name = "Closed", Description = "", CountryCode = "FR", City = "Paris", IsPrivate = true });
        db.Groups.Add(new Group { Name = "No Country", Description = "", City = "Somewhere" });
        await db.SaveChangesAsync();

        XNamespace ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
        var locs = XDocument.Parse(Assert.IsType<ContentResult>(await NewHandler(db).GetGroupsSitemap(CreateGetRequest())).Content!)
            .Descendants(ns + "loc").Select(x => x.Value).ToList();

        Assert.Contains("https://sessionr.org/sessions", locs);
        Assert.Contains("https://sessionr.org/sessions/us", locs);
        Assert.Contains("https://sessionr.org/sessions/us/oregon", locs);
        Assert.Contains("https://sessionr.org/sessions/us/oregon/portland", locs);
        Assert.DoesNotContain(locs, l => l.Contains("/sessions/fr") || l.Contains("somewhere"));
    }
}
