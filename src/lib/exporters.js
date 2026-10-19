import { GIFEncoder, quantize, applyPalette } from "gifenc";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import {
  Muxer as WebmMuxer,
  ArrayBufferTarget as WebmArrayBufferTarget,
} from "webm-muxer";
import { zip } from "fflate";
import { withVideo, renderFrame } from "./video";

// A sequence is [{ t, hold }] in play order, hold in seconds.

export async function exportGif(
  sequence,
  { width, aspect, repeat, onProgress }
) {
  const gif = GIFEncoder();
  const canvas = document.createElement("canvas");
  let size;
  for (let i = 0; i < sequence.length; i++) {
    const { t, hold } = sequence[i];
    const ctx = await withVideo((v) =>
      renderFrame(v, t, canvas, width, aspect)
    );
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const palette = quantize(data, 256);
    const index = applyPalette(data, palette);
    gif.writeFrame(index, canvas.width, canvas.height, {
      palette,
      delay: Math.round(hold * 100) * 10,
      repeat: i === 0 ? repeat : undefined,
    });
    size = { width: canvas.width, height: canvas.height };
    onProgress?.((i + 1) / sequence.length);
    // Let the UI breathe between frames.
    await new Promise((r) => setTimeout(r));
  }
  gif.finish();
  return { blob: new Blob([gif.bytes()], { type: "image/gif" }), ...size };
}

export async function exportMp4(sequence, { width, aspect, onProgress }) {
  if (!("VideoEncoder" in window)) {
    throw new Error(
      "This browser can't encode video. Use Chrome or Safari, or export a GIF."
    );
  }
  const canvas = document.createElement("canvas");
  // Render the first frame to learn the output size.
  await withVideo((v) => renderFrame(v, sequence[0].t, canvas, width, aspect));
  const { width: w, height: h } = canvas;

  const config = {
    codec: "avc1.640028",
    width: w,
    height: h,
    bitrate: 6_000_000,
    framerate: 30,
  };
  const support = await VideoEncoder.isConfigSupported(config);
  if (!support.supported)
    throw new Error(`MP4 encoding at ${w}×${h} isn't supported here.`);

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: w, height: h },
    fastStart: "in-memory",
  });
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => (failure = e),
  });
  encoder.configure(config);

  // Held frames carry their own duration, so the file has a variable frame rate.
  let timestamp = 0;
  for (let i = 0; i < sequence.length; i++) {
    const { t, hold } = sequence[i];
    if (i > 0) await withVideo((v) => renderFrame(v, t, canvas, width, aspect));
    const duration = Math.round(hold * 1e6);
    const frame = new VideoFrame(canvas, { timestamp, duration });
    encoder.encode(frame, { keyFrame: i % 30 === 0 });
    frame.close();
    timestamp += duration;
    onProgress?.((i + 1) / sequence.length);
    if (failure) throw failure;
  }
  await encoder.flush();
  encoder.close();
  if (failure) throw failure;
  muxer.finalize();
  return {
    blob: new Blob([target.buffer], { type: "video/mp4" }),
    width: w,
    height: h,
  };
}

export async function exportWebm(sequence, { width, aspect, onProgress }) {
  if (!("VideoEncoder" in window)) {
    throw new Error(
      "This browser can't encode video. Use Chrome, or export a GIF."
    );
  }
  const canvas = document.createElement("canvas");
  await withVideo((v) => renderFrame(v, sequence[0].t, canvas, width, aspect));
  const { width: w, height: h } = canvas;

  const config = {
    codec: "vp09.00.10.08",
    width: w,
    height: h,
    bitrate: 6_000_000,
    framerate: 30,
  };
  const support = await VideoEncoder.isConfigSupported(config);
  if (!support.supported)
    throw new Error(`WebM (VP9) encoding at ${w}×${h} isn't supported here.`);

  const target = new WebmArrayBufferTarget();
  const muxer = new WebmMuxer({
    target,
    video: { codec: "V_VP9", width: w, height: h },
  });
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => (failure = e),
  });
  encoder.configure(config);

  // Same variable frame rate as the MP4 path: each frame lasts its hold.
  let timestamp = 0;
  for (let i = 0; i < sequence.length; i++) {
    const { t, hold } = sequence[i];
    if (i > 0) await withVideo((v) => renderFrame(v, t, canvas, width, aspect));
    const duration = Math.round(hold * 1e6);
    const frame = new VideoFrame(canvas, { timestamp, duration });
    encoder.encode(frame, { keyFrame: i % 30 === 0 });
    frame.close();
    timestamp += duration;
    onProgress?.((i + 1) / sequence.length);
    if (failure) throw failure;
  }
  // webm-muxer doesn't write video block durations, so the file would end as
  // the last frame begins. Repeat that frame at the end time to keep its hold.
  const tail = new VideoFrame(canvas, { timestamp, duration: 1000 });
  encoder.encode(tail);
  tail.close();
  await encoder.flush();
  encoder.close();
  if (failure) throw failure;
  muxer.finalize();
  return {
    blob: new Blob([target.buffer], { type: "video/webm" }),
    width: w,
    height: h,
  };
}

// A zip of 001.png, 002.png, … plus timings.json with each file's hold.
export async function exportPngZip(sequence, { width, aspect, onProgress }) {
  const canvas = document.createElement("canvas");
  const pad = Math.max(3, String(sequence.length).length);
  const files = {};
  const timings = [];
  let size;
  for (let i = 0; i < sequence.length; i++) {
    const { t, hold } = sequence[i];
    await withVideo((v) => renderFrame(v, t, canvas, width, aspect));
    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Couldn't encode a PNG."))),
        "image/png"
      )
    );
    const name = `${String(i + 1).padStart(pad, "0")}.png`;
    // PNGs are already compressed; store them as-is.
    files[name] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
    timings.push({ file: name, hold: Math.round(hold * 1000) / 1000, t });
    size = { width: canvas.width, height: canvas.height };
    onProgress?.((i + 1) / sequence.length);
  }
  files["timings.json"] = new TextEncoder().encode(
    JSON.stringify({ ...size, frames: timings }, null, 2) + "\n"
  );
  const bytes = await new Promise((resolve, reject) =>
    zip(files, (err, out) => (err ? reject(err) : resolve(out)))
  );
  return { blob: new Blob([bytes], { type: "application/zip" }), ...size };
}
