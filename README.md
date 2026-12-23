# video-frames

A browser tool that pulls frames out of a video and times them into a loop.

[video-frames.romellogoodman.com](https://video-frames.romellogoodman.com)

Pick the frames you want, set how long each one holds, and export them as a GIF, MP4, WebM or PNGs. Everything runs in your browser; the video is never uploaded.

## Using it

1. Drop a video onto the page, or use **Open video**.
2. Choose how many frames per second to pull.
3. Click frames to add them to the timeline. Shift-click picks a range.
4. Drag to reorder, and drag a frame's right edge to hold it longer.
5. Export the loop, or select a timeline frame and **Save PNG** for a single still.

## Features

- **Motion filter**: hides frames where something is moving, such as a hand passing through, with adjustable sensitivity
- **Crop**: square, 4:5, 9:16 or 16:9; drag the preview to move it
- **Playback**: loop, ping-pong or reverse
- **Timing**: one hold for every frame, or set them one at a time
- **Undo and redo**: `⌘Z` / `⌘⇧Z` for timeline changes
- **Autosave**: your picks and settings come back when you open the same video again
- **Peek**: hover a frame to see it large before picking it
- **Repeat**: write the loop into an MP4 or WebM several times
- **Nudge**: move a picked frame earlier or later by single video frames
- **Export**: GIF, MP4, WebM, a zip of PNGs with their timings, or one frame as a PNG, at the video's own width by default; a running export can be cancelled
- **Timeline files**: **Export timeline** saves your picks, timing, crop and export settings as JSON; open the same video, then **Import timeline**

MP4 and WebM need a browser with WebCodecs. iPhone `.mov` (HEVC) files play in Chrome and Safari on a Mac, not in Firefox.

## Quick start

```bash
npm install
npm run dev
```

## Scripting

The page exposes `window.vf`, so everything you can do by hand can be done from a script or the console. Run `vf.help()` for the commands, or open `/?src=<url>` to load a video on start.

## License

MIT
