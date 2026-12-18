"""Build stable, platform-specific download links from published GitHub assets."""
from html.parser import HTMLParser
import json
import re
import sys
from pathlib import Path
from xml.etree import ElementTree

BASE = "https://github.com/wild-butterfly/ExileWorth/releases"
SITE = "https://wild-butterfly.github.io/ExileWorth/"


def latest(releases, suffix, platform):
    candidates = {}
    for release in releases:
        if release["draft"] or release["prerelease"]:
            continue
        tag = release["tag_name"]
        match = re.fullmatch(r"v(\d+\.\d+\.\d+)" + suffix, tag)
        if not match:
            continue
        version = match[1]
        url = f"{BASE}/download/{tag}/ExileWorth-{version}-{platform}.zip"
        for asset in release["assets"]:
            if asset["browser_download_url"] == url and asset["state"] == "uploaded" and asset["size"] > 0:
                candidates[tuple(map(int, version.split(".")))] = (version, url)
    if not candidates:
        raise ValueError(f"No public stable {platform} download")
    return candidates[max(candidates)]


class DownloadButtons(HTMLParser):
    """Check both the hero buttons and the platform cards after URL substitution."""

    def __init__(self, urls):
        super().__init__()
        self.urls = urls
        self.card = None
        self.found = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "article":
            self.card = attrs.get("data-platform-card")
        if tag != "a":
            return
        key = attrs.get("data-platform") or self.card
        if key and "button" in attrs.get("class", "").split():
            if attrs.get("href") != self.urls.get(key):
                raise ValueError(f"Incorrect download for {key}: {attrs.get('href')}")
            self.found.add((key, "card" if self.card else "hero"))

    def handle_endtag(self, tag):
        if tag == "article":
            self.card = None


def prepare(root, releases):
    urls = {}
    for key, suffix, platform in (("mac", "-macos", "macOS"), ("windows", "", "Windows-x64")):
        version, url = latest(releases, suffix, platform)
        urls[key] = url
        if key == "mac":
            # Never change a signed enclosure URL independently of the Sparkle signature.
            items = ElementTree.parse(root / "appcast.xml").findall("./channel/item/enclosure")
            if len(items) != 1 or items[0].get("url") != url:
                raise ValueError("Publish the matching signed Mac appcast before deploying")
        target = root / "download" / f"{key}.html"
        target.parent.mkdir(exist_ok=True)
        target.write_text(f'''<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Download ExileWorth for {platform}</title>
<meta http-equiv="refresh" content="0;url={url}">
<h1>ExileWorth for {platform}</h1>
<p><a href="{url}">Download version {version} (ZIP)</a></p>
<p><a href="../#install">Choose a different platform</a></p>
</html>
''')
        print(f"{key}: {url}")
        # Pages delivers direct ZIPs for visitors and search metadata.
        # README and llms.txt retain permanent URLs for cached copies.
        for path in root.rglob("index.html"):
            text = path.read_text().replace(f"{SITE}download/{key}.html", url)
            text = text.replace(f"../../download/{key}.html", url)
            if path == root / "index.html":
                label = "Mac" if key == "mac" else "Windows"
                text = re.sub(label + r" v[\d.]+", label + " v" + version, text)
                tail = "" if key == "mac" else " · portable ZIP"
                text, count = re.subn(r'(<p class="version">Version )[\d.]+' + tail + '</p>',
                              rf'\g<1>{version}{tail}</p>', text)
                if count != 1:
                    raise ValueError(f"Expected one version label for {label}")
            path.write_text(text)
    buttons = DownloadButtons(urls)
    buttons.feed((root / "index.html").read_text())
    expected = {(key, location) for key in urls for location in ("card", "hero")}
    if buttons.found != expected:
        raise ValueError(f"Missing platform buttons: {expected - buttons.found}")
    for path in (Path("README.md"), root / "llms.txt"):
        for key in urls:
            if f"{SITE}download/{key}.html" not in path.read_text():
                raise ValueError(f"Missing stable {key} download in {path}")
    current = set(urls.values())
    allowed = current | {u.rsplit("/", 1)[0].replace("/download/", "/tag/") for u in current}
    for path in [*root.rglob("*.html"), root / "appcast.xml", root / "llms.txt", Path("README.md")]:
        for link in re.findall(re.escape(BASE) + r'/(?:download/|tag/|latest)[^\s"<>)]*', path.read_text()):
            if link not in allowed:
                raise ValueError(f"Outdated release link in {path}: {link}")


if __name__ == "__main__":
    prepare(Path(sys.argv[1]), json.load(sys.stdin))
