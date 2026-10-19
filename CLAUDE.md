# video-frames

A browser app that pulls frames out of a video, lets you pick and time them on a timeline, and exports a GIF or MP4. Everything runs client-side; nothing is uploaded.

## Stack

React 19 + Vite, Tailwind v4 + shadcn/ui (`src/components/ui`, added with `npx shadcn@latest add <name>`), lucide icons. GIFs via `gifenc`, MP4 via WebCodecs + `mp4-muxer`.

## Layout

- `src/App.jsx`: the whole UI (tools left, frames right, timeline bottom)
- `src/lib/store.js`: all state and actions; the UI and the scripting API both call these
- `src/lib/video.js`: the one hidden `<video>` element, seeking, thumbnails, motion scores
- `src/lib/exporters.js`: GIF and MP4 encoding
- `src/lib/automation.js`: `window.vf`, the scripting API

## Run and verify

- `npm run dev` (port 8080 may be taken; `npx vite --port 5181` works), `npm run lint`, `npm run build`
- Drive it from a script: open `/?src=<same-origin url>` to load a video, then call `vf.help()` in the page. Files in the project are served by Vite, e.g. `/?src=/.orcc/attachments/<file>.mov`.
- New features should get a `vf` method too, so the app stays scriptable.
