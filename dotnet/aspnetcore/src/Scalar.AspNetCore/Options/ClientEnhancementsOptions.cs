namespace Scalar.AspNetCore;

/// <summary>
/// Options for the optional client-side enhancements that <c>Scalar.AspNetCore</c> serves to the Scalar API reference.
/// </summary>
/// <remarks>
/// The enhancements are a browser plugin that the package serves next to the Scalar bundle. They are registered through
/// the regular <c>pluginUrls</c> configuration, so neither the Scalar bundle nor the generated HTML is modified.
/// </remarks>
public sealed class ClientEnhancementsOptions
{
    /// <summary>
    /// Adds a comment after each documented response field in the response body.
    /// </summary>
    /// <remarks>
    /// The comments are generated from the OpenAPI response schema and drawn in an overlay, so the response body is not
    /// re-rendered. They are not selectable and copying the response body does not include them. Long comments are
    /// truncated and show the full text on hover, so they never change the code area's horizontal scrollbar. A
    /// <c>Descriptions</c> checkbox before the response tabs toggles them.
    /// <br />
    /// Enabled by default.
    /// </remarks>
    public bool ResponseDocumentation { get; set; } = true;

    /// <summary>
    /// Adds a response type card to the request panel that shows the response model in the language of the selected
    /// code sample: TypeScript, C#, Java, Python, PHP, Go, Rust, Swift, Kotlin or Dart.
    /// </summary>
    /// <remarks>
    /// The card follows the language of the request code snippet and can be switched manually. It is generated from the
    /// OpenAPI response schema, so it only appears when the API description defines a response schema.
    /// <br />
    /// Enabled by default.
    /// </remarks>
    public bool ResponseTypes { get; set; } = true;

    /// <summary>
    /// Restores the last request parameters when an operation is opened again after a page refresh.
    /// </summary>
    /// <remarks>
    /// The snapshot is stored in the browser's <c>localStorage</c> per operation and follows the Scalar request
    /// structure (path, query, headers, cookies, body and security). Only empty fields are filled, so examples and
    /// defaults from the API description are not overwritten. There is no automatic expiry.
    /// <br />
    /// Enabled by default.
    /// </remarks>
    public bool RestoreLastRequest { get; set; } = true;

    /// <summary>
    /// Adds a global parameters editor to the API reference sidebar.
    /// </summary>
    /// <remarks>
    /// Global headers and query parameters are stored in the browser's <c>localStorage</c> and applied to
    /// every request. Parameters defined on the operation take precedence. The editor is a plugin-side convenience
    /// that can be removed when the API reference provides its own global parameter settings.
    /// <br />
    /// Enabled by default.
    /// </remarks>
    public bool GlobalParameters { get; set; } = true;
}
