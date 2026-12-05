# Anime Pose Practice

A static, timed gesture-drawing tool (in the spirit of Line of Action) that serves random
anime pose references from [Danbooru](https://danbooru.donmai.us), and optionally
[Gelbooru](https://gelbooru.com) and [Rule34](https://rule34.xxx). No backend: the browser
calls each site's public API directly.

## Sources

All enabled sources are searched at the same time, and the first one to answer supplies
the first pose; later poses are mixed from all of them.

- **Danbooru** works without an account.
- **Rule34** needs a free account: copy your user ID and API key from
  rule34.xxx → My Account → Options into *Advanced*.
- **Gelbooru** needs the same from gelbooru.com → My Account → Options. Gelbooru may not
  allow other websites to read its API; if it can't be reached, the app says so.

On Gelbooru and Rule34, 3D, AI-generated, realistic and furry posts are filtered out.

## Features

- **Filters:** female / male / any, solo only, mature-tagged adults only,
  clothed / lightly clothed (underwear, swimsuits, lingerie, leotards) / nude / any,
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

## Viewer window

Danbooru blocks its images from being embedded in other websites, but opening an image
directly works. So by default the app opens a second **viewer window** (allow pop-ups for
the site) and shows each pose there, while the timer, Next/Back and history stay in the
main window. Put the two windows side by side. Flip and grayscale are only available in
the "On this page" mode, which works only where Danbooru allows embedding.

Other sources were checked: Safebooru, yande.re, Konachan and Zerochan don't allow
browser pages on other sites to read their search APIs (no CORS), so a static site can't use them.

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



## Deploying to GitHub Pages

1. Merge into `main`.
2. In the repository, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Every push to `main` deploys the site to `https://<user>.github.io/<repo>/`.
