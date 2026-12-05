import {
  POSE_PRESETS, buildPlan, postMatches, fetchRandomBatch, postPageUrl, slimPost, DanbooruError, resetLearnedTagLimit,
} from "./danbooru.js";

const $ = (sel) => document.querySelector(sel);
const SETTINGS_KEY = "app.settings.v1";
const HISTORY_KEY = "app.history.v1";
const AGE_KEY = "app.age-ok";
const HISTORY_CAP = 500;

const DEFAULTS = {
  gender: "female",
  clothing: "clothed",
  solo: true,
  matureOnly: false,
  simpleBackground: false,
  poses: ["full_body"],
  interval: "30",
  display: "window",
  includeTags: "",
  excludeTags: "",
  tagLimit: "2",
  login: "",
  apiKey: "",
};

// ---------- storage ----------
const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
};

let settings = { ...DEFAULTS, ...load(SETTINGS_KEY, {}) };
let history = load(HISTORY_KEY, []); // newest last

// ---------- settings form ----------
const form = $("#settings-form");

function renderPoseChips() {
  const box = $("#pose-list");
  box.innerHTML = "";
  for (const p of POSE_PRESETS) {
    const label = document.createElement("label");
    label.innerHTML = `<input type="checkbox" name="poses" value="${p.id}"><span>${p.label}</span>`;
    box.appendChild(label);
  }
}

function fillForm() {
  for (const [key, value] of Object.entries(settings)) {
    const els = form.querySelectorAll(`[name="${key}"]`);
    els.forEach((el) => {
      if (el.type === "radio") el.checked = el.value === String(value);
      else if (el.type === "checkbox" && key === "poses") el.checked = value.includes(el.value);
      else if (el.type === "checkbox") el.checked = !!value;
      else el.value = value;
    });
  }
}

function readForm() {
  const fd = new FormData(form);
  const s = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    const el = form.querySelector(`[name="${key}"]`);
    if (!el) continue;
    if (key === "poses") s.poses = fd.getAll("poses");
    else if (el.type === "checkbox") s[key] = fd.has(key);
    else s[key] = fd.get(key) ?? DEFAULTS[key];
  }
  if (!s.poses.length) s.poses = ["any"];
  return s;
}

form.addEventListener("change", (e) => {
  // "Any pose" is exclusive with the specific poses.
  if (e.target.name === "poses") {
    const anyBox = form.querySelector('[name="poses"][value="any"]');
    if (e.target.value === "any" && e.target.checked) {
      form.querySelectorAll('[name="poses"]').forEach((b) => { if (b !== anyBox) b.checked = false; });
    } else if (e.target.checked) {
      anyBox.checked = false;
    }
  }
  if (e.target.name === "clothing" && e.target.value !== "clothed") {
    confirmAge().then((ok) => {
      if (!ok) form.querySelector('[name="clothing"][value="clothed"]').checked = true;
      settings = readForm(); save(SETTINGS_KEY, settings);
    });
    return;
  }
  if (["tagLimit", "login", "apiKey"].includes(e.target.name)) resetLearnedTagLimit();
  settings = readForm();
  save(SETTINGS_KEY, settings);
});

function confirmAge() {
  if (localStorage.getItem(AGE_KEY) === "1") return Promise.resolve(true);
  const dlg = $("#age-gate");
  return new Promise((resolve) => {
    dlg.addEventListener("close", () => {
      const ok = dlg.returnValue === "yes";
      if (ok) localStorage.setItem(AGE_KEY, "1");
      resolve(ok);
    }, { once: true });
    dlg.showModal();
  });
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  settings = readForm();
  save(SETTINGS_KEY, settings);
  if (settings.clothing !== "clothed" && !(await confirmAge())) return;
  startSession();
});

// ---------- fetching ----------
const queue = [];
let fetching = null;

function seenIds() {
  return new Set(history.map((p) => p.id));
}

function refill() {
  if (fetching) return fetching;
  fetching = (async () => {
    const seen = seenIds();
    queue.forEach((p) => seen.add(p.id));
    let emptyRounds = 0;
    while (queue.length < 4) {
      const poseId = settings.poses[Math.floor(Math.random() * settings.poses.length)];
      const pose = POSE_PRESETS.find((p) => p.id === poseId);
      const plan = buildPlan(settings, pose?.tag ?? null);
      const posts = await fetchRandomBatch(plan, { login: settings.login, apiKey: settings.apiKey });
      const fresh = posts.filter((p) => postMatches(p, plan) && !seen.has(p.id));
      // If every match has been seen before, allow repeats instead of failing.
      const usable = fresh.length ? fresh : posts.filter((p) => postMatches(p, plan));
      if (!usable.length) {
        if (++emptyRounds >= 5) {
          throw new DanbooruError("No matching images found. Try fewer filters or a different pose.");
        }
        continue;
      }
      emptyRounds = 0;
      for (const p of usable.slice(0, 20)) {
        seen.add(p.id);
        queue.push(slimPost(p));
      }
    }
    preload(queue[0]);
  })().finally(() => { fetching = null; });
  return fetching;
}

function preload(post) {
  if (!post) return;
  const img = new Image();
  img.referrerPolicy = "no-referrer";
  img.src = post.img;
}

// ---------- session ----------
const img = $("#pose-img");
const stageMsg = $("#stage-msg");
let list = [];   // posts shown this session
let idx = -1;
let remaining = 0;
let lastTick = 0;
let paused = false;
let loading = false;
let timerHandle = null;
let flip = false;
let loadFailures = 0;
let gray = false;
let viewer = null; // separate window used in "window" display mode

const windowMode = () => settings.display === "window";

// Danbooru blocks its images from being embedded in other sites, but opening the
// image itself in a window works. The viewer is a named window we navigate.
function openViewer() {
  if (viewer && !viewer.closed) return viewer;
  const w = Math.round(screen.availWidth / 2);
  const features = `popup,width=${w},height=${screen.availHeight},left=${screen.availWidth - w},top=0`;
  viewer = window.open("about:blank", "pose-viewer", features);
  try {
    viewer.document.title = "Pose viewer";
    viewer.document.body.style.cssText = "background:#000;color:#999;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0";
    viewer.document.body.textContent = "Finding a pose…";
  } catch {}
  return viewer;
}

function showView(id) {
  $("#setup").hidden = id !== "setup";
  $("#session").hidden = id !== "session";
}

function startSession() {
  list = [];
  idx = -1;
  queue.length = 0;
  paused = false;
  if (windowMode()) openViewer(); // must happen during the Start click
  document.body.classList.toggle("window-mode", windowMode());
  showView("session");
  updatePauseUi();
  next();
}

function stopSession() {
  clearInterval(timerHandle);
  timerHandle = null;
  img.removeAttribute("src");
  if (viewer && !viewer.closed) viewer.close();
  viewer = null;
  showView("setup");
}

async function next() {
  if (idx < list.length - 1) {
    idx++;
    return show();
  }
  if (!queue.length) {
    setMessage("Finding a pose…");
    loading = true;
    try {
      await refill();
    } catch (err) {
      loading = false;
      setMessage(err instanceof DanbooruError ? err.message : `Something went wrong: ${err.message}`, true);
      return;
    }
  }
  const post = queue.shift();
  list.push(post);
  idx = list.length - 1;
  history.push({ ...post, viewedAt: Date.now() });
  if (history.length > HISTORY_CAP) history = history.slice(-HISTORY_CAP);
  save(HISTORY_KEY, history);
  show();
  refill().catch(() => {}); // keep the queue warm in the background
}

function prev() {
  if (idx > 0) {
    idx--;
    show();
  }
}

function show() {
  const post = list[idx];
  if (!post) return;
  updatePostInfo(post);
  if (windowMode()) return showInViewer(post);
  loading = true;
  setMessage("Loading…");
  img.classList.add("hidden");
  img.onload = () => {
    loading = false;
    loadFailures = 0;
    setMessage(null);
    img.classList.remove("hidden");
    resetTimer();
  };
  img.onerror = () => {
    // Try the original file before giving up on this post.
    if (post.full && img.src !== post.full) {
      img.src = post.full;
      return;
    }
    loading = false;
    loadFailures++;
    if (loadFailures >= 3) {
      setMessage(
        `Images aren't loading (${loadFailures} failed in a row), but Danbooru's search works. ` +
        "The image server may be blocking them. Open your browser's developer tools (F12) → Network, " +
        "press Next, and check the status of the failed cdn.donmai.us request.", true);
      return;
    }
    setMessage("Image failed to load — skipping…");
    setTimeout(next, 800);
  };
  img.src = post.img;
  applyImageFx();
}

function updatePostInfo(post) {
  const link = $("#post-link");
  link.href = postPageUrl(post);
  link.textContent = `#${post.id}${post.artist ? ` · ${post.artist}` : ""} ↗`;
  $("#counter").textContent = `${idx + 1} / ${list.length}`;
  $("#btn-prev").disabled = idx === 0;
}

function showInViewer(post) {
  loading = false;
  img.removeAttribute("src");
  img.classList.add("hidden");
  if (!viewer || viewer.closed) {
    // Browsers only allow opening a window in response to a click or key press,
    // so if the timer advanced while the viewer was closed, wait for the user.
    if (!paused) togglePause();
    $("#viewer-panel").hidden = false;
    $("#viewer-status").textContent = "The viewer window is closed.";
    return;
  }
  viewer.location.href = post.img;
  $("#viewer-panel").hidden = false;
  $("#viewer-status").textContent = "Pose is showing in the viewer window.";
  setMessage(null);
  resetTimer();
}

function reopenViewer() {
  openViewer();
  if (!viewer) {
    $("#viewer-status").textContent = "Your browser blocked the viewer window. Allow pop-ups for this site, then try again.";
    return;
  }
  if (paused) togglePause();
  show();
}

function setMessage(text, isError = false) {
  if (text) $("#viewer-panel").hidden = true;
  stageMsg.hidden = !text;
  stageMsg.textContent = text || "";
  stageMsg.classList.toggle("error", isError);
}

// ---------- timer ----------
function resetTimer() {
  const total = Number(settings.interval);
  remaining = total;
  lastTick = performance.now();
  clearInterval(timerHandle);
  renderTimer();
  if (!total) return;
  timerHandle = setInterval(tick, 100);
}

function tick() {
  const now = performance.now();
  const dt = (now - lastTick) / 1000;
  lastTick = now;
  if (paused || loading) return;
  remaining -= dt;
  if (remaining <= 0) {
    clearInterval(timerHandle);
    remaining = 0;
    renderTimer();
    next();
    return;
  }
  renderTimer();
}

function renderTimer() {
  const total = Number(settings.interval);
  const el = $("#timer");
  if (!total) {
    el.textContent = "∞";
    $("#progress-bar").style.width = "0%";
    return;
  }
  const secs = Math.ceil(remaining);
  el.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  el.classList.toggle("warn", remaining <= 5 && total > 10);
  $("#progress-bar").style.width = `${(1 - remaining / total) * 100}%`;
}

function togglePause() {
  paused = !paused;
  updatePauseUi();
}

function updatePauseUi() {
  $("#btn-pause").textContent = paused ? "▶" : "❚❚";
  $("#paused-badge").hidden = !paused;
}

function applyImageFx() {
  img.style.transform = flip ? "scaleX(-1)" : "";
  img.style.filter = gray ? "grayscale(1)" : "";
  $("#btn-flip").classList.toggle("on", flip);
  $("#btn-gray").classList.toggle("on", gray);
}

// ---------- history drawer ----------
function openHistory() {
  const grid = $("#history-grid");
  grid.innerHTML = "";
  $("#history-empty").hidden = history.length > 0;
  for (const post of [...history].reverse()) {
    const a = document.createElement("a");
    a.href = postPageUrl(post);
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.title = `#${post.id}${post.artist ? ` by ${post.artist}` : ""}`;
    const t = document.createElement("img");
    t.loading = "lazy";
    t.referrerPolicy = "no-referrer";
    t.src = post.thumb;
    t.alt = a.title;
    t.onerror = () => { t.remove(); a.textContent = `#${post.id}`; a.classList.add("text-tile"); };
    a.appendChild(t);
    grid.appendChild(a);
  }
  $("#history").hidden = false;
  if (!$("#session").hidden && !paused) togglePause();
}

$("#history-close").onclick = () => { $("#history").hidden = true; };
$("#history-clear").onclick = () => {
  if (!confirm("Clear all history?")) return;
  history = [];
  save(HISTORY_KEY, history);
  openHistory();
};
$("#open-history-setup").onclick = openHistory;

// ---------- controls ----------
const withViewer = (fn) => () => {
  if (windowMode() && (!viewer || viewer.closed)) openViewer();
  fn();
};
$("#btn-next").onclick = withViewer(next);
$("#btn-prev").onclick = withViewer(prev);
$("#btn-viewer").onclick = reopenViewer;
$("#btn-pause").onclick = togglePause;
$("#btn-stop").onclick = stopSession;
$("#btn-flip").onclick = () => { flip = !flip; applyImageFx(); };
$("#btn-gray").onclick = () => { gray = !gray; applyImageFx(); };
$("#btn-history").onclick = openHistory;
$("#stage").addEventListener("dblclick", togglePause);

document.addEventListener("keydown", (e) => {
  if ($("#session").hidden || e.target.matches("input, select, textarea")) return;
  if (!$("#history").hidden) {
    if (e.key === "Escape" || e.key === "h") $("#history").hidden = true;
    return;
  }
  switch (e.key) {
    case "ArrowRight": withViewer(next)(); break;
    case "ArrowLeft": withViewer(prev)(); break;
    case " ": e.preventDefault(); togglePause(); break;
    case "f": $("#btn-flip").click(); break;
    case "g": $("#btn-gray").click(); break;
    case "h": openHistory(); break;
    case "Escape": stopSession(); break;
  }
});

// Swipe left = next, swipe right = previous.
let touchStart = null;
$("#stage").addEventListener("touchstart", (e) => {
  const t = e.changedTouches[0];
  touchStart = { x: t.clientX, y: t.clientY, time: Date.now() };
}, { passive: true });
$("#stage").addEventListener("touchend", (e) => {
  if (!touchStart) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touchStart.x;
  const dy = t.clientY - touchStart.y;
  const fast = Date.now() - touchStart.time < 600;
  touchStart = null;
  if (fast && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    if (dx < 0) next(); else prev();
  }
}, { passive: true });

// ---------- init ----------
renderPoseChips();
fillForm();
