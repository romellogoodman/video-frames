# video-frames

Pull frames out of a video, pick and time them on a timeline, and export a GIF, MP4, WebM or a zip of PNGs. Everything runs in your browser; the video is never uploaded.

## Quick start

```bash
npm install
npx vite --port 5181
```

Drop a video onto the page (Chrome or Safari; Firefox can't play iPhone `.mov` files), choose how many frames per second to pull, click frames to add them to the timeline, drag a frame's right edge to hold it longer, then export.

## Scripts

```bash
npm run dev          # dev server (port 8080)
npm run build        # production build
npm run lint         # eslint
npm run format       # prettier
```

## Scripting

The page exposes `window.vf` for driving it from a script or the console. Run `vf.help()` to see the commands, or open `/?src=<url>` to load a video on start. See [CLAUDE.md](CLAUDE.md) and [agent_docs/testing.md](agent_docs/testing.md).
