# Anime Pose Practice

A static, timed gesture-drawing tool (in the spirit of Line of Action) that serves random
anime pose references from [Danbooru](https://danbooru.donmai.us). No backend: the browser
calls Danbooru's public JSON API directly.

## Features

- **Filters:** female / male / any, solo only, mature-tagged adults only, clothed / nude / any,
  simple background, plus extra required and blacklisted tags.
- **Pose presets** (mix several and the app picks among them at random): full body, standing,
  sitting, lying, dynamic pose, fighting stance, contrapposto, foreshortening, from behind,
  sketches, reference sheets, any.
- **Timer:** 10s, 30s, 1m, 2m, 5m, 10m or none. The timer starts once the image has loaded.
- **Navigation:** next/previous buttons, arrow keys, or swipe on touch screens. Going back
  shows the earlier image again rather than a new random one.
- **History:** every image you've seen is saved in local storage, with a link to its Danbooru page.
- **Drawing aids:** flip horizontally (F), grayscale (G), pause (Space / double-click),
  history (H), end session (Esc).

## How searching works

Anonymous Danbooru searches are limited to **2 tags**, and the `random:100` tag used for
random results takes one of them. So the app sends the single most selective tag, then checks
every other filter in the browser against each post's tags. If you have a Gold or Platinum
account, add your username and API key under *Advanced* and raise the tag limit so Danbooru
does more of the filtering.

These tags are **always excluded**: `loli`, `shota`, `child`, `female_child`, `male_child`,
`toddler`, `aged_down`, `guro`, `comic`, `4koma`, `text_focus`. When nudity is allowed,
sex-act tags are also excluded so results stay figure studies. Danbooru has no reliable
"adult" tag, so filtering depends on how accurately posts are tagged.

## Running locally

ES modules don't load from `file://`, so serve the folder:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

**Known issue:** Danbooru's image server (behind Cloudflare) blocks images whose referrer is
`localhost:<port>` or `127.0.0.1:<port>`, so images may fail locally while searches work.
The deployed GitHub Pages site is not affected.

## Deploying to GitHub Pages

1. Merge into `main`.
2. In the repository, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Every push to `main` deploys the site to `https://<user>.github.io/<repo>/`.
