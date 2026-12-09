using SessionApp.Api.Services;
using Xunit;

namespace SessionApp.Api.UnitTests.Services;

public class TuneHubSlugsTests
{
    // Same vectors as frontend/src/seo/tuneHubs.test.ts: both sides must agree on every slug.
    [Theory]
    [InlineData("D", "d-major")]
    [InlineData("Dmaj", "d-major")]
    [InlineData("Em", "e-minor")]
    [InlineData("Emin", "e-minor")]
    [InlineData("E minor", "e-minor")]
    [InlineData("Ador", "a-dorian")]
    [InlineData("Amix", "a-mixolydian")]
    [InlineData("Bm", "b-minor")]
    [InlineData("Bb", "b-flat-major")]
    [InlineData("F#min", "f-sharp-minor")]
    [InlineData("Ebdor", "e-flat-dorian")]
    [InlineData("Glyd", "g-lydian")]
    [InlineData("Ephr", "e-phrygian")]
    [InlineData("Bloc", "b-locrian")]
    [InlineData("Aaeolian", "a-minor")]
    [InlineData(" g ", "g-major")]
    public void KeySlug_MapsKnownSpellings(string key, string expected)
    {
        Assert.Equal(expected, TuneHubSlugs.KeySlug(key));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("HP")]
    [InlineData("none")]
    [InlineData("D exp _b")]
    [InlineData("Dxyz")]
    public void KeySlug_ReturnsNullForKeysWithoutAHub(string? key)
    {
        Assert.Null(TuneHubSlugs.KeySlug(key));
    }
}
