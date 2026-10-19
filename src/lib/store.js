import { useSyncExternalStore } from "react";
import { openVideo, withVideo, grabThumb, meanDiff } from "./video";
import { exportGif, exportMp4, exportWebm, exportPngZip } from "./exporters";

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

const initial = {
  source: null, // { name, url, duration, width, height, fps }
  loading: false,
  error: null,
  pullFps: 1,
  pull: { running: false, done: 0, total: 0 },
  frames: [], // { id, t, thumb, probe, motion }
  hideMotion: true,
  motionThreshold: 6,
  timeline: [], // { id, frameId, t, thumb, hold } — hold null means defaultHold
  selectedId: null,
  defaultHold: 0.4,
  crop: "original",
  cropOffset: { x: 0, y: 0 }, // where the crop box sits, each -1..1, 0 centered
  playback: "loop", // loop | pingpong | reverse
  repeat: 0, // GIF: 0 forever, -1 once, n times
  exportFormat: "gif", // gif | mp4 | webm | png (a zip of PNGs)
  exportWidth: 540,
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
  listeners.forEach((l) => l());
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
  if (src instanceof File || src instanceof Blob) {
    name = name || src.name || "video";
    src = URL.createObjectURL(src);
  }
  name = name || decodeURIComponent(String(src).split("/").pop().split("?")[0]);
  state.frames.forEach((f) => URL.revokeObjectURL(f.thumb));
  set({ ...initial, loading: true });
  try {
    const info = await withVideo(() => openVideo(src));
    const source = { name, url: src, ...info };
    set({ source, loading: false, pullFps: suggestedFps(info.duration) });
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
  state.frames.forEach((f) => {
    if (!state.timeline.some((it) => it.thumb === f.thumb))
      URL.revokeObjectURL(f.thumb);
  });
  set({ pullFps: fps, frames: [], pull: { running: true, done: 0, total } });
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

export function pick(frameIds) {
  const ids = [].concat(frameIds);
  set((s) => {
    let timeline = s.timeline;
    for (const id of ids) {
      const f = s.frames.find((x) => x.id === id);
      if (!f || timeline.some((it) => it.frameId === id)) continue;
      timeline = insertByTime(timeline, {
        id: uid("c"),
        frameId: f.id,
        t: f.t,
        thumb: f.thumb,
        hold: null,
      });
    }
    return { timeline };
  });
}

export function unpick(frameIds) {
  const ids = new Set([].concat(frameIds));
  set((s) => ({ timeline: s.timeline.filter((it) => !ids.has(it.frameId)) }));
}

export function togglePick(frameId) {
  if (state.timeline.some((it) => it.frameId === frameId)) unpick(frameId);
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

// Pick every frame that isn't moving.
export function pickStill() {
  pick(state.frames.filter((f) => !isMoving(f)).map((f) => f.id));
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
  set({ timeline: [], selectedId: null });
}

export function select(id) {
  set({ selectedId: id });
}

export function holdOf(item, s = state) {
  return item.hold ?? s.defaultHold;
}

export function setHold(id, seconds) {
  const hold = seconds == null ? null : Math.max(MIN_HOLD, round2(seconds));
  set((s) => ({
    timeline: s.timeline.map((it) => (it.id === id ? { ...it, hold } : it)),
  }));
}

export function setDefaultHold(seconds) {
  set({ defaultHold: Math.max(MIN_HOLD, round2(seconds)) });
}

export function moveItem(id, toIndex) {
  set((s) => {
    const from = s.timeline.findIndex((it) => it.id === id);
    if (from < 0) return {};
    const timeline = [...s.timeline];
    const [item] = timeline.splice(from, 1);
    timeline.splice(Math.max(0, Math.min(toIndex, timeline.length)), 0, item);
    return { timeline };
  });
}

export function duplicate(id) {
  set((s) => {
    const i = s.timeline.findIndex((it) => it.id === id);
    if (i < 0) return {};
    const copy = { ...s.timeline[i], id: uid("c"), frameId: null };
    const timeline = [...s.timeline];
    timeline.splice(i + 1, 0, copy);
    return { timeline, selectedId: copy.id };
  });
}

export function remove(id) {
  set((s) => ({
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
  set((s) => ({
    timeline: s.timeline.map((it) =>
      it.id === id ? { ...it, t, thumb: url, frameId: null } : it
    ),
  }));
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

export async function exportAnimation({ download = true } = {}) {
  const seq = sequence();
  if (!seq.length) throw new Error("Pick some frames first.");
  const { exportFormat: format, exportWidth: width, crop, repeat } = state;
  set({ exporting: { progress: 0 }, error: null });
  try {
    const onProgress = (progress) => set({ exporting: { progress } });
    const aspect = { aspect: CROPS[crop], offset: state.cropOffset };
    const opts = { width, aspect, repeat, onProgress };
    const exporter =
      { mp4: exportMp4, webm: exportWebm, png: exportPngZip }[format] ||
      exportGif;
    const { blob, width: w, height: h } = await exporter(seq, opts);
    if (state.lastExport) URL.revokeObjectURL(state.lastExport.url);
    const base = (state.source?.name || "frames").replace(/\.[^.]+$/, "");
    const lastExport = {
      url: URL.createObjectURL(blob),
      name: `${base}-${seq.length}f.${format === "png" ? "zip" : format}`,
      bytes: blob.size,
      format,
      width: w,
      height: h,
      frames: seq.length,
      duration: round2(seq.reduce((sum, f) => sum + f.hold, 0)),
    };
    set({ exporting: null, lastExport });
    if (download) {
      const a = document.createElement("a");
      a.href = lastExport.url;
      a.download = lastExport.name;
      a.click();
    }
    return lastExport;
  } catch (e) {
    set({ exporting: null, error: e.message });
    throw e;
  }
}
