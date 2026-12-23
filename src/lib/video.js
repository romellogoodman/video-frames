// One hidden <video> element does all the decoding. Seeks are serialized
// through a queue so pulling, nudging and exporting never fight over it.

let video = null;
let queue = Promise.resolve();

export function withVideo(fn) {
  const run = queue.then(() => fn(video));
  queue = run.catch(() => {});
  return run;
}

export async function openVideo(src) {
  if (video) {
    video.removeAttribute("src");
    video.load();
  }
  video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.crossOrigin = "anonymous";
  video.src = src;
  await new Promise((resolve, reject) => {
    video.onloadeddata = resolve;
    video.onerror = () =>
      reject(
        new Error(
          video.error?.code === 4
            ? "This browser can't decode the video. iPhone .mov files (HEVC) play in Chrome and Safari on a Mac, not in Firefox."
            : `Couldn't load the video (${video.error?.message || "unknown error"}).`
        )
      );
  });
  const fps = await estimateFps(video);
  return {
    duration: video.duration,
    width: video.videoWidth,
    height: video.videoHeight,
    fps,
  };
}

// Browsers don't expose a frame rate, so play a few frames and measure the
// gap between their media times.
async function estimateFps(v) {
  if (!("requestVideoFrameCallback" in HTMLVideoElement.prototype)) return 30;
  const times = [];
  await new Promise((resolve) => {
    const tick = (_, meta) => {
      times.push(meta.mediaTime);
      if (times.length >= 12) return resolve();
      v.requestVideoFrameCallback(tick);
    };
    v.requestVideoFrameCallback(tick);
    v.play().catch(resolve);
    setTimeout(resolve, 1500);
  });
  v.pause();
  v.currentTime = 0;
  await new Promise((r) => (v.onseeked = r));
  const gaps = [];
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1];
    if (d > 0.001) gaps.push(d);
  }
  if (!gaps.length) return 30;
  gaps.sort((a, b) => a - b);
  const fps = 1 / gaps[0];
  const common = [24, 25, 30, 48, 50, 60, 120];
  return common.reduce((best, c) =>
    Math.abs(c - fps) < Math.abs(best - fps) ? c : best
  );
}

export function seek(v, t) {
  return new Promise((resolve) => {
    const clamped = Math.max(0, Math.min(t, v.duration - 0.001));
    if (Math.abs(v.currentTime - clamped) < 1e-4 && v.readyState >= 2)
      return resolve();
    v.onseeked = () => resolve();
    v.currentTime = clamped;
  });
}

// The crop is a box with the given aspect ratio (width / height). offset
// slides it across the spare room: x and y run -1..1, 0 is centered, -1 is
// the left/top edge. Same as CSS object-position `${50 + x * 50}%` with
// object-cover, so thumbnails show exactly what gets exported.
export function cropRect(w, h, aspect, offset = {}) {
  if (!aspect) return { sx: 0, sy: 0, sw: w, sh: h };
  const at = (room, k) =>
    Math.round(room * (0.5 + Math.max(-1, Math.min(1, k || 0)) / 2));
  if (w / h > aspect) {
    const sw = Math.round(h * aspect);
    return { sx: at(w - sw, offset.x), sy: 0, sw, sh: h };
  }
  const sh = Math.round(w / aspect);
  return { sx: 0, sy: at(h - sh, offset.y), sw: w, sh };
}

const thumbCanvas = document.createElement("canvas");
const probeCanvas = document.createElement("canvas");
const PROBE = 48;
probeCanvas.width = probeCanvas.height = PROBE;

function grayProbe(v) {
  const ctx = probeCanvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(v, 0, 0, PROBE, PROBE);
  const { data } = ctx.getImageData(0, 0, PROBE, PROBE);
  const out = new Uint8Array(PROBE * PROBE);
  for (let i = 0; i < out.length; i++) {
    out[i] =
      (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
  }
  return out;
}

export function meanDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

// Grab a small JPEG of the uncropped frame at time t, a tiny grayscale probe
// for comparing frames, and a motion score: the most the picture changes
// over the next 0.2 s and 0.6 s. A hand moving through gives a high score.
export async function grabThumb(v, t, height = 240) {
  await seek(v, t);
  const probe = grayProbe(v);
  thumbCanvas.height = height;
  thumbCanvas.width = Math.round((v.videoWidth / v.videoHeight) * height);
  thumbCanvas
    .getContext("2d")
    .drawImage(v, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const blob = await new Promise((r) =>
    thumbCanvas.toBlob(r, "image/jpeg", 0.8)
  );
  let motion = 0;
  for (const dt of [0.2, 0.6]) {
    if (t + dt >= v.duration) break;
    await seek(v, t + dt);
    motion = Math.max(motion, meanDiff(probe, grayProbe(v)));
  }
  return { url: URL.createObjectURL(blob), probe, motion };
}
// An uncropped still sharp enough for the big preview, long edge up to 1920.
export async function grabStill(v, t) {
  await seek(v, t);
  const scale = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(v.videoWidth * scale);
  canvas.height = Math.round(v.videoHeight * scale);
  canvas.getContext("2d").drawImage(v, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.92));
  return URL.createObjectURL(blob);
}

// Draw the frame at time t, cropped and scaled, into a canvas of the given
// width. aspect is the crop's shape (none keeps the video's), offset moves it.
export async function renderFrame(v, t, canvas, width, { aspect, offset }) {
  await seek(v, t);
  const { sx, sy, sw, sh } = cropRect(
    v.videoWidth,
    v.videoHeight,
    aspect,
    offset
  );
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  canvas.width = even(width);
  canvas.height = even((width * sh) / sw);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(v, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return ctx;
}
