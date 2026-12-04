using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace Scalar.AspNetCore.Tests;

public class ClientEnhancementsTests
{
    [Fact]
    public void EnableClientEnhancements_AddsRelativePluginUrl()
    {
        // Arrange
        var options = new ScalarOptions();

        // Act
        options.EnableClientEnhancements();

        // Assert
        options.PluginUrls.Should().ContainSingle()
            .Which.Should().Be("scalar.enhancements.js?v=1&features=response-docs,response-types,request-cache,global-parameters");
    }

    [Fact]
    public void EnableClientEnhancements_ReplacesPreviousRegistration()
    {
        // Arrange
        var options = new ScalarOptions();
        options.EnableClientEnhancements();

        // Act
        options.EnableClientEnhancements(enhancements =>
        {
            enhancements.ResponseDocumentation = false;
            enhancements.ResponseTypes = false;
            enhancements.RestoreLastRequest = false;
            enhancements.GlobalParameters = false;
        });

        // Assert
        options.PluginUrls.Should().BeEmpty();
    }

    [Fact]
    public void EnableClientEnhancements_KeepsUnrelatedPluginUrls()
    {
        // Arrange
        var options = new ScalarOptions
        {
            PluginUrls = ["https://example.com/plugin.js"],
        };

        // Act
        options.EnableClientEnhancements();

        // Assert
        options.PluginUrls.Should().HaveCount(2)
            .And.Contain("https://example.com/plugin.js")
            .And.Contain("scalar.enhancements.js?v=1&features=response-docs,response-types,request-cache,global-parameters");
    }

    [Fact]
    public void EnableClientEnhancements_CanDisableResponseTypes()
    {
        // Arrange
        var options = new ScalarOptions();

        // Act
        options.EnableClientEnhancements(enhancements => enhancements.ResponseTypes = false);

        // Assert
        options.PluginUrls.Should().ContainSingle()
            .Which.Should().Be("scalar.enhancements.js?v=1&features=response-docs,request-cache,global-parameters");
    }

    [Fact]
    public void EnableClientEnhancements_CanDisableRestoreLastRequest()
    {
        // Arrange
        var options = new ScalarOptions();

        // Act
        options.EnableClientEnhancements(enhancements => enhancements.RestoreLastRequest = false);

        // Assert
        options.PluginUrls.Should().ContainSingle()
            .Which.Should().Be("scalar.enhancements.js?v=1&features=response-docs,response-types,global-parameters");
    }

    [Fact]
    public void EnableClientEnhancements_CanDisableGlobalParameters()
    {
        // Arrange
        var options = new ScalarOptions();

        // Act
        options.EnableClientEnhancements(enhancements => enhancements.GlobalParameters = false);

        // Assert
        options.PluginUrls.Should().ContainSingle()
            .Which.Should().Be("scalar.enhancements.js?v=1&features=response-docs,response-types,request-cache");
    }

    [Fact]
    public void EnableClientEnhancements_IsIdempotent()
    {
        // Arrange
        var options = new ScalarOptions();

        // Act
        options.EnableClientEnhancements();
        options.EnableClientEnhancements();

        // Assert
        options.PluginUrls.Should().ContainSingle();
    }

    [Fact]
    public void EnableClientEnhancements_DoesNotAddPluginUrl_WhenNoFeatureIsEnabled()
    {
        // Arrange
        var options = new ScalarOptions();

        // Act
        options.EnableClientEnhancements(enhancements =>
        {
            enhancements.ResponseDocumentation = false;
            enhancements.ResponseTypes = false;
            enhancements.RestoreLastRequest = false;
            enhancements.GlobalParameters = false;
        });

        // Assert
        options.PluginUrls.Should().BeEmpty();
    }

    [Fact]
    public void EnableClientEnhancements_DoesNotDuplicate_WhenPluginUrlWasAddedManually()
    {
        // Arrange
        var options = new ScalarOptions
        {
            PluginUrls = ["scalar.enhancements.js?v=1&features=response-docs,request-cache,global-parameters"],
        };

        // Act
        options.EnableClientEnhancements();

        // Assert
        options.PluginUrls.Should().ContainSingle();
    }
}

public class ClientEnhancementsAssetTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    private const string AssetUrl = $"/scalar/{ScalarEndpointRouteBuilderExtensions.ScalarEnhancementsFile}";

    [Fact]
    public async Task EnhancementsPlugin_IsServed_AsJavaScript()
    {
        // Arrange
        var client = factory.CreateClient();

        // Act
        var response = await client.GetAsync(AssetUrl, TestContext.Current.CancellationToken);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Content.Headers.ContentType!.MediaType.Should().Be("text/javascript");
        response.Headers.ETag.Should().NotBeNull();
        response.Headers.CacheControl!.NoCache.Should().BeTrue();
        response.Headers.Vary.Should().Contain("Accept-Encoding");
        var content = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        content.Should().Contain("scalar-aspnetcore-enhancements");
    }

    [Fact]
    public async Task EnhancementsPlugin_IsGzipCompressed_WhenAccepted()
    {
        // Arrange
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.AcceptEncoding.Add(new StringWithQualityHeaderValue("gzip"));

        // Act
        var response = await client.GetAsync(AssetUrl, HttpCompletionOption.ResponseContentRead, TestContext.Current.CancellationToken);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Content.Headers.ContentEncoding.Should().ContainSingle(encoding => encoding == "gzip");
        var stream = await response.Content.ReadAsStreamAsync(TestContext.Current.CancellationToken);
        using var gzip = new GZipStream(stream, CompressionMode.Decompress);
        using var reader = new StreamReader(gzip);
        var content = await reader.ReadToEndAsync(TestContext.Current.CancellationToken);
        content.Should().Contain("scalar-aspnetcore-enhancements");
    }

    [Fact]
    public async Task EnhancementsPlugin_Returns304_WhenETagMatches()
    {
        // Arrange
        var client = factory.CreateClient();
        var first = await client.GetAsync(AssetUrl, TestContext.Current.CancellationToken);
        var etag = first.Headers.ETag;
        etag.Should().NotBeNull();

        // Act
        client.DefaultRequestHeaders.IfNoneMatch.Add(etag!);
        var second = await client.GetAsync(AssetUrl, TestContext.Current.CancellationToken);

        // Assert
        second.StatusCode.Should().Be(HttpStatusCode.NotModified);
    }

    [Fact]
    public async Task EnableClientEnhancements_RendersPluginUrlInThePage()
    {
        // Arrange
        var client = factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureTestServices(services =>
            {
                services.Configure<ScalarOptions>(options => options.EnableClientEnhancements());
            });
        }).CreateClient();

        // Act
        var response = await client.GetAsync("/scalar", TestContext.Current.CancellationToken);

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var content = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        content.Should().Contain("scalar.enhancements.js?v=1").And.Contain("features=response-docs,response-types,request-cache,global-parameters");
    }
}
