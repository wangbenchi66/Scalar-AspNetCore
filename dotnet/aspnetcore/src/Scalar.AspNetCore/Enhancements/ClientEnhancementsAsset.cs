using System.IO.Compression;
using System.Security.Cryptography;

namespace Scalar.AspNetCore;

/// <summary>
/// Provides the browser plugin that adds the <c>Scalar.AspNetCore</c> client enhancements.
/// </summary>
/// <remarks>
/// The plugin is embedded unconditionally, so it is available in Debug and Release builds without depending on the
/// packaged <c>.gz</c> assets. The gzip variant is created on first use and cached next to the uncompressed bytes.
/// </remarks>
internal static class ClientEnhancementsAsset
{
    private const string ResourceName = "Scalar.AspNetCore.scalar.enhancements.js";

    private static readonly Lazy<byte[]> ContentLazy = new(ReadContent, LazyThreadSafetyMode.ExecutionAndPublication);
    private static readonly Lazy<byte[]> GzipContentLazy = new(Compress, LazyThreadSafetyMode.ExecutionAndPublication);
    private static readonly Lazy<string> ETagLazy = new(ComputeETag, LazyThreadSafetyMode.ExecutionAndPublication);

    /// <summary>
    /// The uncompressed plugin source.
    /// </summary>
    internal static byte[] Content => ContentLazy.Value;

    /// <summary>
    /// The gzip-compressed plugin source.
    /// </summary>
    internal static byte[] GzipContent => GzipContentLazy.Value;

    /// <summary>
    /// The entity tag of the uncompressed plugin source.
    /// </summary>
    internal static string ETag => ETagLazy.Value;

    private static byte[] ReadContent()
    {
        using var stream = typeof(ClientEnhancementsAsset).Assembly.GetManifestResourceStream(ResourceName);
        if (stream is null)
        {
            throw new InvalidOperationException($"The embedded resource '{ResourceName}' was not found. The package is incomplete.");
        }

        using var buffer = new MemoryStream();
        stream.CopyTo(buffer);
        return buffer.ToArray();
    }

    private static byte[] Compress()
    {
        using var buffer = new MemoryStream();
        using (var gzip = new GZipStream(buffer, CompressionLevel.SmallestSize, leaveOpen: true))
        {
            gzip.Write(Content);
        }

        return buffer.ToArray();
    }

    private static string ComputeETag()
    {
        var hash = SHA256.HashData(Content);
        return $"\"{Convert.ToHexString(hash).ToLowerInvariant()}\"";
    }
}
