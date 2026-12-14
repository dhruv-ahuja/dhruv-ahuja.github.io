# /// script
# requires-python = ">=3.11"
# dependencies = ["playwright==1.56.0"]
# ///
"""Render the site's link previews with Chrome and a bundled serif font."""

import re
import tomllib
from datetime import date as Date
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CONTENT = ROOT / "content"
IMAGES = ROOT / "static/images"


def render(page, path, title, byline, date="", quote="", domain="dhruvahuja.me"):
    if date:
        date = Date.fromisoformat(str(date)[:10])
        date = f"{date:%B} {date.day}, {date.year}"
    page.evaluate(
        "typeset",
        {"title": title, "byline": byline, "quote": quote, "date": str(date), "domain": domain},
    )
    page.screenshot(path=path)


def excerpt(data):
    text = data.get("extra", {}).get("social_excerpt", data.get("description", ""))
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > 210:
        text = text[:207].rsplit(" ", 1)[0].rstrip(".,;:") + "…"
    return text


def generate(page):
    config = tomllib.loads((ROOT / "config.toml").read_text())
    domain = urlsplit(config["base_url"]).netloc
    author = config["author"]
    tags = set()
    for source in sorted(CONTENT.rglob("*.md")):
        parts = source.read_text().split("+++", 2)
        if len(parts) != 3 or parts[0].strip():
            continue
        data = tomllib.loads(parts[1])
        extra = data.get("extra", {})
        if data.get("draft") or not data.get("render", True):
            continue
        tags.update(data.get("taxonomies", {}).get("tags", []))
        if not data.get("title") or extra.get("social_image"):
            continue
        relative = source.relative_to(CONTENT)
        if relative == Path("_index.md"):
            render(
                page, IMAGES / "social-card.png", data["title"], author,
                quote=excerpt(data),
                domain=domain,
            )
        else:
            path = IMAGES / "social" / relative.with_suffix(".png")
            render(page, path, data["title"], author, data.get("date", ""), excerpt(data), domain)

    render(page, IMAGES / "social/tags.png", "Tags", author, domain=domain)
    for tag in sorted(tags):
        slug = "-".join(tag.lower().split())
        if slug.replace("-", "").isalnum():
            path = IMAGES / "social/tags" / f"{slug}.png"
            render(page, path, f"Posts tagged {tag}", author, domain=domain)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome")
        page = browser.new_page(viewport={"width": 1200, "height": 630})
        page.goto(Path(__file__).with_name("social-card.html").resolve().as_uri())
        generate(page)
        browser.close()
