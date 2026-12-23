import { useSyncExternalStore } from "react";
import { openVideo, withVideo, grabThumb, grabStill, meanDiff } from "./video";
import {
  exportGif,
  exportMp4,
  exportWebm,
  exportPng,
  exportPngZip,
} from "./exporters";

// All app state lives here. The UI and the window.vf scripting API both call
// these actions, so anything a person can do, a script can do too.

export const FPS_PRESETS = [0.5, 1, 2, 5, 10, "all"];
export const CROPS = {
  original: null,
  "1:1": 1,
  "4:5": 4 / 5,
  "9:16": 9 / 16,
  "16:9": 16 / 9,
};
export const MIN_HOLD = 0.02;
export const WIDTHS = [360, 540, 720, 1080];
const MAX_PIXELS = 1920 * 1080; // what the MP4 encoder settings allow

// The widest export that keeps the video's own detail.
export const fullWidth = (source) =>
  Math.round(
    (source.width *
      Math.min(1, Math.sqrt(MAX_PIXELS / (source.width * source.height)))) /
      2
  ) * 2;

const initial = {
  source: null, // { name, url, duration, width, height, fps }
  loading: false,
  error: null,
  pullFps: 1,
  pull: { running: false, done: 0, total: 0 },
  frames: [], // { id, t, thumb, probe, motion }
  previews: {}, // full-size stills for the preview, keyed by t
  hideMotion: true,
  motionThreshold: 6,
  // { id, from, t, thumb, hold }. from is the time of the grid frame it was
  // picked from (kept through nudges, so the grid stays marked); hold null
  // means defaultHold.
  timeline: [],
  past: [], // earlier timelines, for undo
  future: [], // undone timelines, for redo
  restored: 0, // frames brought back from the last session with this video
  peekT: null, // a grid frame being looked at, shown in place of the loop
  selectedId: null,
  defaultHold: 0.4,
  crop: "original",
  cropOffset: { x: 0, y: 0 }, // where the crop box sits, each -1..1, 0 centered
  playback: "loop", // loop | pingpong | reverse
  playing: true, // whether the preview is running
  playIndex: 0, // position in sequence() the preview is showing
  repeat: 0, // GIF: 0 forever, -1 once, n times
  videoLoops: 1, // MP4 and WebM: how many times the loop plays
  exportFormat: "mp4", // gif | mp4 | webm | png (a zip of PNGs)
  exportWidth: 1080,
  exporting: null, // { progress }
  lastExport: null, // { url, name, bytes, format, width, height, frames, duration }
};

let state = initial;
const listeners = new Set();

export function getState() {
  return state;
}

const clampOffset = (o = {}) => ({
  x: Math.max(-1, Math.min(1, Number(o.x) || 0)),
  y: Math.max(-1, Math.min(1, Number(o.y) || 0)),
});

export function set(patch) {
  patch = typeof patch === "function" ? patch(state) : patch;
  // A new crop starts centered, unless the same patch places it.
  if ("cropOffset" in patch)
    patch = { ...patch, cropOffset: clampOffset(patch.cropOffset) };
  else if ("crop" in patch && patch.crop !== state.crop)
    patch = { ...patch, cropOffset: { x: 0, y: 0 } };
  state = { ...state, ...patch };
  if (autosaveKey && SAVED.some((k) => k in patch)) autosave();
  listeners.forEach((l) => l());
}

// ---------- undo & autosave ----------

let lastEdit = { key: null, at: 0 };

// set() for timeline changes, so they can be undone. Edits with the same key in
// quick succession (dragging a hold) undo as one.
function edit(patch, key) {
  const before = state.timeline;
  set(patch);
  if (state.timeline === before) return;
  const now = Date.now();
  const merge = key && key === lastEdit.key && now - lastEdit.at < 600;
  lastEdit = { key, at: now };
  set((s) => ({
    past: merge ? s.past : [...s.past.slice(-99), before],
    future: [],
  }));
}

export function undo() {
  const { past, future, timeline } = state;
  if (!past.length) return;
  lastEdit = { key: null, at: 0 };
  set({
    timeline: past.at(-1),
    past: past.slice(0, -1),
    future: [timeline, ...future],
  });
}

export function redo() {
  const { past, future, timeline } = state;
  if (!future.length) return;
  lastEdit = { key: null, at: 0 };
  set({
    timeline: future[0],
    past: [...past, timeline],
    future: future.slice(1),
  });
}

// Each video's picks and settings are kept in localStorage, so a reload or
// opening another video loses nothing. Off until that video has been restored.
let autosaveKey = null;
const SAVED = [
  "timeline",
  "defaultHold",
  "playback",
  "repeat",
  "videoLoops",
  "crop",
  "cropOffset",
  "exportWidth",
  "exportFormat",
];

function autosave() {
  try {
    const data = { ...timelineData(), exportFormat: state.exportFormat };
    localStorage.setItem(autosaveKey, JSON.stringify(data));
  } catch {
    // Storage full or blocked: the session still works, it just isn't kept.
  }
}

async function restore(source) {
  const key = `video-frames:${source.name}:${source.duration.toFixed(2)}:${source.width}x${source.height}`;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved) {
      const count = await importTimeline(saved);
      if (state.source !== source) return;
      if (["mp4", "webm", "gif", "png"].includes(saved.exportFormat))
        set({ exportFormat: saved.exportFormat });
      set({ restored: count, past: [], future: [] });
    }
  } catch {
    // A damaged entry is ignored and overwritten by the next change.
  }
  if (state.source === source) autosaveKey = key;
}

function subscribe(l) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useStore(selector = (s) => s) {
  return useSyncExternalStore(subscribe, () => selector(state));
}

let nextId = 1;
const uid = (p) => `${p}${nextId++}`;
const round2 = (n) => Math.round(n * 100) / 100;

// ---------- loading & pulling ----------

// The preset that gives closest to ~150 frames for this clip.
export function suggestedFps(duration) {
  const target = 150 / duration;
  const numeric = FPS_PRESETS.filter((p) => p !== "all");
  return numeric.reduce((best, p) =>
    Math.abs(Math.log(p / target)) < Math.abs(Math.log(best / target))
      ? p
      : best
  );
}

export function frameCountFor(fps, source = state.source) {
  if (!source) return 0;
  const rate = fps === "all" ? source.fps : fps;
  return Math.floor(source.duration * rate) + 1;
}

let pullToken = 0;

export async function loadVideo(src, name) {
  cancelPull();
  cancelExport();
  autosaveKey = null;
  if (src instanceof File || src instanceof Blob) {
    name = name || src.name || "video";
    src = URL.createObjectURL(src);
  }
  name = name || decodeURIComponent(String(src).split("/").pop().split("?")[0]);
  state.frames.forEach((f) => URL.revokeObjectURL(f.thumb));
  Object.values(state.previews).forEach((url) => URL.revokeObjectURL(url));
  set({ ...initial, loading: true });
  try {
    const info = await withVideo(() => openVideo(src));
    const source = { name, url: src, ...info };
    set({
      source,
      loading: false,
      pullFps: suggestedFps(info.duration),
      exportWidth: fullWidth(source),
    });
    await restore(source);
    await pullFrames();
    return source;
  } catch (e) {
    set({ loading: false, error: e.message });
    throw e;
  }
}

export async function pullFrames(fps = state.pullFps) {
  const { source } = state;
  if (!source) throw new Error("Load a video first.");
  const token = ++pullToken;
  const rate = fps === "all" ? source.fps : fps;
  const total = frameCountFor(fps);
  // Keep thumbnails that the timeline, or an undo step, still shows.
  const inUse = new Set(
    [state.timeline, ...state.past, ...state.future]
      .flat()
      .map((it) => it.thumb)
  );
  state.frames.forEach((f) => {
    if (!inUse.has(f.thumb)) URL.revokeObjectURL(f.thumb);
  });
  set({
    pullFps: fps,
    frames: [],
    peekT: null,
    pull: { running: true, done: 0, total },
  });
  const batch = [];
  for (let i = 0; i < total; i++) {
    if (token !== pullToken) return;
    // Sample in the middle of each frame's display time to avoid boundary rounding.
    const t = Math.min(i / rate + 0.5 / source.fps, source.duration - 0.05);
    const { url, probe, motion } = await withVideo((v) => grabThumb(v, t));
    if (token !== pullToken) return URL.revokeObjectURL(url);
    batch.push({ id: uid("f"), t, thumb: url, probe, motion: round2(motion) });
    if (batch.length >= 4 || i === total - 1) {
      const add = batch.splice(0);
      set((s) => ({
        frames: [...s.frames, ...add],
        pull: { ...s.pull, done: i + 1 },
      }));
    }
  }
  set((s) => ({ pull: { ...s.pull, running: false } }));
  return state.frames.length;
}

const loadingPreviews = new Set();

export async function loadPreview(t) {
  const { source, previews } = state;
  const key = `${source?.url} ${t}`;
  if (!source || previews[t] || loadingPreviews.has(key)) return;
  loadingPreviews.add(key);
  try {
    const url = await withVideo((v) => grabStill(v, t));
    if (state.source !== source) return URL.revokeObjectURL(url);
    const previews = { ...state.previews, [t]: url };
    // Each still is a few hundred KB; keep the newest 200.
    for (const old of Object.keys(previews).slice(0, -200)) {
      URL.revokeObjectURL(previews[old]);
      delete previews[old];
    }
    set({ previews });
  } finally {
    loadingPreviews.delete(key);
  }
}

export function peek(t) {
  if (t !== state.peekT) set({ peekT: t });
}

export function cancelPull() {
  pullToken++;
  if (state.pull.running) set((s) => ({ pull: { ...s.pull, running: false } }));
}

export const isMoving = (f, s = state) => f.motion > s.motionThreshold;

export function visibleFrames(s = state) {
  return s.hideMotion ? s.frames.filter((f) => !isMoving(f, s)) : s.frames;
}

// ---------- picking & timeline ----------

function insertByTime(timeline, item) {
  // After the last item that comes earlier in the video, so picks land in video order.
  let at = 0;
  timeline.forEach((it, i) => {
    if (it.t <= item.t) at = i + 1;
  });
  return [...timeline.slice(0, at), item, ...timeline.slice(at)];
}

const sameTime = (a, b) => a != null && Math.abs(a - b) < 0.001;

export const isPicked = (frame, timeline = state.timeline) =>
  timeline.some((it) => sameTime(it.from, frame.t));

const framesById = (ids, s = state) =>
  [].concat(ids).flatMap((id) => s.frames.find((f) => f.id === id) ?? []);

export function pick(frameIds) {
  edit((s) => {
    let timeline = s.timeline;
    for (const f of framesById(frameIds, s)) {
      if (isPicked(f, timeline)) continue;
      timeline = insertByTime(timeline, {
        id: uid("c"),
        from: f.t,
        t: f.t,
        thumb: f.thumb,
        hold: null,
      });
    }
    return timeline === s.timeline ? {} : { timeline };
  });
}

export function unpick(frameIds) {
  const frames = framesById(frameIds);
  edit((s) => {
    const timeline = s.timeline.filter(
      (it) => !frames.some((f) => sameTime(it.from, f.t))
    );
    return timeline.length === s.timeline.length ? {} : { timeline };
  });
}

export function togglePick(frameId) {
  const [frame] = framesById(frameId);
  if (frame && isPicked(frame)) unpick(frameId);
  else pick(frameId);
}

// Pick every visible frame between two frames (inclusive), for Shift-click.
export function pickRange(fromId, toId) {
  const list = visibleFrames();
  const a = list.findIndex((f) => f.id === fromId);
  const b = list.findIndex((f) => f.id === toId);
  if (a < 0 || b < 0) return pick(toId);
  pick(list.slice(Math.min(a, b), Math.max(a, b) + 1).map((f) => f.id));
}

// Pick one frame from each pause: a run of still frames lasting at least
// minSeconds. Takes the middle of the run, the moment furthest from any
// motion, and skips a pause that looks the same as the one before it.
export function pickPauses(minSeconds = 1.5) {
  const { frames, source, pullFps, motionThreshold } = state;
  if (!frames.length) return 0;
  const rate = pullFps === "all" ? source.fps : pullFps;
  const minRun = Math.max(1, Math.ceil(minSeconds * rate));
  const picks = [];
  let run = [];
  const flush = () => {
    if (run.length >= minRun) {
      const mid = run[Math.floor(run.length / 2)];
      const prev = picks[picks.length - 1];
      if (!prev || meanDiff(prev.probe, mid.probe) > motionThreshold)
        picks.push(mid);
    }
    run = [];
  };
  for (const f of frames) {
    if (isMoving(f)) flush();
    else run.push(f);
  }
  flush();
  pick(picks.map((f) => f.id));
  return picks.length;
}

export function clearTimeline() {
  if (!state.timeline.length) return;
  edit({ timeline: [], selectedId: null });
}

export function select(id) {
  set({ selectedId: id });
}

export function holdOf(item, s = state) {
  return item.hold ?? s.defaultHold;
}

export function setHold(id, seconds) {
  const hold = seconds == null ? null : Math.max(MIN_HOLD, round2(seconds));
  edit(
    (s) => ({
      timeline: s.timeline.map((it) => (it.id === id ? { ...it, hold } : it)),
    }),
    `hold:${id}`
  );
}

export function setDefaultHold(seconds) {
  set({ defaultHold: Math.max(MIN_HOLD, round2(seconds)) });
}

export function moveItem(id, toIndex) {
  edit((s) => {
    const from = s.timeline.findIndex((it) => it.id === id);
    if (from < 0 || from === toIndex) return {};
    const timeline = [...s.timeline];
    const [item] = timeline.splice(from, 1);
    timeline.splice(Math.max(0, Math.min(toIndex, timeline.length)), 0, item);
    return { timeline };
  });
}

export function duplicate(id) {
  edit((s) => {
    const i = s.timeline.findIndex((it) => it.id === id);
    if (i < 0) return {};
    const copy = { ...s.timeline[i], id: uid("c"), from: null };
    const timeline = [...s.timeline];
    timeline.splice(i + 1, 0, copy);
    return { timeline, selectedId: copy.id };
  });
}

export function remove(id) {
  edit((s) => ({
    timeline: s.timeline.filter((it) => it.id !== id),
    selectedId: s.selectedId === id ? null : s.selectedId,
  }));
}

// Move a timeline frame earlier or later by whole video frames.
export async function nudge(id, steps) {
  const item = state.timeline.find((it) => it.id === id);
  if (!item || !state.source) return;
  const { fps, duration } = state.source;
  const t = Math.max(
    0.5 / fps,
    Math.min(item.t + steps / fps, duration - 0.05)
  );
  const { url } = await withVideo((v) => grabThumb(v, t));
  edit(
    (s) => ({
      timeline: s.timeline.map((it) =>
        it.id === id ? { ...it, t, thumb: url } : it
      ),
    }),
    `nudge:${id}`
  );
}

// ---------- playback & export ----------

// The frames in play order, as { id, t, thumb, hold }. Cached so React
// subscribers get the same array until the inputs change.
let seqCache = { key: [], value: [] };
export function sequence(s = state) {
  const key = [s.timeline, s.defaultHold, s.playback];
  if (key.every((k, i) => k === seqCache.key[i])) return seqCache.value;
  seqCache = { key, value: buildSequence(s) };
  return seqCache.value;
}

function buildSequence(s) {
  const items = s.timeline.map((it) => ({
    id: it.id,
    t: it.t,
    thumb: it.thumb,
    hold: holdOf(it, s),
  }));
  if (s.playback === "reverse") return items.reverse();
  if (s.playback === "pingpong" && items.length > 2)
    return [...items, ...items.slice(1, -1).reverse()];
  return items;
}

const baseName = () => (state.source?.name || "frames").replace(/\.[^.]+$/, "");

function saveFile(url, name) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
}

let frameUrl = null; // only the last saved frame is kept in memory

// One timeline frame as a PNG, with the current crop and width.
export async function saveFrame(id, { download = true } = {}) {
  const item = state.timeline.find((it) => it.id === id);
  if (!item) throw new Error("Pick a frame on the timeline first.");
  const { exportWidth: width, crop, cropOffset } = state;
  const aspect = { aspect: CROPS[crop], offset: cropOffset };
  const out = await exportPng(item.t, { width, aspect });
  if (frameUrl) URL.revokeObjectURL(frameUrl);
  frameUrl = URL.createObjectURL(out.blob);
  const file = {
    url: frameUrl,
    name: `${baseName()}-${item.t.toFixed(2)}s.png`,
    bytes: out.blob.size,
    width: out.width,
    height: out.height,
  };
  if (download) saveFile(file.url, file.name);
  return file;
}

export function playingFrame(s = state) {
  const seq = sequence(s);
  return seq[s.playIndex % Math.max(seq.length, 1)];
}

export function advance() {
  set((s) => ({
    playIndex: (s.playIndex + 1) % Math.max(sequence(s).length, 1),
  }));
}

export const play = () => set({ playing: true });
export const pause = () => set({ playing: false });

// ---------- timeline files ----------

// The picked frames and how they play, as plain data. The video itself isn't
// included: open it first, then load this onto it.
export function timelineData() {
  const { source, timeline } = state;
  if (!source) throw new Error("Open a video first.");
  return {
    version: 1,
    video: {
      name: source.name,
      duration: source.duration,
      width: source.width,
      height: source.height,
      fps: source.fps,
    },
    settings: {
      defaultHold: state.defaultHold,
      playback: state.playback,
      repeat: state.repeat,
      videoLoops: state.videoLoops,
      crop: state.crop,
      cropOffset: state.cropOffset,
      exportWidth: state.exportWidth,
    },
    // In timeline order. hold null means settings.defaultHold.
    // from is only written when it differs from t (nudged or duplicated).
    frames: timeline.map(({ t, hold, from }) =>
      from === t ? { t, hold } : { t, hold, from }
    ),
  };
}

export function exportTimeline({ download = true } = {}) {
  const data = timelineData();
  if (download) {
    const json = JSON.stringify(data, null, 2) + "\n";
    const url = URL.createObjectURL(
      new Blob([json], { type: "application/json" })
    );
    saveFile(url, `${baseName()}-timeline-${state.playback}.json`);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return data;
}

// Replace the timeline with a saved one. Takes the object or its JSON text.
export async function importTimeline(input) {
  const { source } = state;
  if (!source)
    throw new Error("Open the video first, then import its timeline.");
  let data = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      throw new Error("That file isn't valid JSON.");
    }
  }
  const valid = (f) =>
    Number.isFinite(f?.t) &&
    f.t >= 0 &&
    (f.hold == null || Number.isFinite(f.hold));
  if (data?.version !== 1 || !data.frames?.every?.(valid))
    throw new Error("That isn't a timeline file from this app.");
  if (data.frames.some((f) => f.t > source.duration))
    throw new Error("That file has frames past the end of this video.");

  const timeline = [];
  for (const item of data.frames) {
    const { t, hold } = item;
    const pulled = state.frames.find((f) => Math.abs(f.t - t) < 0.001);
    const thumb =
      pulled?.thumb ?? (await withVideo((v) => grabThumb(v, t))).url;
    if (state.source !== source) return 0; // another video was opened
    timeline.push({
      id: uid("c"),
      from: "from" in item ? item.from : t,
      t,
      thumb,
      hold: hold == null ? null : Math.max(MIN_HOLD, round2(hold)),
    });
  }

  // Settings are optional; anything unrecognized is left as it is.
  const s = data.settings ?? {};
  const patch = { timeline, selectedId: null, playIndex: 0 };
  if (Number.isFinite(s.defaultHold))
    patch.defaultHold = Math.max(MIN_HOLD, round2(s.defaultHold));
  if (["loop", "pingpong", "reverse"].includes(s.playback))
    patch.playback = s.playback;
  if (Number.isInteger(s.repeat)) patch.repeat = s.repeat;
  if (Number.isInteger(s.videoLoops))
    patch.videoLoops = Math.max(1, Math.min(20, s.videoLoops));
  if (Object.hasOwn(CROPS, s.crop)) {
    patch.crop = s.crop;
    patch.cropOffset = s.cropOffset;
  }
  if (
    Number.isInteger(s.exportWidth) &&
    s.exportWidth >= WIDTHS[0] &&
    s.exportWidth <= 1920
  )
    patch.exportWidth = s.exportWidth;
  edit(patch);
  return timeline.length;
}

// ---------- export ----------

let cancelled = false;

export function cancelExport() {
  if (state.exporting) cancelled = true;
}

// Resolves to null if the export is cancelled.
export async function exportAnimation({ download = true } = {}) {
  const seq = sequence();
  if (!seq.length) throw new Error("Pick some frames first.");
  if (state.exporting) throw new Error("An export is already running.");
  const { exportFormat: format, exportWidth: width, crop, repeat } = state;
  // A video file plays once, so repeats are written into it.
  const loops = format === "mp4" || format === "webm" ? state.videoLoops : 1;
  const frames = Array.from({ length: loops }, () => seq).flat();
  const stop = () => {
    if (cancelled) throw new Error("Export cancelled.");
  };
  cancelled = false;
  set({ exporting: { progress: 0 }, error: null });
  try {
    const onProgress = (progress) => {
      stop();
      set({ exporting: { progress } });
    };
    const aspect = { aspect: CROPS[crop], offset: state.cropOffset };
    const opts = { width, aspect, repeat, onProgress };
    const exporter =
      { mp4: exportMp4, webm: exportWebm, png: exportPngZip }[format] ||
      exportGif;
    const { blob, width: w, height: h } = await exporter(frames, opts);
    stop();
    if (state.lastExport) URL.revokeObjectURL(state.lastExport.url);
    const lastExport = {
      url: URL.createObjectURL(blob),
      name: `${baseName()}-${seq.length}f-${state.playback}.${format === "png" ? "zip" : format}`,
      bytes: blob.size,
      format,
      width: w,
      height: h,
      frames: frames.length,
      duration: round2(frames.reduce((sum, f) => sum + f.hold, 0)),
    };
    set({ exporting: null, lastExport });
    if (download) saveFile(lastExport.url, lastExport.name);
    return lastExport;
  } catch (e) {
    set({ exporting: null, error: cancelled ? null : e.message });
    if (cancelled) return null;
    throw e;
  }
}
