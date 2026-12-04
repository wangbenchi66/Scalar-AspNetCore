namespace Scalar.AspNetCore;

/// <summary>
/// Builds the plugin URL that registers the <c>Scalar.AspNetCore</c> client enhancements in the Scalar API reference.
/// </summary>
/// <remarks>
/// The URL is relative, so it resolves against the page that hosts the API reference. That keeps it working for the
/// default <c>/scalar</c> endpoint, a custom endpoint prefix, and a versioned route such as <c>/scalar/v1</c>.
/// </remarks>
internal static class ClientEnhancementsPluginUrl
{
    /// <summary>
    /// The version of the contract between this package and the browser plugin. Bump it when the plugin changes in a way
    /// that older plugin files cannot handle.
    /// </summary>
    internal const int Version = 1;

    /// <summary>
    /// Builds the relative plugin URL for the given options.
    /// </summary>
    /// <param name="options">The options that decide which enhancements are enabled.</param>
    /// <returns>The relative plugin URL, or an empty string when no enhancement is enabled.</returns>
    internal static string Build(ClientEnhancementsOptions options)
    {
        var features = new List<string>(4);
        if (options.ResponseDocumentation)
        {
            features.Add("response-docs");
        }

        if (options.ResponseTypes)
        {
            features.Add("response-types");
        }

        if (options.RestoreLastRequest)
        {
            features.Add("request-cache");
        }

        if (options.GlobalParameters)
        {
            features.Add("global-parameters");
        }

        return features.Count == 0
            ? string.Empty
            : $"{ScalarEndpointRouteBuilderExtensions.ScalarEnhancementsFile}?v={Version}&features={string.Join(',', features)}";
    }
}
