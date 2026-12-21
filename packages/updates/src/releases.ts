import { compareVersions, formatVersion, parseVersion } from './version';

/**
 * Windows and the Mac have separate version lines in one GitHub repository:
 * Windows releases are tagged "v0.1.28" and ship ExileWorth-0.1.28-Windows-x64.zip,
 * Mac releases are tagged "v0.1.15-macos" and ship ExileWorth-0.1.15-macOS.zip.
 * The repository's "Latest" release is whichever platform shipped last, so
 * each app reads the release list and picks its own platform's newest.
 */
export type UpdatePlatform = 'windows' | 'macos';

export const REPOSITORY = 'wild-butterfly/ExileWorth';
export const RELEASES_API = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=30`;
export const RELEASES_PAGE = `https://github.com/${REPOSITORY}/releases`;
const DOWNLOAD_PREFIX = `https://github.com/${REPOSITORY}/releases/download/`;

/** The fields of GitHub's release JSON that are read; the rest is ignored. */
export interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
  /** "sha256:<hex>", which GitHub computes on upload. Absent on very old assets. */
  digest?: string | null;
}

export interface GitHubRelease {
  tag_name: string;
  name?: string | null;
  html_url: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  body?: string | null;
  assets?: GitHubAsset[];
}

export interface ReleaseDownload {
  name: string;
  url: string;
  size: number;
  /** Lower-case hex SHA-256 from GitHub, or null when GitHub has none. */
  sha256: string | null;
}

export interface AvailableRelease {
  platform: UpdatePlatform;
  version: string;
  tag: string;
  name: string;
  pageUrl: string;
  publishedAt: string | null;
  notes: string;
  download: ReleaseDownload;
  /** A feed which ships an installer alongside the ZIP can provide both. */
  setup?: ReleaseDownload;
}

const TAGS: Record<UpdatePlatform, RegExp> = {
  windows: /^v(\d+(?:\.\d+){1,3})$/,
  macos: /^v(\d+(?:\.\d+){1,3})-macos$/,
};

const ASSETS: Record<UpdatePlatform, RegExp> = {
  windows: /^ExileWorth-(\d+(?:\.\d+){1,3})-Windows-x64\.zip$/,
  macos: /^ExileWorth-(\d+(?:\.\d+){1,3})-macOS\.zip$/,
};

const MAX_NOTES = 4000;

/** The version a tag names for this platform ("v0.1.15-macos" → "0.1.15" on macos), else null. */
export function releaseVersion(tag: string, platform: UpdatePlatform): string | null {
  return TAGS[platform].exec(tag.trim())?.[1] ?? null;
}

function sha256Of(digest: string | null | undefined): string | null {
  const match = /^sha256:([0-9a-f]{64})$/i.exec(digest ?? '');
  return match?.[1] ? match[1].toLowerCase() : null;
}

/**
 * This platform's download in a release: the ZIP whose name carries the
 * same version as the tag, served from this repository's release downloads.
 */
function downloadFor(
  release: GitHubRelease,
  platform: UpdatePlatform,
  version: string,
): ReleaseDownload | null {
  for (const asset of release.assets ?? []) {
    const named = ASSETS[platform].exec(asset.name)?.[1];
    if (!named || named !== version) continue;
    if (!asset.browser_download_url.startsWith(DOWNLOAD_PREFIX)) continue;
    if (!Number.isFinite(asset.size) || asset.size <= 0) continue;
    return {
      name: asset.name,
      url: asset.browser_download_url,
      size: asset.size,
      sha256: sha256Of(asset.digest),
    };
  }
  return null;
}

/**
 * The newest published release for one platform that has a download for it.
 * Drafts, pre-releases, the other platform's tags and releases without the
 * platform's ZIP are skipped.
 */
export function selectLatestRelease(
  releases: readonly GitHubRelease[],
  platform: UpdatePlatform,
): AvailableRelease | null {
  let best: { version: number[]; release: AvailableRelease } | null = null;
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    const tagged = releaseVersion(release.tag_name, platform);
    const version = tagged ? parseVersion(tagged) : null;
    if (!tagged || !version) continue;
    const download = downloadFor(release, platform, tagged);
    if (!download) continue;
    if (best && compareVersions(version, best.version) <= 0) continue;
    best = {
      version: [...version],
      release: {
        platform,
        version: formatVersion(version),
        tag: release.tag_name,
        name: release.name?.trim() || `ExileWorth ${tagged}`,
        pageUrl: release.html_url.startsWith(`https://github.com/${REPOSITORY}/`)
          ? release.html_url
          : RELEASES_PAGE,
        publishedAt: release.published_at ?? null,
        notes: (release.body ?? '').slice(0, MAX_NOTES),
        download,
      },
    };
  }
  return best?.release ?? null;
}
