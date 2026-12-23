import * as store from "./store";

// window.vf lets a script (or Claude, through Chrome DevTools) drive the app.
// Every method uses the same store actions as the UI. Try `vf.help()`.

const summary = () => {
  const s = store.getState();
  return {
    source: s.source && { ...s.source, url: undefined },
    loading: s.loading,
    error: s.error,
    pullFps: s.pullFps,
    pull: s.pull,
    frames: s.frames.length,
    movingFrames: s.frames.filter((f) => store.isMoving(f)).length,
    hideMotion: s.hideMotion,
    motionThreshold: s.motionThreshold,
    timeline: s.timeline.map((it) => ({
      id: it.id,
      t: +it.t.toFixed(3),
      hold: store.holdOf(it),
    })),
    totalSeconds: +store
      .sequence()
      .reduce((a, f) => a + f.hold, 0)
      .toFixed(2),
    defaultHold: s.defaultHold,
    crop: s.crop,
    cropOffset: s.cropOffset,
    playback: s.playback,
    playing: s.playing,
    repeat: s.repeat,
    videoLoops: s.videoLoops,
    canUndo: s.past.length > 0,
    canRedo: s.future.length > 0,
    exportFormat: s.exportFormat,
    exportWidth: s.exportWidth,
    exporting: s.exporting,
    lastExport: s.lastExport,
  };
};

const frameIds = (sel) => {
  const { frames } = store.getState();
  // Accept frame ids ("f12"), indexes (0-based) or times in seconds ({ t: 12.5 }).
  return [].concat(sel).map((x) => {
    if (typeof x === "string") return x;
    if (typeof x === "number") return frames[x]?.id;
    if (x && typeof x.t === "number") {
      return frames.reduce((best, f) =>
        Math.abs(f.t - x.t) < Math.abs(best.t - x.t) ? f : best
      ).id;
    }
    return undefined;
  });
};

const api = {
  help() {
    return `vf — drive the video-frames app
  load(url | File)             load a video (same-origin URL or File); pulls frames at the suggested rate
  pull(fps)                    re-pull at 0.5 | 1 | 2 | 5 | 10 | "all"; resolves when done
  frames({ all })              list frames { id, t, motion, moving, picked } (visible ones unless all)
  pick(sel) / unpick(sel)      sel: id "f3", index 3, { t: 12.5 }, or an array of those
  pickPauses(minSeconds = 1.5) pick the middle frame of each pause (still for at least minSeconds)
  clear()                      empty the timeline
  hold(index, seconds|null)    set one timeline frame's hold (null = default)
  defaultHold(seconds)         hold for every frame without its own
  move(index, toIndex)         reorder the timeline
  duplicate(index) / remove(index)
  nudge(index, frames)         move a timeline frame by whole video frames (±)
  set({ hideMotion, motionThreshold, crop, cropOffset, playback, repeat, exportFormat, exportWidth, videoLoops })
                               crop: original | 1:1 | 4:5 | 9:16 | 16:9; playback: loop | pingpong | reverse
                               cropOffset: { x, y } each -1..1 moves the crop box (0 centered, -1 left/top);
                               changing crop re-centers it unless cropOffset is in the same call
                               repeat (GIF): 0 forever, -1 once, n times; exportFormat: gif | mp4 | webm | png (zip of PNGs + timings.json)
  play() / pause()             run or stop the preview
  undo() / redo()              step back or forward through timeline changes
  peek(seconds | null)         show one moment in the preview instead of the loop
  cancelExport()               stop a running export (export() then resolves to null)
  exportTimeline({ download })  the picked frames and settings as JSON; returns the object
  importTimeline(json)          replace the timeline from that object or its text (same video open)
  saveFrame(index, { download }) one timeline frame as a PNG (current crop and width)
  export({ download })         render; resolves to { url, name, bytes, width, height, frames, duration }
  state()                      a summary of everything above`;
  },
  state: summary,
  play: store.play,
  pause: store.pause,
  undo() {
    store.undo();
    return summary().timeline;
  },
  redo() {
    store.redo();
    return summary().timeline;
  },
  peek: (t) => store.peek(t ?? null),
  cancelExport: () => store.cancelExport(),
  exportTimeline: (opts) => store.exportTimeline(opts),
  async importTimeline(json) {
    await store.importTimeline(json);
    return summary().timeline;
  },
  async load(src) {
    await store.loadVideo(src);
    return summary();
  },
  async pull(fps) {
    await store.pullFrames(fps);
    return summary();
  },
  frames({ all = false } = {}) {
    const s = store.getState();
    return (all ? s.frames : store.visibleFrames(s)).map((f) => ({
      id: f.id,
      t: +f.t.toFixed(3),
      motion: f.motion,
      moving: store.isMoving(f, s),
      picked: store.isPicked(f, s.timeline),
    }));
  },
  pick(sel) {
    store.pick(frameIds(sel));
    return summary().timeline;
  },
  unpick(sel) {
    store.unpick(frameIds(sel));
    return summary().timeline;
  },
  pickPauses(minSeconds) {
    store.pickPauses(minSeconds);
    return summary().timeline;
  },
  clear() {
    store.clearTimeline();
  },
  hold(index, seconds) {
    store.setHold(store.getState().timeline[index]?.id, seconds);
    return summary().timeline[index];
  },
  defaultHold(seconds) {
    store.setDefaultHold(seconds);
  },
  move(index, toIndex) {
    store.moveItem(store.getState().timeline[index]?.id, toIndex);
    return summary().timeline;
  },
  duplicate(index) {
    store.duplicate(store.getState().timeline[index]?.id);
    return summary().timeline;
  },
  remove(index) {
    store.remove(store.getState().timeline[index]?.id);
    return summary().timeline;
  },
  async nudge(index, frames) {
    await store.nudge(store.getState().timeline[index]?.id, frames);
    return summary().timeline[index];
  },
  set(patch) {
    store.set(patch);
    return summary();
  },
  saveFrame: (index, opts) =>
    store.saveFrame(store.getState().timeline[index]?.id, opts),
  export: (opts) => store.exportAnimation(opts),
};

export function installAutomation() {
  window.vf = api;
  // ?src=<url> loads a video on start, e.g. ?src=/.orcc/attachments/clip.mov
  const src = new URLSearchParams(location.search).get("src");
  if (src) store.loadVideo(src).catch(() => {});
}
