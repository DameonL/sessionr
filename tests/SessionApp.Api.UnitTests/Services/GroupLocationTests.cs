using System.Linq;
using SessionApp.Api.Models;
using SessionApp.Api.Services;
using Xunit;

namespace SessionApp.Api.UnitTests.Services;

public class GroupLocationTests
{
    private static Group G(string? country, string? region, string? city, string name = "g") =>
        new() { Name = name, CountryCode = country, Region = region, City = city };

    // Same vectors as frontend/src/seo/locations.test.ts: both sides must agree on every slug.
    [Theory]
    [InlineData("Portland", "portland")]
    [InlineData("  New York City ", "new-york-city")]
    [InlineData("São Paulo", "sao-paulo")]
    [InlineData("Dún Laoghaire", "dun-laoghaire")]
    [InlineData("St. John's", "st-john-s")]
    [InlineData("County Clare", "county-clare")]
    [InlineData("Zürich", "zurich")]
    public void Slug_IsLowerKebabWithoutDiacritics(string value, string expected)
    {
        Assert.Equal(expected, GroupLocation.Slug(value));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("   ")]
    [InlineData("---")]
    public void Slug_IsNullWhenNothingUsableRemains(string? value)
    {
        Assert.Null(GroupLocation.Slug(value));
    }

    [Theory]
    [InlineData(null, true, null)]
    [InlineData("", true, null)]
    [InlineData("ie", true, "IE")]
    [InlineData(" US ", true, "US")]
    [InlineData("USA", false, null)]
    [InlineData("1E", false, null)]
    public void TryNormalizeCountryCode_AcceptsBlankOrTwoLetters(string? raw, bool ok, string? expected)
    {
        Assert.Equal(ok, GroupLocation.TryNormalizeCountryCode(raw, out var code));
        Assert.Equal(expected, code);
    }

    [Fact]
    public void BuildTree_PoolsSpellings_SplitsRegionlessCities_AndSkipsIncompleteGroups()
    {
        var tree = GroupLocation.BuildTree(new[]
        {
            G("US", "Oregon", "Portland"),
            G("us", "oregon", "portland"),
            G("US", "Maine", "Portland"),
            G("IE", null, "Galway"),
            G("IE", "County Clare", "Ennis"),
            G(null, null, "Nowhere"),
            G("IE", null, null),
        });

        Assert.Equal(["US", "IE"], tree.Select(c => c.CountryCode).ToArray());
        var us = tree[0];
        Assert.Equal(3, us.Count);
        Assert.Equal(("Oregon", "oregon", 2), (us.Regions[0].Name, us.Regions[0].Slug, us.Regions[0].Count));
        Assert.Equal("portland", us.Regions[0].Cities.Single().Slug);
        Assert.Equal("portland", us.Regions[1].Cities.Single().Slug);

        var ie = tree[1];
        Assert.Equal("galway", ie.Cities.Single().Slug);
        Assert.Equal("county-clare", ie.Regions.Single().Slug);
    }

    [Fact]
    public void HubPaths_ListsEveryLevel_AndDropsRegionlessCitiesShadowedByARegion()
    {
        var tree = GroupLocation.BuildTree(new[]
        {
            G("IE", "Galway", "Galway"),
            G("IE", null, "Galway"),
            G("IE", null, "Dublin"),
        });

        Assert.Equal(
            ["/sessions/ie", "/sessions/ie/galway", "/sessions/ie/galway/galway", "/sessions/ie/dublin"],
            GroupLocation.HubPaths(tree).ToArray());
    }

    [Fact]
    public void Matches_NarrowsByEachGivenLevel()
    {
        var g = G("US", "Oregon", "Portland");
        Assert.True(GroupLocation.Matches(g, "us", null, null));
        Assert.True(GroupLocation.Matches(g, "us", "oregon", "portland"));
        Assert.True(GroupLocation.Matches(g, "us", null, "portland"));
        Assert.False(GroupLocation.Matches(g, "us", "maine", null));
        Assert.False(GroupLocation.Matches(g, "ie", null, null));
        Assert.False(GroupLocation.Matches(G("US", "Oregon", null), "us", null, null));
    }
}
