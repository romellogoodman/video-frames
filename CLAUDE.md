# video-frames

A browser app that pulls frames out of a video, lets you pick and time them on a timeline, and exports a GIF, MP4, WebM or a zip of PNGs. It started from a clip of layered paper rainbow arcs being lifted off one by one, and that clip is still the test case. Everything runs client-side; nothing is uploaded.

## Stack

React 19 + Vite, Tailwind v4 + shadcn/ui (`src/components/ui`, add with `npx shadcn@latest add <name>`; these import `cn` from the `cn` package), lucide icons. GIF via `gifenc`, MP4/WebM via WebCodecs + `mp4-muxer` / `webm-muxer`, PNG zip via `fflate`. Plain JS, no TypeScript.

## Map

- `src/App.jsx`: the whole UI: tools on the left, frame grid on the right, timeline along the bottom
- `src/lib/store.js`: all state and actions (`useSyncExternalStore`). The UI and `window.vf` both call these; never keep app state in a component
- `src/lib/video.js`: the single hidden `<video>`; every seek goes through `withVideo()` so pulls, nudges and exports never interleave. Also thumbnails, motion scores, `cropRect`
- `src/lib/exporters.js`: one function per format; each takes a sequence of `{ t, hold }` and renders full-size frames from the video again
- `src/lib/automation.js`: `window.vf`, the scripting API, and `?src=` loading

## Rules that apply everywhere

- Anything a person can do must also be scriptable: add or extend a `vf` method and its `help()` line with each feature.
- Thumbnails are uncropped; the crop is shown with CSS `object-cover` + `object-position` and applied for real only at export. Keep `cropRect` and the CSS position formula in step (see the comment on `cropRect`).
- Selectors passed to `useStore` must return stable values; derived arrays need caching (see `sequence()`), or React loops forever.

## Run and verify

- `npm run lint`, `npm run build`. There are no unit tests; verify by driving the real app.
- `npm run dev` asks for port 8080, which is often taken here; use `npx vite --port 5181 --strictPort`.
- Driving the app headless, test clips and motion-detection tuning: [agent_docs/testing.md](agent_docs/testing.md)
