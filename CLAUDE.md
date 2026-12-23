# video-frames

A browser app that pulls frames out of a video, lets you pick and time them, and exports a GIF, MP4, WebM or PNGs. It started from a clip of layered paper rainbow arcs being lifted off one by one, and that clip is still the test case.

## Rules

- Everything runs in the browser and nothing is uploaded, because that is what the app promises people about their footage.
- The repo is public, so videos and `.orcc/` contents stay out of git.
- Anything a person can do must also be scriptable, because agents drive and verify the app through `window.vf`: add or extend a method and its `help()` line with each feature.
- App state goes in `src/lib/store.js`, not in a component, so the UI and `window.vf` can't disagree.
- Timeline changes go through `edit()` in the store, not `set()`, or they can't be undone.
- Each video's picks are autosaved to `localStorage` in the timeline file format, so clear it when a test needs a fresh start.
- Every video seek goes through `withVideo()`: there is one hidden `<video>`, and unqueued seeks from pulling, previewing and exporting corrupt each other.
- Thumbnails and preview stills are uncropped; the crop is shown with CSS `object-position` and applied for real only at export. Change `cropRect` and `CropPosition` together or the preview lies about the export.
- Selectors passed to `useStore` must return stable values, or React loops forever. Cache derived arrays, as `sequence()` does.
- Exported timeline files are imported again later, so a change to their shape needs a new `version` that `importTimeline` handles.

## Run and verify

- `npm run lint` and `npm run build`. There are no unit tests, so verify by driving the real app.
- Port 8080 (`npm run dev`) is often taken on this machine; use `npx vite --port 5181 --strictPort`.
- Driving the app headless, test clips and motion-detection tuning: [agent_docs/testing.md](agent_docs/testing.md)

## Deploy

Vercel is connected to GitHub, so pushing to `main` deploys https://video-frames.romellogoodman.com. Treat a push to `main` as a release.
