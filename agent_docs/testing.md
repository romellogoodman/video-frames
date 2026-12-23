# Testing by driving the app

There are no unit tests. Check a change by loading a real video and calling `window.vf` (run `vf.help()` for the full list).

## Load a video

- `/?src=<same-origin url>` loads a video on start, then pulls frames at the suggested rate.
- Vite serves files from the project root, so a clip in the repo works as `/?src=/<path>`. The original test clip lives outside git at `.orcc/attachments/f_mveloyzq246459-IMG_6263.mov` (2:34, 1080×1920, HEVC, 30 fps, about 275 MB). Never commit a video; in a worktree, symlink it into `public/` and remove the link afterwards.
- iPhone HEVC `.mov` decodes in Chrome and Safari on a Mac, not in Firefox.

## Headless Chrome

The chrome-devtools MCP browser is often locked by another session. Use `playwright-core` installed outside the repo with the system Chrome:

```js
const browser = await chromium.launch({ channel: "chrome", headless: true });
await page.goto("http://localhost:5181/?src=/.orcc/attachments/<clip>.mov");
await page.waitForFunction(
  () => window.vf && vf.state().frames > 0 && !vf.state().pull.running
);
await page.evaluate(() => {
  vf.pickPauses();
  vf.set({ crop: "1:1" });
});
const out = await page.evaluate(() => vf.export({ download: false }));
```

Fetch `out.url` inside the page to get the bytes, then check them with `ffprobe` or `unzip -l`, and tile the frames with `ffmpeg` to look at them. Take screenshots in both color schemes (`colorScheme: "light" | "dark"`). `vf.export` returns `{ bytes, width, height, frames, duration }`.

## Motion detection, as tuned on the test clip

- A frame's `motion` is the mean grayscale difference (48×48 probe) between it and the frames 0.2 s and 0.6 s later. A still scene scores about 1–7 because of compression noise; a moving hand scores 15–60.
- The default `motionThreshold` of 6 is the best of 6, 8 and 10: `pickPauses()` found 13 clean layers with no hands at 6, while hand frames got in at 8 and 10.
- `pickPauses` takes the middle frame of each still run of at least 1.5 s, and skips a run that looks the same as the previous pick. Taking the run's lowest-motion frame instead let resting hands through.
- At 1 fps, pulling 155 frames takes about 10 s; each frame needs three seeks.

## Known limits

- WebM: `webm-muxer` doesn't write frame durations, so `exportWebm` repeats the last frame at the end time to keep its hold. Frame counters show one extra frame.
- Headless Chrome sometimes closes partway through a run of several exports (seen before and after the December 2026 changes, cause unknown). Run fewer formats per session, or retry, before blaming the change under test.
- Sideways crop dragging is untested (it needs a landscape clip), and so is Safari.
