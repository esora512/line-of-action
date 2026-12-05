// Danbooru query building + client-side filtering.
//
// Anonymous Danbooru accounts may only search 2 tags at a time. To support richer
// filters we send the most selective tags to the server and check every other
// required/excluded tag locally against each post's tag_string.

export const DANBOORU = "https://danbooru.donmai.us";

// Always excluded, regardless of settings. Danbooru has no explicit "adult" tag,
// so we remove anything tagged as a minor / youthful plus content useless for posing.
export const HARD_BLACKLIST = [
  "loli", "shota", "child", "female_child", "male_child", "toddler", "aged_down",
  "guro", "comic", "4koma", "text_focus",
];

// Excluded when "Clothed" is selected.
const NUDITY_TAGS = [
  "nude", "completely_nude", "topless", "bottomless", "nipples", "pussy", "penis",
  "convenient_censoring", "naked_shirt", "naked_towel",
];

// Excluded whenever nudity is allowed — we want figure studies, not sex scenes.
const SEXUAL_TAGS = [
  "sex", "masturbation", "cum", "penetration", "fellatio", "paizuri", "handjob",
  "sex_toy", "vaginal", "anal", "pussy_juice", "after_sex", "erection", "censored",
  "mosaic_censoring", "bar_censor", "rape", "tentacle_sex", "group_sex",
];

const PLAYABLE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif"]);

export const POSE_PRESETS = [
  { id: "full_body", label: "Full body", tag: "full_body" },
  { id: "standing", label: "Standing", tag: "standing" },
  { id: "sitting", label: "Sitting", tag: "sitting" },
  { id: "lying", label: "Lying down", tag: "lying" },
  { id: "dynamic", label: "Dynamic pose", tag: "dynamic_pose" },
  { id: "fighting", label: "Fighting stance", tag: "fighting_stance" },
  { id: "contrapposto", label: "Contrapposto", tag: "contrapposto" },
  { id: "foreshortening", label: "Foreshortening", tag: "foreshortening" },
  { id: "from_behind", label: "From behind", tag: "from_behind" },
  { id: "sketch", label: "Sketches / pose drawings", tag: "sketch" },
  { id: "reference_sheet", label: "Reference sheets", tag: "reference_sheet" },
  { id: "any", label: "Any pose", tag: null },
];

const splitTags = (s) =>
  (s || "").toLowerCase().split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);

/**
 * Turn settings into a search plan.
 * @returns {{server: string[], required: string[], excluded: string[], ratings: Set<string>}}
 */
export function buildPlan(settings, poseTag) {
  // Ordered roughly from rarest to most common, so the server gets the
  // most selective tags and local filtering discards as little as possible.
  const required = [];
  required.push(...splitTags(settings.includeTags));
  if (poseTag) required.push(poseTag);
  if (settings.clothing === "nude") required.push("nude");
  if (settings.matureOnly) {
    if (settings.gender === "female") required.push("mature_female");
    else if (settings.gender === "male") required.push("mature_male");
  }
  if (settings.simpleBackground) required.push("simple_background");
  if (settings.gender === "female") required.push("1girl");
  if (settings.gender === "male") required.push("1boy");
  if (settings.solo) required.push("solo");

  const unique = [...new Set(required)];
  // One slot of Danbooru's tag limit goes to the random:N metatag.
  const limit = Math.max(0, (Number(settings.tagLimit) || 2) - 1);

  const excluded = new Set([...HARD_BLACKLIST, ...splitTags(settings.excludeTags)]);
  if (settings.clothing === "clothed") NUDITY_TAGS.forEach((t) => excluded.add(t));
  else SEXUAL_TAGS.forEach((t) => excluded.add(t));
  if (settings.gender === "female") excluded.add("1boy");
  if (settings.gender === "male") excluded.add("1girl");
  unique.forEach((t) => excluded.delete(t));

  const ratings =
    settings.clothing === "clothed" ? new Set(["g", "s"]) :
    settings.clothing === "nude" ? new Set(["s", "q", "e"]) :
    new Set(["g", "s", "q", "e"]);

  return { server: unique.slice(0, limit), required: unique, excluded: [...excluded], ratings };
}

export function postMatches(post, plan) {
  if (!post || post.is_deleted || post.is_banned) return false;
  if (!post.file_url && !post.large_file_url) return false; // hidden / restricted posts
  if (!PLAYABLE_EXT.has(String(post.file_ext).toLowerCase())) return false;
  if (!plan.ratings.has(post.rating)) return false;
  const tags = new Set(String(post.tag_string || "").split(" "));
  for (const t of plan.required) if (!tags.has(t)) return false;
  for (const t of plan.excluded) if (tags.has(t)) return false;
  return true;
}

export class DanbooruError extends Error {}

// The random:N metatag counts toward Danbooru's tag limit. When a search is rejected for too many tags, drop the least
// selective tag and retry; every required tag is still checked locally, so results
// stay correct. The number that worked is remembered for later visits.
const MAX_TAGS_KEY = "app.danbooru-max-tags.v2";
let learnedMax = Number(localStorage.getItem(MAX_TAGS_KEY)) || Infinity;

const isTagLimitError = (status, msg) => status === 422 && /more than \d+ tags/i.test(msg);

export async function fetchRandomBatch(plan, auth = {}) {
  let tags = plan.server.slice(0, learnedMax);
  for (;;) {
    // Use the random:N metatag rather than random=true: the latter answers with a
    // redirect that lacks CORS headers, which Chrome refuses to follow.
    const params = new URLSearchParams({ tags: [...tags, "random:100"].join(" "), limit: "100" });
    if (auth.login && auth.apiKey) {
      params.set("login", auth.login);
      params.set("api_key", auth.apiKey);
    }
    let res;
    try {
      res = await fetch(`${DANBOORU}/posts.json?${params}`, { credentials: "omit" });
    } catch (e) {
      // Danbooru's error responses lack CORS headers, so a rejected tag count
      // surfaces as a network error. Retry with fewer tags before giving up.
      if (tags.length > 0) {
        tags = tags.slice(0, -1);
        learnedMax = tags.length;
        try { localStorage.setItem(MAX_TAGS_KEY, String(learnedMax)); } catch {}
        continue;
      }
      throw new DanbooruError("Couldn't reach Danbooru. Check your connection, or whether Danbooru is down.");
    }
    if (res.ok) {
      const posts = await res.json();
      return Array.isArray(posts) ? posts : [];
    }
    let msg = `Danbooru returned HTTP ${res.status}.`;
    try {
      const body = await res.json();
      if (body && body.message) msg = `Danbooru: ${body.message}`;
    } catch {}
    if (isTagLimitError(res.status, msg) && tags.length > 0) {
      tags = tags.slice(0, -1);
      learnedMax = tags.length;
      try { localStorage.setItem(MAX_TAGS_KEY, String(learnedMax)); } catch {}
      continue;
    }
    throw new DanbooruError(msg);
  }
}

// Call when the user changes account/limit settings so we re-probe the real limit.
export function resetLearnedTagLimit() {
  learnedMax = Infinity;
  try { localStorage.removeItem(MAX_TAGS_KEY); } catch {}
}

export const postPageUrl = (post) => `${DANBOORU}/posts/${post.id}`;

// Keep only what we need so localStorage history stays small.
export function slimPost(post) {
  return {
    id: post.id,
    rating: post.rating,
    w: post.image_width,
    h: post.image_height,
    img: post.large_file_url || post.file_url,
    full: post.file_url || post.large_file_url,
    thumb: post.preview_file_url || post.large_file_url || post.file_url,
    artist: (post.tag_string_artist || "").split(" ").filter(Boolean).join(", "),
  };
}
