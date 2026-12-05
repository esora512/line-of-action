// Image sources (Danbooru, Gelbooru, Rule34) + search planning and client-side filtering.
//
// Filters are written in Danbooru's tag vocabulary and mapped per source. Each source
// gets the most selective tags it can accept server-side; every required/excluded tag
// is then checked again locally against each post's tags.

// ---------- shared tag lists ----------

// Always excluded, on every source. None of these sites has a reliable "adult" tag,
// so we remove anything tagged as a minor / youthful plus content useless for posing.
const HARD_BLACKLIST = [
  "loli", "shota", "child", "female_child", "male_child", "toddler", "aged_down",
  "young", "teen", "underage", "cub",
  "guro", "comic", "4koma", "text_focus",
];
// Sent to the server as negated tags where the source allows long queries.
const SERVER_BLACKLIST = ["loli", "shota", "child", "toddler", "young", "cub"];

const NUDITY_TAGS = [
  "nude", "completely_nude", "topless", "bottomless", "nipples", "pussy", "penis",
  "convenient_censoring", "naked_shirt", "naked_towel", "areolae", "genitals",
];
// Revealing but not nude: one of these is required for "Lightly clothed".
export const LIGHT_CLOTHING_TAGS = [
  "underwear_only", "bikini", "swimsuit", "lingerie", "leotard", "sports_bra",
];
// Excluded whenever nudity is allowed: we want figure studies, not sex scenes.
const SEXUAL_TAGS = [
  "sex", "masturbation", "cum", "penetration", "fellatio", "paizuri", "handjob",
  "sex_toy", "vaginal", "anal", "pussy_juice", "after_sex", "erection", "censored",
  "mosaic_censoring", "bar_censor", "rape", "tentacle_sex", "group_sex", "oral",
  "cunnilingus", "ejaculation", "cumshot", "dildo", "vibrator",
];
// Gelbooru and Rule34 host lots of non-anime work; keep results to drawn anime art.
const NON_ANIME_TAGS = ["3d", "ai_generated", "realistic", "photorealistic", "real_life", "furry", "anthro"];

const PLAYABLE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif"]);

// rare: true means the tag is usually more selective than the clothing tag, so it
// gets priority when a source can only take one or two tags server-side.
export const POSE_PRESETS = [
  { id: "full_body", label: "Full body", tag: "full_body" },
  { id: "standing", label: "Standing", tag: "standing" },
  { id: "sitting", label: "Sitting", tag: "sitting" },
  { id: "lying", label: "Lying down", tag: "lying" },
  { id: "dynamic", label: "Dynamic pose", tag: "dynamic_pose", rare: true },
  { id: "fighting", label: "Fighting stance", tag: "fighting_stance", rare: true },
  { id: "contrapposto", label: "Contrapposto", tag: "contrapposto", rare: true },
  { id: "foreshortening", label: "Foreshortening", tag: "foreshortening", rare: true },
  { id: "from_behind", label: "From behind", tag: "from_behind" },
  { id: "sketch", label: "Sketches / pose drawings", tag: "sketch" },
  { id: "reference_sheet", label: "Reference sheets", tag: "reference_sheet", rare: true },
  { id: "any", label: "Any pose", tag: null },
];

const splitTags = (s) =>
  (s || "").toLowerCase().split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export class SourceError extends Error {}

/**
 * Build a search in Danbooru tag vocabulary.
 * @returns {{required: string[], excluded: string[], ratings: Set<string>}}
 *   required is ordered most-selective first.
 */
export function buildPlan(settings) {
  const pose = POSE_PRESETS.find((p) => p.id === pick(settings.poses)) || POSE_PRESETS.at(-1);
  const ranked = []; // [priority, tag]
  splitTags(settings.includeTags).forEach((t) => ranked.push([0, t]));
  if (pose.tag) ranked.push([pose.rare ? 1 : 5, pose.tag]);
  if (settings.clothing === "light") ranked.push([2, pick(LIGHT_CLOTHING_TAGS)]);
  if (settings.clothing === "nude") ranked.push([3, "nude"]);
  if (settings.matureOnly && settings.gender === "female") ranked.push([4, "mature_female"]);
  if (settings.matureOnly && settings.gender === "male") ranked.push([4, "mature_male"]);
  if (settings.simpleBackground) ranked.push([6, "simple_background"]);
  if (settings.gender === "female") ranked.push([7, "1girl"]);
  if (settings.gender === "male") ranked.push([7, "1boy"]);
  if (settings.solo) ranked.push([8, "solo"]);
  const required = [...new Set(ranked.sort((a, b) => a[0] - b[0]).map(([, t]) => t))];

  const excluded = new Set([...HARD_BLACKLIST, ...splitTags(settings.excludeTags)]);
  if (settings.clothing === "clothed" || settings.clothing === "light") {
    NUDITY_TAGS.forEach((t) => excluded.add(t));
  }
  if (settings.clothing !== "clothed") SEXUAL_TAGS.forEach((t) => excluded.add(t));
  if (settings.gender === "female") excluded.add("1boy");
  if (settings.gender === "male") excluded.add("1girl");
  required.forEach((t) => excluded.delete(t));

  const ratings = {
    clothed: ["g", "s"],
    light: ["g", "s", "q"],
    nude: ["s", "q", "e"],
    any: ["g", "s", "q", "e"],
  }[settings.clothing] || ["g", "s"];

  return { required, excluded: [...excluded], ratings: new Set(ratings) };
}

// Normalized post: { key, source, id, rating, tags:Set, ext, img, full, thumb, artist, page }
export function postMatches(post, plan, source) {
  if (!post || !post.img) return false;
  if (!PLAYABLE_EXT.has(post.ext)) return false;
  if (!plan.ratings.has(post.rating)) return false;
  for (const t of plan.required) if (!post.tags.has(source.mapTag(t))) return false;
  for (const t of plan.excluded) if (post.tags.has(source.mapTag(t))) return false;
  for (const t of source.extraExcluded || []) if (post.tags.has(t)) return false;
  return true;
}

const extOf = (url) => (String(url || "").split("?")[0].match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();

async function getJson(url, sourceLabel) {
  let res;
  try {
    res = await fetch(url, { credentials: "omit" });
  } catch {
    throw new SourceError(`Couldn't reach ${sourceLabel}. It may be down, or it may not allow access from other websites.`);
  }
  const text = await res.text();
  if (!res.ok) throw Object.assign(new SourceError(`${sourceLabel} returned HTTP ${res.status}.`), { status: res.status, body: text });
  if (!text.trim()) return null;
  try { return JSON.parse(text); } catch {
    throw new SourceError(`${sourceLabel} sent an unexpected response.`);
  }
}

// ---------- Danbooru ----------

const DANBOORU = "https://danbooru.donmai.us";
const MAX_TAGS_KEY = "app.danbooru-max-tags.v2";
let danbooruMax = Number(localStorage.getItem(MAX_TAGS_KEY)) || Infinity;

export function resetLearnedTagLimit() {
  danbooruMax = Infinity;
  try { localStorage.removeItem(MAX_TAGS_KEY); } catch {}
}

const danbooru = {
  id: "danbooru",
  label: "Danbooru",
  mapTag: (t) => t,
  needsKey: () => false,
  pageUrl: (id) => `${DANBOORU}/posts/${id}`,

  async fetchBatch(plan, settings) {
    // One slot of Danbooru's tag limit goes to the random:N metatag.
    const slots = Math.max(0, (Number(settings.tagLimit) || 2) - 1);
    let tags = plan.required.slice(0, Math.min(slots, danbooruMax));
    for (;;) {
      // random:N rather than random=true: the latter redirects without CORS headers.
      const params = new URLSearchParams({ tags: [...tags, "random:100"].join(" "), limit: "100" });
      if (settings.login && settings.apiKey) {
        params.set("login", settings.login);
        params.set("api_key", settings.apiKey);
      }
      try {
        const posts = await getJson(`${DANBOORU}/posts.json?${params}`, "Danbooru");
        return (Array.isArray(posts) ? posts : []).map(normalizeDanbooru);
      } catch (err) {
        // Too many tags: Danbooru answers 422, or (since its error responses lack
        // CORS headers) the browser reports a network error. Retry with fewer tags.
        const tagLimitError = err.status === 422 || !err.status;
        if (tagLimitError && tags.length > 0) {
          tags = tags.slice(0, -1);
          danbooruMax = tags.length;
          try { localStorage.setItem(MAX_TAGS_KEY, String(danbooruMax)); } catch {}
          continue;
        }
        if (err.status === 422) {
          try { err.message = `Danbooru: ${JSON.parse(err.body).message}`; } catch {}
        }
        throw err;
      }
    }
  },
};

function normalizeDanbooru(p) {
  const img = p.large_file_url || p.file_url;
  return {
    key: `danbooru:${p.id}`,
    source: "danbooru",
    id: p.id,
    rating: p.rating,
    tags: new Set(String(p.tag_string || "").split(" ")),
    ext: String(p.file_ext || "").toLowerCase(),
    img: p.is_deleted || p.is_banned ? null : img,
    full: p.file_url || img,
    thumb: p.preview_file_url || img,
    artist: (p.tag_string_artist || "").split(" ").filter(Boolean).join(", "),
  };
}

// ---------- Gelbooru-style "dapi" sources (Gelbooru, Rule34) ----------

const RATING_LETTER = { general: "g", safe: "g", sensitive: "s", questionable: "q", explicit: "e" };

function normalizeDapi(sourceId, p) {
  const file = p.file_url || "";
  const sample = p.sample_url && (p.sample === true || p.sample === 1 || p.sample === "1" || p.sample_url !== file)
    ? p.sample_url : file;
  return {
    key: `${sourceId}:${p.id}`,
    source: sourceId,
    id: p.id,
    rating: RATING_LETTER[String(p.rating).toLowerCase()] || String(p.rating || "").charAt(0),
    tags: new Set(String(p.tags || "").trim().split(/\s+/)),
    ext: extOf(p.image || file),
    img: sample || file || null,
    full: file || sample,
    thumb: p.preview_url || sample || file,
    artist: "",
  };
}

function dapiSource({ id, label, api, page, keyFields, tagMap = {}, randomMode }) {
  const counts = new Map(); // query -> total results (for random paging)
  return {
    id,
    label,
    mapTag: (t) => tagMap[t] || t,
    extraExcluded: NON_ANIME_TAGS,
    needsKey: (s) => !(s[keyFields.user] && s[keyFields.key]),
    pageUrl: (postId) => `${page}${postId}`,

    async fetchBatch(plan, settings) {
      const tags = [
        ...plan.required.map(this.mapTag),
        ...SERVER_BLACKLIST.map((t) => `-${this.mapTag(t)}`),
      ];
      const base = {
        page: "dapi", s: "post", q: "index",
        user_id: settings[keyFields.user], api_key: settings[keyFields.key],
      };
      let pid = 0;
      if (randomMode === "sort") {
        tags.push("sort:random");
      } else {
        // No random sort: pick a random page of results instead.
        const q = tags.join(" ");
        if (!counts.has(q)) {
          const params = new URLSearchParams({ ...base, limit: "0", tags: q });
          let total = 0;
          try {
            const res = await fetch(`${api}?${params}`, { credentials: "omit" });
            total = Number((await res.text()).match(/count="(\d+)"/)?.[1] || 0);
          } catch {}
          counts.set(q, total);
        }
        const pages = Math.min(Math.ceil(counts.get(q) / 100), 2000);
        pid = pages > 1 ? Math.floor(Math.random() * pages) : 0;
      }
      const params = new URLSearchParams({ ...base, json: "1", limit: "100", pid: String(pid), tags: tags.join(" ") });
      const data = await getJson(`${api}?${params}`, label);
      if (typeof data === "string") {
        // e.g. "Missing authentication. Go to api.rule34.xxx for more information"
        throw new SourceError(`${label}: ${data}`);
      }
      const posts = Array.isArray(data) ? data : (data && data.post) || [];
      return (Array.isArray(posts) ? posts : [posts]).map((p) => normalizeDapi(id, p));
    },
  };
}

const gelbooru = dapiSource({
  id: "gelbooru",
  label: "Gelbooru",
  api: "https://gelbooru.com/index.php",
  page: "https://gelbooru.com/index.php?page=post&s=view&id=",
  keyFields: { user: "gelbooruUser", key: "gelbooruKey" },
  randomMode: "sort",
});

const rule34 = dapiSource({
  id: "rule34",
  label: "Rule34",
  api: "https://api.rule34.xxx/index.php",
  page: "https://rule34.xxx/index.php?page=post&s=view&id=",
  keyFields: { user: "r34User", key: "r34Key" },
  // Rule34 pluralizes some count tags.
  tagMap: { "1girl": "1girls", "1boy": "1boy" },
  randomMode: "page",
});

export const SOURCES = { danbooru, gelbooru, rule34 };

export function pageUrlFor(post) {
  const src = SOURCES[post.source || "danbooru"] || danbooru;
  return src.pageUrl(post.id);
}

// Keep only what we need so localStorage history stays small.
export function slimPost(post) {
  return {
    key: post.key,
    source: post.source,
    id: post.id,
    rating: post.rating,
    img: post.img,
    full: post.full,
    thumb: post.thumb,
    artist: post.artist,
  };
}
