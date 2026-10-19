import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Download,
  Film,
  Loader2,
  Pause,
  Play,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Toaster } from "@/components/ui/sonner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import * as vf from "@/lib/store";
import { useStore } from "@/lib/store";

const PX_PER_SECOND = 100;

const fmtTime = (t) =>
  `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const fmtBytes = (n) =>
  n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`;
const fpsLabel = (p) => (p === "all" ? "All" : p === 0.5 ? "½" : String(p));

// The aspect ratio frames are shown at: the crop, or the video's own shape.
function useAspect() {
  const crop = useStore((s) => s.crop);
  const source = useStore((s) => s.source);
  return vf.CROPS[crop] ?? (source ? source.width / source.height : 9 / 16);
}

// CSS object-position that shows the same window as cropRect in video.js.
function useCropPosition() {
  const crop = useStore((s) => s.crop);
  const { x, y } = useStore((s) => s.cropOffset);
  return crop === "original" ? undefined : `${50 + x * 50}% ${50 + y * 50}%`;
}

async function runExport() {
  try {
    const out = await vf.exportAnimation();
    toast.success(`Saved ${out.name}`, {
      description: `${out.width}×${out.height} · ${fmtBytes(out.bytes)}`,
    });
  } catch (e) {
    toast.error(e.message);
  }
}

function openFile(file) {
  if (!file) return;
  vf.loadVideo(file).catch((e) => toast.error(e.message));
}

// ---------- left: tools ----------

function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Row({ label, htmlFor, children }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={htmlFor} className="font-normal">
        {label}
      </Label>
      {children}
    </div>
  );
}

function FileInfo() {
  const source = useStore((s) => s.source);
  const loading = useStore((s) => s.loading);
  const inputRef = useRef(null);
  return (
    <div className="flex items-center gap-3">
      <div className="grid size-9 shrink-0 place-items-center rounded-md border">
        {loading ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Film className="size-4" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">
          {source?.name ?? (loading ? "Opening…" : "No video")}
        </div>
        {source && (
          <div className="text-xs text-muted-foreground tabular-nums">
            {fmtTime(source.duration)} · {source.width}×{source.height} ·{" "}
            {source.fps} fps
          </div>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => openFile(e.target.files[0])}
      />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            onClick={() => inputRef.current.click()}
            aria-label="Open video"
          >
            <Upload />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Open video</TooltipContent>
      </Tooltip>
    </div>
  );
}

function Preview() {
  const seq = useStore(vf.sequence);
  const aspect = useAspect();
  const playback = useStore((s) => s.playback);
  const cropped = useStore((s) => s.crop !== "original");
  const objectPosition = useCropPosition();
  const [playing, setPlaying] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [index, setIndex] = useState(0);
  const frame = seq[index % Math.max(seq.length, 1)];

  useEffect(() => {
    if (!playing || seq.length < 2) return;
    const id = setTimeout(
      () => setIndex((i) => (i + 1) % seq.length),
      (frame?.hold ?? 0.4) * 1000
    );
    return () => clearTimeout(id);
  }, [playing, seq, frame, index]);

  useEffect(() => vf.set({ playingId: frame?.id ?? null }), [frame]);

  // Drag the image to slide the crop window; the picture follows the pointer.
  const onPointerDown = (e) => {
    const img = e.currentTarget;
    if (!cropped || !img.naturalWidth) return;
    e.preventDefault();
    img.setPointerCapture(e.pointerId);
    const box = img.getBoundingClientRect();
    const scale = Math.max(
      box.width / img.naturalWidth,
      box.height / img.naturalHeight
    );
    // How far the scaled image overhangs the box on each axis.
    const roomX = img.naturalWidth * scale - box.width;
    const roomY = img.naturalHeight * scale - box.height;
    const start = { px: e.clientX, py: e.clientY, ...vf.getState().cropOffset };
    const move = (ev) =>
      vf.set({
        cropOffset: {
          x: roomX > 0.5 ? start.x - (2 * (ev.clientX - start.px)) / roomX : 0,
          y: roomY > 0.5 ? start.y - (2 * (ev.clientY - start.py)) / roomY : 0,
        },
      });
    const up = () => {
      img.removeEventListener("pointermove", move);
      img.removeEventListener("pointerup", up);
      img.removeEventListener("pointercancel", up);
      setDragging(false);
    };
    img.addEventListener("pointermove", move);
    img.addEventListener("pointerup", up);
    img.addEventListener("pointercancel", up);
    setDragging(true);
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        className="relative mx-auto flex max-h-56 max-w-full items-center justify-center overflow-hidden rounded-lg border bg-muted"
        style={{ aspectRatio: aspect }}
      >
        {frame ? (
          <img
            src={frame.thumb}
            alt="Preview"
            draggable={false}
            onPointerDown={onPointerDown}
            className={`size-full touch-none object-cover select-none ${
              cropped ? (dragging ? "cursor-grabbing" : "cursor-grab") : ""
            }`}
            style={{ objectPosition }}
          />
        ) : (
          <span className="px-4 text-center text-xs text-muted-foreground">
            Pick frames to see the loop
          </span>
        )}
      </div>
      {cropped && frame && (
        <p className="-mt-1 text-center text-xs text-muted-foreground">
          Drag to move the crop
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="icon"
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          value={playback}
          onValueChange={(v) => v && vf.set({ playback: v })}
          className="flex-1"
        >
          <ToggleGroupItem value="loop" className="flex-1">
            Loop
          </ToggleGroupItem>
          <ToggleGroupItem value="pingpong" className="flex-1">
            Ping-pong
          </ToggleGroupItem>
          <ToggleGroupItem value="reverse" className="flex-1">
            Reverse
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </div>
  );
}

function PullSettings() {
  const source = useStore((s) => s.source);
  const pullFps = useStore((s) => s.pullFps);
  const hideMotion = useStore((s) => s.hideMotion);
  const threshold = useStore((s) => s.motionThreshold);
  const crop = useStore((s) => s.crop);
  const { x, y } = useStore((s) => s.cropOffset);
  return (
    <Section title="Pull frames">
      <Row label="Frames per second">
        <span className="text-xs text-muted-foreground tabular-nums">
          {source ? `${vf.frameCountFor(pullFps)} frames` : "—"}
        </span>
      </Row>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        value={String(pullFps)}
        disabled={!source}
        onValueChange={(v) => {
          if (!v) return;
          const fps = v === "all" ? "all" : Number(v);
          vf.pullFrames(fps).catch((e) => toast.error(e.message));
        }}
        className="w-full"
      >
        {vf.FPS_PRESETS.map((p) => (
          <Tooltip key={p}>
            <TooltipTrigger asChild>
              <ToggleGroupItem
                value={String(p)}
                className="flex-1 tabular-nums"
              >
                {fpsLabel(p)}
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>
              {source
                ? `${vf.frameCountFor(p)} frames`
                : p === "all"
                  ? "Every frame"
                  : `${p} per second`}
            </TooltipContent>
          </Tooltip>
        ))}
      </ToggleGroup>
      <Row label="Hide frames with motion" htmlFor="hide-motion">
        <Switch
          id="hide-motion"
          checked={hideMotion}
          onCheckedChange={(v) => vf.set({ hideMotion: v })}
        />
      </Row>
      <div className="flex flex-col gap-2">
        <Row label="Motion sensitivity">
          <span className="text-xs text-muted-foreground tabular-nums">
            {threshold}
          </span>
        </Row>
        <Slider
          min={1}
          max={30}
          step={0.5}
          value={[31 - threshold]}
          onValueChange={([v]) => vf.set({ motionThreshold: 31 - v })}
          aria-label="Motion sensitivity"
        />
      </div>
      <Row label="Crop">
        <div className="flex items-center gap-1">
          {crop !== "original" && (x !== 0 || y !== 0) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => vf.set({ cropOffset: { x: 0, y: 0 } })}
            >
              Center
            </Button>
          )}
          <Select value={crop} onValueChange={(v) => vf.set({ crop: v })}>
            <SelectTrigger size="sm" className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="original">Original</SelectItem>
              <SelectItem value="1:1">Square</SelectItem>
              <SelectItem value="4:5">4:5</SelectItem>
              <SelectItem value="9:16">9:16</SelectItem>
              <SelectItem value="16:9">16:9</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </Row>
    </Section>
  );
}

function HoldInput({ id, value, onCommit, className }) {
  // null while not editing, so the field follows the stored value.
  const [draft, setDraft] = useState(null);
  const commit = () => {
    const n = parseFloat(draft);
    if (draft != null && Number.isFinite(n)) onCommit(n);
    setDraft(null);
  };
  return (
    <div className={`relative ${className ?? "w-24"}`}>
      <Input
        id={id}
        type="number"
        min={vf.MIN_HOLD}
        step={0.05}
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        className="h-8 pr-6 tabular-nums"
      />
      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted-foreground">
        s
      </span>
    </div>
  );
}

function TimingSettings() {
  const defaultHold = useStore((s) => s.defaultHold);
  const repeat = useStore((s) => s.repeat);
  const format = useStore((s) => s.exportFormat);
  return (
    <Section title="Timing">
      <Row label="Each frame holds" htmlFor="default-hold">
        <HoldInput
          id="default-hold"
          value={defaultHold}
          onCommit={vf.setDefaultHold}
        />
      </Row>
      {format === "gif" && (
        <Row label="GIF repeats">
          <Select
            value={String(repeat)}
            onValueChange={(v) => vf.set({ repeat: Number(v) })}
          >
            <SelectTrigger size="sm" className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">Forever</SelectItem>
              <SelectItem value="-1">Play once</SelectItem>
              <SelectItem value="3">3 times</SelectItem>
            </SelectContent>
          </Select>
        </Row>
      )}
    </Section>
  );
}

function ExportSettings() {
  const format = useStore((s) => s.exportFormat);
  const width = useStore((s) => s.exportWidth);
  const exporting = useStore((s) => s.exporting);
  const last = useStore((s) => s.lastExport);
  const count = useStore((s) => s.timeline.length);
  return (
    <Section title="Export">
      <div className="flex gap-2">
        <Select
          value={format}
          onValueChange={(v) => vf.set({ exportFormat: v })}
        >
          <SelectTrigger size="sm" className="flex-1" aria-label="Format">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="gif">GIF</SelectItem>
            <SelectItem value="mp4">MP4</SelectItem>
            <SelectItem value="webm">WebM</SelectItem>
            <SelectItem value="png">PNG (zip)</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={String(width)}
          onValueChange={(v) => vf.set({ exportWidth: Number(v) })}
        >
          <SelectTrigger size="sm" className="flex-1" aria-label="Width">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[360, 540, 720, 1080].map((w) => (
              <SelectItem key={w} value={String(w)}>
                {w} px wide
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button onClick={runExport} disabled={!count || !!exporting}>
        {exporting ? <Loader2 className="animate-spin" /> : <Download />}
        {exporting
          ? `Exporting ${Math.round(exporting.progress * 100)}%`
          : `Export ${{ webm: "WebM", png: "PNGs" }[format] || format.toUpperCase()}`}
      </Button>
      {exporting && <Progress value={exporting.progress * 100} />}
      {last && !exporting && (
        <a
          href={last.url}
          download={last.name}
          className="truncate text-xs text-muted-foreground underline-offset-4 hover:underline"
        >
          {last.name} · {last.width}×{last.height} · {fmtBytes(last.bytes)}
        </a>
      )}
    </Section>
  );
}

function Tools() {
  return (
    <aside className="min-h-0 min-w-0 overflow-y-auto border-r bg-card">
      <div className="flex flex-col gap-5 p-4">
        <FileInfo />
        <Preview />
        <Separator />
        <PullSettings />
        <Separator />
        <TimingSettings />
        <Separator />
        <ExportSettings />
      </div>
    </aside>
  );
}

// ---------- right: frames ----------

function EmptyState() {
  const loading = useStore((s) => s.loading);
  const error = useStore((s) => s.error);
  const inputRef = useRef(null);
  return (
    <div className="grid flex-1 place-items-center p-8">
      <div className="flex max-w-sm flex-col items-center gap-4 rounded-xl border border-dashed p-10 text-center">
        <div className="grid size-12 place-items-center rounded-full bg-muted">
          {loading ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            <Film className="size-5" />
          )}
        </div>
        <div>
          <div className="font-medium">
            {loading ? "Opening video…" : "Drop a video here"}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {error ?? "Frames are pulled in your browser; nothing is uploaded."}
          </p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => openFile(e.target.files[0])}
        />
        <Button
          variant="outline"
          onClick={() => inputRef.current.click()}
          disabled={loading}
        >
          <Upload /> Choose a video
        </Button>
      </div>
    </div>
  );
}

function FrameTile({ frame, number, moving, aspect, onClick }) {
  const objectPosition = useCropPosition();
  return (
    <button
      type="button"
      onClick={onClick}
      data-frame-id={frame.id}
      className="group flex flex-col items-center gap-1 rounded-md outline-none"
      aria-pressed={number != null}
      aria-label={`Frame at ${fmtTime(frame.t)}`}
    >
      <div
        className={`relative w-full overflow-hidden rounded-md border-2 transition ${
          number != null
            ? "border-primary"
            : "border-transparent group-hover:border-ring/50"
        } group-focus-visible:ring-3 group-focus-visible:ring-ring/50`}
        style={{ aspectRatio: aspect }}
      >
        <img
          src={frame.thumb}
          alt=""
          loading="lazy"
          className={`size-full object-cover ${moving ? "opacity-40" : ""}`}
          style={{ objectPosition }}
        />
        {number != null && (
          <span className="absolute top-1 left-1 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground tabular-nums">
            {number}
          </span>
        )}
        {moving && number == null && (
          <Badge
            variant="secondary"
            className="absolute top-1 left-1 h-5 px-1.5 text-[10px]"
          >
            moving
          </Badge>
        )}
      </div>
      <span className="text-[11px] text-muted-foreground tabular-nums">
        {fmtTime(frame.t)}
      </span>
    </button>
  );
}

function Frames() {
  const source = useStore((s) => s.source);
  const frames = useStore((s) => s.frames);
  const pull = useStore((s) => s.pull);
  const timeline = useStore((s) => s.timeline);
  const hideMotion = useStore((s) => s.hideMotion);
  const threshold = useStore((s) => s.motionThreshold);
  const aspect = useAspect();
  const lastClicked = useRef(null);

  if (!source) return <EmptyState />;

  const state = vf.getState();
  const visible = vf.visibleFrames(state);
  const movingCount = frames.filter((f) => f.motion > threshold).length;
  const numbers = new Map();
  timeline.forEach(
    (it, i) =>
      it.frameId && !numbers.has(it.frameId) && numbers.set(it.frameId, i + 1)
  );

  const onClick = (frame) => (e) => {
    if (e.shiftKey && lastClicked.current)
      vf.pickRange(lastClicked.current, frame.id);
    else vf.togglePick(frame.id);
    lastClicked.current = frame.id;
  };

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3">
        <div className="text-sm">
          <span className="font-medium">Frames</span>
          <span className="text-muted-foreground tabular-nums">
            {" "}
            · {frames.length} pulled · {timeline.length} picked
            {movingCount > 0 &&
              ` · ${movingCount} ${hideMotion ? "hidden for" : "with"} motion`}
          </span>
        </div>
        {pull.running && (
          <div className="flex items-center gap-2">
            <Progress
              value={(pull.done / Math.max(pull.total, 1)) * 100}
              className="w-32"
            />
            <span className="text-xs text-muted-foreground tabular-nums">
              {pull.done}/{pull.total}
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={vf.cancelPull}
              aria-label="Stop pulling"
            >
              <X />
            </Button>
          </div>
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="hidden text-xs text-muted-foreground xl:inline">
            Click to pick · Shift-click a range
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                onClick={() => vf.pickPauses()}
                disabled={!frames.length}
              >
                <Sparkles /> Pick one per pause
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Picks the middle frame of each stretch with no motion
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3 p-4">
          {visible.map((f) => (
            <FrameTile
              key={f.id}
              frame={f}
              number={numbers.get(f.id)}
              moving={f.motion > threshold}
              aspect={aspect}
              onClick={onClick(f)}
            />
          ))}
        </div>
      </ScrollArea>
    </main>
  );
}

// ---------- bottom: timeline ----------

function TimelineCell({
  item,
  index,
  selected,
  playing,
  aspect,
  onDragStart,
  onDrop,
}) {
  const hold = vf.holdOf(item);
  const width = Math.max(28, hold * PX_PER_SECOND);
  const objectPosition = useCropPosition();

  // Drag the right edge to change how long this frame holds.
  const onResize = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startHold = hold;
    const move = (ev) =>
      vf.setHold(item.id, startHold + (ev.clientX - startX) / PX_PER_SECOND);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div
      draggable
      onDragStart={(e) => onDragStart(e, item.id)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => onDrop(e, index)}
      onClick={() => vf.select(item.id)}
      data-item-id={item.id}
      className="relative h-20 shrink-0 cursor-grab overflow-hidden rounded-sm bg-muted"
      style={{ width }}
      title={`${fmtTime(item.t)} · ${hold}s`}
    >
      <img
        src={item.thumb}
        alt=""
        draggable={false}
        className="h-full w-full object-cover"
        style={{ aspectRatio: aspect, objectPosition }}
      />
      <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1 text-[10px] font-semibold text-white tabular-nums">
        {hold}s
      </span>
      {selected && (
        <span className="pointer-events-none absolute inset-0 rounded-sm ring-2 ring-primary ring-inset" />
      )}
      {playing && (
        <span className="absolute inset-x-0 top-0 h-0.5 bg-red-500" />
      )}
      <span
        onPointerDown={onResize}
        // Stops the browser starting a reorder drag from the handle.
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
        className={`absolute inset-y-0 right-0 w-2 cursor-ew-resize ${selected ? "bg-primary" : "hover:bg-primary/60"}`}
      />
    </div>
  );
}

function SelectedControls({ item, index }) {
  const hold = useStore((s) => vf.holdOf(item, s));
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground tabular-nums">
        Frame {index + 1} · {fmtTime(item.t)}
      </span>
      <HoldInput
        value={hold}
        onCommit={(n) => vf.setHold(item.id, n)}
        className="w-20"
      />
      {item.hold != null && (
        <Button
          variant="ghost"
          size="xs"
          onClick={() => vf.setHold(item.id, null)}
        >
          Use default
        </Button>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => vf.nudge(item.id, -1)}
            aria-label="One frame earlier"
          >
            <ArrowLeft />
          </Button>
        </TooltipTrigger>
        <TooltipContent>One video frame earlier (←)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => vf.nudge(item.id, 1)}
            aria-label="One frame later"
          >
            <ArrowRight />
          </Button>
        </TooltipTrigger>
        <TooltipContent>One video frame later (→)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => vf.duplicate(item.id)}
            aria-label="Duplicate"
          >
            <Copy />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Duplicate</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => vf.remove(item.id)}
            aria-label="Remove"
          >
            <Trash2 />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Remove (Delete)</TooltipContent>
      </Tooltip>
    </div>
  );
}

function Timeline() {
  const timeline = useStore((s) => s.timeline);
  const selectedId = useStore((s) => s.selectedId);
  const playingId = useStore((s) => s.playingId);
  const total = useStore((s) => vf.sequence(s).reduce((a, f) => a + f.hold, 0));
  const aspect = useAspect();
  const dragId = useRef(null);
  const selIndex = timeline.findIndex((it) => it.id === selectedId);
  const seconds =
    Math.ceil(timeline.reduce((a, it) => a + vf.holdOf(it), 0)) + 1;

  useEffect(() => {
    const onKey = (e) => {
      if (!selectedId || e.target.closest("input, textarea, [role=listbox]"))
        return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        vf.nudge(
          selectedId,
          (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1)
        );
      } else if (e.key === "Delete" || e.key === "Backspace") {
        vf.remove(selectedId);
      } else if (e.key === "d" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        vf.duplicate(selectedId);
      } else if (e.key === "Escape") {
        vf.select(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);

  return (
    <footer className="col-span-2 flex flex-col gap-2 border-t bg-card px-4 pt-3 pb-2">
      <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="text-sm">
          <span className="font-medium">Timeline</span>
          <span className="text-muted-foreground tabular-nums">
            {" "}
            · {total.toFixed(2)} s · {timeline.length} frames
          </span>
        </div>
        {selIndex >= 0 && (
          <SelectedControls item={timeline[selIndex]} index={selIndex} />
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="hidden text-xs text-muted-foreground lg:inline">
            Drag to reorder · drag a frame's right edge to hold it longer
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={vf.clearTimeline}
            disabled={!timeline.length}
          >
            Clear
          </Button>
        </div>
      </div>
      <ScrollArea className="w-full">
        <div className="flex w-max flex-col gap-1 pb-3">
          <div className="flex text-[10px] text-muted-foreground tabular-nums">
            {Array.from({ length: seconds }, (_, i) => (
              <span
                key={i}
                className="shrink-0 border-l pl-1"
                style={{ width: PX_PER_SECOND }}
              >
                {i} s
              </span>
            ))}
          </div>
          <div
            className="flex min-h-[88px] min-w-[calc(100vw-2rem)] items-center gap-0.5 rounded-md bg-muted/60 p-1"
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragId.current) vf.moveItem(dragId.current, timeline.length);
              dragId.current = null;
            }}
          >
            {timeline.length === 0 && (
              <span className="px-3 text-sm text-muted-foreground">
                Click frames above to add them here. A wider frame stays on
                screen longer.
              </span>
            )}
            {timeline.map((it, i) => (
              <TimelineCell
                key={it.id}
                item={it}
                index={i}
                aspect={aspect}
                selected={it.id === selectedId}
                playing={it.id === playingId}
                onDragStart={(e, id) => {
                  dragId.current = id;
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDrop={(e, index) => {
                  e.stopPropagation();
                  if (dragId.current) vf.moveItem(dragId.current, index);
                  dragId.current = null;
                }}
              />
            ))}
          </div>
        </div>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>
    </footer>
  );
}

// ---------- app ----------

function useFileDrop() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e) =>
      [...(e.dataTransfer?.types ?? [])].includes("Files");
    const enter = (e) => hasFiles(e) && (depth++, setOver(true));
    const leave = (e) =>
      hasFiles(e) && --depth <= 0 && ((depth = 0), setOver(false));
    const over = (e) => hasFiles(e) && e.preventDefault();
    const drop = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      openFile(
        [...e.dataTransfer.files].find((f) => f.type.startsWith("video/")) ??
          e.dataTransfer.files[0]
      );
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);
  return over;
}

export default function App() {
  const dropping = useFileDrop();
  return (
    <TooltipProvider>
      <div className="grid h-svh grid-cols-[300px_1fr] grid-rows-[1fr_auto] bg-background text-foreground">
        <Tools />
        <Frames />
        <Timeline />
      </div>
      {dropping && (
        <div className="pointer-events-none fixed inset-3 z-50 grid place-items-center rounded-xl border-2 border-dashed border-primary bg-background/80">
          <div className="text-lg font-medium">Drop to open the video</div>
        </div>
      )}
      <Toaster position="bottom-right" />
    </TooltipProvider>
  );
}
