using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace ExileWorth.Windows;

/// <summary>Original GGG PNGs, indexed by full URL so revised artwork gets a new file.</summary>
internal sealed class ItemArtCache(string directory, HttpClient? client)
{
    internal const int Limit = 1024 * 1024;
    internal static readonly string DefaultDirectory = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vaaluation", "Catalogs", "ItemIcons");

    // Never use a catalogue path, query parameter or item name as a local filename.
    internal string FileName(string url) =>
        Path.Combine(directory, Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(url))) + ".png");

    internal static bool Allowed(string url) =>
        url.Length <= 2048 && Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
        uri.Scheme == Uri.UriSchemeHttps && uri.IsDefaultPort && uri.UserInfo.Length == 0 && uri.Fragment.Length == 0 &&
        uri.Host is "web.poecdn.com" or "web2.poecdn.com" or "web3.poecdn.com" &&
        (uri.AbsolutePath.StartsWith("/gen/image/", StringComparison.Ordinal) ||
            uri.AbsolutePath.StartsWith("/image/", StringComparison.Ordinal)) &&
        uri.AbsolutePath.EndsWith(".png", StringComparison.OrdinalIgnoreCase);

    // Check bounds before GDI+ allocates a surface, including when reading an old cache.
    private static Bitmap Decode(byte[] png)
    {
        if (png.Length is < 33 or > Limit || BinaryPrimitives.ReadUInt64BigEndian(png) != 0x89504E470D0A1A0AUL ||
            !png.AsSpan(12, 4).SequenceEqual("IHDR"u8) ||
            BinaryPrimitives.ReadUInt32BigEndian(png.AsSpan(16)) is 0 or > 512 ||
            BinaryPrimitives.ReadUInt32BigEndian(png.AsSpan(20)) is 0 or > 512)
            throw new InvalidDataException("Invalid item icon.");
        using var buffer = new MemoryStream(png, writable: false);
        using var image = Image.FromStream(buffer, false, true);
        return new Bitmap(image);
    }

    private static Bitmap? Read(string file)
    {
        try
        {
            using var stream = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            if (stream.Length is < 33 or > Limit) return null;
            var bytes = new byte[(int)stream.Length];
            stream.ReadExactly(bytes);
            return Decode(bytes);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidDataException
            or ArgumentException or OutOfMemoryException or System.Runtime.InteropServices.ExternalException)
        {
            // GDI+ can report invalid PNG data as OutOfMemory. Refetch on a corrupt or missing entry.
            return null;
        }
    }

    private void Save(string file, byte[] png)
    {
        string temporary = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            Directory.CreateDirectory(directory);
            File.WriteAllBytes(temporary, png);
            File.Move(temporary, file, overwrite: true);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            // A read-only directory shouldn't stop the in-memory image from displaying.
            try { File.Delete(temporary); }
            catch (Exception cleanup) when (cleanup is IOException or UnauthorizedAccessException) { }
        }
    }

    // Runs off the UI thread. A cache without a client is strictly offline.
    public async Task<Bitmap?> LoadAsync(string url)
    {
        if (!Allowed(url)) return null;
        string file = FileName(url);
        var image = Read(file);
        if (image != null || client == null) return image;
        byte[] png = await client.GetByteArrayAsync(url).ConfigureAwait(false);
        image = Decode(png);
        Save(file, png);
        return image;
    }
}
