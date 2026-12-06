import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertCircle,
  Bookmark,
  Crosshair,
  Gamepad2,
  MapPin,
  Navigation,
  Pause,
  Play,
  Plus,
  Repeat,
  Route as RouteIcon,
  Save,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Undo2,
} from "lucide-react";
import { api, useControl, useFavorites, useRoutes } from "@/lib/api";
import type { Favorite, LatLng, SavedRoute } from "@/lib/types";
import { useApp } from "@/components/app/AppShell";
import { MapView, type MapHandle } from "@/components/app/MapView";
import { DeviceSwitcher, JoystickPad, PlaceSearch, SpeedPicker } from "@/components/app/Controls";
import { Button, EmptyState, Input, Panel, Segmented } from "@/components/ui";
import { cn, formatCoord, formatDistance, formatDuration, routeLengthM } from "@/lib/utils";

type Tab = "teleport" | "route" | "joystick" | "saved";

export default function MapPage() {
  const { devices, devicesLoading, selected, setSelectedId, user, meta } = useApp();
  const mapRef = useRef<MapHandle>(null);
  const [tab, setTab] = useState<Tab>("teleport");
  const [pick, setPick] = useState<LatLng | null>(null);
  const [draft, setDraft] = useState<[number, number][]>([]);
  const [speed, setSpeed] = useState(5);
  const [loop, setLoop] = useState(false);
  const [joySpeed, setJoySpeed] = useState(10);
  const control = useControl(selected?.id);
  const session = selected?.session;
  const active = !!session && (session.mode !== "idle" || session.status === "connecting" || session.status === "active");

  // "/" focuses search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && (e.target as HTMLElement).tagName !== "INPUT") {
        e.preventDefault();
        document.querySelector<HTMLInputElement>("input[placeholder^='Search']")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onMapClick = (lat: number, lon: number) => {
    if (tab === "route") setDraft((d) => [...d, [lat, lon]]);
    else setPick({ lat, lon });
  };

  const teleport = (p: LatLng) => {
    if (!selected) return;
    control.teleport.mutate(p, { onSuccess: () => setPick(null) });
  };

  const startRoute = (points: [number, number][], kmh: number, lp: boolean) => {
    if (!selected) return;
    control.route.mutate({ points, speed_kmh: kmh, loop: lp });
    mapRef.current?.fitPoints(points);
  };

  const activeRoute = session?.route ? { points: session.route.points, progress: session.route.progress } : null;

  return (
    <div className="absolute inset-0">
      <MapView
        ref={mapRef}
        location={session?.location ?? null}
        live={session?.status === "active"}
        heading={session?.mode === "joystick" && session.joystick?.active ? session.joystick.heading : null}
        pick={tab === "route" ? null : pick}
        draft={tab === "route" ? draft : []}
        active={activeRoute}
        cursor={tab === "route" ? "crosshair" : "default"}
        onClick={onMapClick}
      />

      {/* Control panel */}
      <div className="pointer-events-none absolute inset-x-2 bottom-2 top-auto z-10 flex max-h-[62%] flex-col md:inset-x-auto md:bottom-4 md:left-4 md:top-4 md:max-h-none md:w-[388px]">
        <Panel className="pointer-events-auto flex min-h-0 flex-1 flex-col md:flex-none md:max-h-full">
          {devicesLoading ? (
            <div className="h-40 animate-pulse" />
          ) : !selected ? (
            <NoDevice desktop={meta.mode === "desktop"} />
          ) : (
            <>
              <div className="border-b border-line p-2.5">
                <DeviceSwitcher devices={devices} selected={selected} onSelect={setSelectedId} />
                <SessionBanner />
              </div>
              <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-3.5 scrollbar-thin">
                {user.entitled && (
                  <>
                    <PlaceSearch
                      near={session?.location}
                      onPick={(p) => {
                        mapRef.current?.flyTo(p.lat, p.lon);
                        if (tab === "route") setDraft((d) => [...d, [p.lat, p.lon]]);
                        else {
                          if (tab !== "teleport") setTab("teleport");
                          setPick({ lat: p.lat, lon: p.lon });
                        }
                      }}
                    />
                    <Segmented<Tab>
                      value={tab}
                      onChange={setTab}
                      options={[
                        { value: "teleport", label: "Teleport", icon: <MapPin /> },
                        { value: "route", label: "Route", icon: <RouteIcon /> },
                        { value: "joystick", label: "Joystick", icon: <Gamepad2 /> },
                        { value: "saved", label: "Saved", icon: <Bookmark /> },
                      ]}
                    />
                    {tab === "teleport" && (
                      <TeleportTab pick={pick} setPick={setPick} onTeleport={teleport} busy={control.teleport.isPending} mapRef={mapRef} />
                    )}
                    {tab === "route" && (
                      <RouteTab
                        draft={draft}
                        setDraft={setDraft}
                        speed={speed}
                        setSpeed={setSpeed}
                        loop={loop}
                        setLoop={setLoop}
                        onStart={() => startRoute(draft, speed, loop)}
                        busy={control.route.isPending}
                        start={session?.location ?? null}
                      />
                    )}
                    {tab === "joystick" && (
                      <div className="space-y-3">
                        {!session?.location ? (
                          <EmptyState icon={<Crosshair />} title="Set a starting point first">
                            Teleport somewhere, then come back to steer from there.
                          </EmptyState>
                        ) : (
                          <JoystickPad
                            maxKmh={joySpeed}
                            onChange={(v) => control.joystick.mutate(v)}
                          />
                        )}
                        <div>
                          <p className="mb-2 text-[12px] font-medium uppercase tracking-wider text-subtle">Top speed</p>
                          <SpeedPicker value={joySpeed} onChange={setJoySpeed} />
                        </div>
                      </div>
                    )}
                    {tab === "saved" && (
                      <SavedTab
                        onFavorite={(f) => {
                          setTab("teleport");
                          setPick({ lat: f.lat, lon: f.lon });
                          mapRef.current?.flyTo(f.lat, f.lon);
                        }}
                        onRoute={(r) => {
                          setTab("route");
                          setDraft(r.points);
                          setSpeed(r.speed_kmh);
                          setLoop(r.loop);
                          mapRef.current?.fitPoints(r.points);
                        }}
                        onPlayRoute={(r) => startRoute(r.points, r.speed_kmh, r.loop)}
                      />
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </Panel>
      </div>

      {/* Live session bar */}
      {selected && active && (
        <div className="pointer-events-none absolute inset-x-2 top-14 z-10 flex justify-center md:inset-x-auto md:left-auto md:right-4 md:top-4">
          <Panel className="pointer-events-auto flex items-center gap-3 py-2 pl-3.5 pr-2">
            <LiveSummary />
            {session?.mode === "route" && session.route && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => control.pause.mutate(!session.route!.paused)}
              >
                {session.route.paused ? <Play /> : <Pause />}
                {session.route.paused ? "Resume" : "Pause"}
              </Button>
            )}
            {session?.location && (
              <Button variant="ghost" size="icon" title="Center on device" onClick={() => mapRef.current?.flyTo(session.location!.lat, session.location!.lon)}>
                <Navigation />
              </Button>
            )}
            <Button variant="danger" size="sm" loading={control.stop.isPending} onClick={() => control.stop.mutate()}>
              <Square className="fill-current" /> Stop
            </Button>
          </Panel>
        </div>
      )}
    </div>
  );
}

function SessionBanner() {
  const { selected } = useApp();
  if (!selected) return null;
  const s = selected.session;
  if (s.status === "error" && s.error) {
    const fix =
      s.error_code === "no_pair_record" || s.error_code === "not_paired" ? (
        <Link to="/app/devices" className="font-medium text-fg underline underline-offset-2">
          Fix in Devices
        </Link>
      ) : null;
    return (
      <div className="mx-1.5 mb-1 mt-2 flex gap-2 rounded-lg border border-bad/20 bg-bad/[0.07] px-3 py-2 text-[12.5px] text-bad">
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
        <span>
          {s.error} {fix}
        </span>
      </div>
    );
  }
  if (s.status === "idle" && selected.transport === "wg" && !selected.has_pairing) {
    return (
      <div className="mx-1.5 mb-1 mt-2 rounded-lg border border-warn/20 bg-warn/[0.07] px-3 py-2 text-[12.5px] text-warn">
        Finish setup: upload this phone's pairing file.{" "}
        <Link to="/app/devices" className="font-medium underline underline-offset-2">
          Open setup
        </Link>
      </div>
    );
  }
  return null;
}

function LiveSummary() {
  const { selected } = useApp();
  const s = selected!.session;
  const label =
    s.status === "connecting"
      ? "Connecting to iPhone…"
      : s.mode === "route"
        ? `Route · ${Math.round((s.route?.progress ?? 0) * 100)}% · ${Math.round(s.route?.speed_kmh ?? 0)} km/h`
        : s.mode === "joystick"
          ? `Joystick · ${Math.round(s.joystick?.speed_kmh ?? 0)} km/h`
          : s.location
            ? `${formatCoord(s.location.lat)}, ${formatCoord(s.location.lon)}`
            : "Live";
  return (
    <div className="flex items-center gap-2.5">
      <span className="relative flex size-2.5">
        <span className={cn("absolute inset-0 animate-ping rounded-full opacity-60", s.status === "connecting" ? "bg-warn" : "bg-ok")} />
        <span className={cn("relative size-2.5 rounded-full", s.status === "connecting" ? "bg-warn" : "bg-ok")} />
      </span>
      <span className="text-[13px] font-medium tabular-nums">{label}</span>
      {s.mode === "route" && s.route && (
        <div className="hidden h-1 w-20 overflow-hidden rounded-full bg-white/10 sm:block">
          <div className="h-full bg-brand-gradient transition-[width] duration-700" style={{ width: `${s.route.progress * 100}%` }} />
        </div>
      )}
    </div>
  );
}

function TeleportTab({
  pick,
  setPick,
  onTeleport,
  busy,
  mapRef,
}: {
  pick: LatLng | null;
  setPick: (p: LatLng | null) => void;
  onTeleport: (p: LatLng) => void;
  busy: boolean;
  mapRef: React.RefObject<MapHandle | null>;
}) {
  const [coords, setCoords] = useState("");
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (p: { name: string; lat: number; lon: number }) => api.post("/api/favorites", p),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["favorites"] });
      toast.success("Saved to favorites");
      setSaving(false);
      setName("");
    },
  });

  const parse = () => {
    const m = coords.trim().match(/^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return toast.error("Use the format: 37.7749, -122.4194");
    const lat = Number(m[1]), lon = Number(m[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return toast.error("Coordinates out of range");
    setPick({ lat, lon });
    mapRef.current?.flyTo(lat, lon);
  };

  return (
    <div className="space-y-3">
      {pick ? (
        <div className="rounded-xl border border-line bg-white/[0.03] p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[12px] font-medium uppercase tracking-wider text-subtle">Selected point</p>
              <p className="mt-1 font-mono text-[13px] tabular-nums">
                {formatCoord(pick.lat)}, {formatCoord(pick.lon)}
              </p>
            </div>
            <button onClick={() => setPick(null)} className="text-xs text-subtle hover:text-fg">
              Clear
            </button>
          </div>
          {saving ? (
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) save.mutate({ name: name.trim(), ...pick });
              }}
            >
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this place" className="h-9" />
              <Button type="submit" size="sm" variant="secondary" className="h-9" loading={save.isPending}>
                Save
              </Button>
            </form>
          ) : (
            <div className="mt-3 flex gap-2">
              <Button className="flex-1" loading={busy} onClick={() => onTeleport(pick)}>
                <Sparkles /> Teleport here
              </Button>
              <Button variant="secondary" size="icon" title="Save to favorites" onClick={() => setSaving(true)}>
                <Bookmark />
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-line px-4 py-5 text-center">
          <Crosshair className="mx-auto size-5 text-subtle" />
          <p className="mt-2 text-sm font-medium">Click anywhere on the map</p>
          <p className="mt-0.5 text-[13px] text-subtle">or search for a place to pick a location.</p>
        </div>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          parse();
        }}
      >
        <Input value={coords} onChange={(e) => setCoords(e.target.value)} placeholder="Paste coordinates: 48.8584, 2.2945" className="h-9 font-mono text-[12.5px]" />
        <Button type="submit" variant="secondary" size="sm" className="h-9">
          Go
        </Button>
      </form>
    </div>
  );
}

function RouteTab({
  draft,
  setDraft,
  speed,
  setSpeed,
  loop,
  setLoop,
  onStart,
  busy,
  start,
}: {
  draft: [number, number][];
  setDraft: React.Dispatch<React.SetStateAction<[number, number][]>>;
  speed: number;
  setSpeed: (v: number) => void;
  loop: boolean;
  setLoop: (v: boolean) => void;
  onStart: () => void;
  busy: boolean;
  start: LatLng | null;
}) {
  const qc = useQueryClient();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const pts = useMemo(() => (loop && draft.length > 2 ? [...draft, draft[0]] : draft), [draft, loop]);
  const len = routeLengthM(pts);
  const save = useMutation({
    mutationFn: () => api.post("/api/routes", { name: name.trim(), points: draft, speed_kmh: speed, loop }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["routes"] });
      toast.success("Route saved");
      setNaming(false);
      setName("");
    },
  });

  return (
    <div className="space-y-3.5">
      <div className="rounded-xl border border-line bg-white/[0.03] p-3.5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">
              {draft.length === 0 ? "Click the map to add waypoints" : `${draft.length} waypoint${draft.length === 1 ? "" : "s"}`}
            </p>
            <p className="mt-0.5 text-[13px] text-subtle">
              {draft.length > 1 ? `${formatDistance(len)} · ${formatDuration(len / (speed / 3.6))}${loop ? " per lap" : ""}` : "Straight lines between points."}
            </p>
          </div>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon" title="Undo" disabled={!draft.length} onClick={() => setDraft((d) => d.slice(0, -1))}>
              <Undo2 />
            </Button>
            <Button variant="ghost" size="icon" title="Clear" disabled={!draft.length} onClick={() => setDraft([])}>
              <Trash2 />
            </Button>
          </div>
        </div>
        {start && draft.length === 0 && (
          <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => setDraft([[start.lat, start.lon]])}>
            <Plus /> Start from current location
          </Button>
        )}
      </div>

      <div>
        <p className="mb-2 text-[12px] font-medium uppercase tracking-wider text-subtle">Speed</p>
        <SpeedPicker value={speed} onChange={setSpeed} />
      </div>

      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-line bg-white/[0.02] px-3.5 py-2.5">
        <span className="flex items-center gap-2 text-sm">
          <Repeat className="size-4 text-subtle" /> Loop back to start
        </span>
        <Toggle checked={loop} onChange={setLoop} />
      </label>

      {naming ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) save.mutate();
          }}
        >
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Route name" className="h-10" />
          <Button type="submit" variant="secondary" loading={save.isPending} className="h-10">
            Save
          </Button>
        </form>
      ) : (
        <div className="flex gap-2">
          <Button size="lg" className="flex-1" disabled={draft.length < 2} loading={busy} onClick={onStart}>
            <Play className="fill-current" /> Start route
          </Button>
          <Button variant="secondary" size="lg" className="px-3.5" disabled={draft.length < 2} title="Save route" onClick={() => setNaming(true)}>
            <Save />
          </Button>
        </div>
      )}
    </div>
  );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn("relative h-5 w-9 rounded-full transition-colors", checked ? "bg-brand" : "bg-white/15")}
    >
      <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

function SavedTab({
  onFavorite,
  onRoute,
  onPlayRoute,
}: {
  onFavorite: (f: Favorite) => void;
  onRoute: (r: SavedRoute) => void;
  onPlayRoute: (r: SavedRoute) => void;
}) {
  const favs = useFavorites();
  const routes = useRoutes();
  const qc = useQueryClient();
  const del = useMutation({
    mutationFn: (p: { kind: "favorites" | "routes"; id: string }) => api.del(`/api/${p.kind}/${p.id}`),
    onSuccess: (_, p) => qc.invalidateQueries({ queryKey: [p.kind] }),
  });

  return (
    <div className="space-y-4">
      <section>
        <p className="mb-2 text-[12px] font-medium uppercase tracking-wider text-subtle">Places</p>
        {favs.data?.length ? (
          <ul className="space-y-1">
            {favs.data.map((f) => (
              <li key={f.id} className="group flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-white/[0.04]">
                <MapPin className="size-4 shrink-0 text-brand" />
                <button className="min-w-0 flex-1 text-left" onClick={() => onFavorite(f)}>
                  <span className="block truncate text-sm">{f.name}</span>
                  <span className="block font-mono text-[11px] text-subtle">
                    {formatCoord(f.lat)}, {formatCoord(f.lon)}
                  </span>
                </button>
                <button
                  onClick={() => del.mutate({ kind: "favorites", id: f.id })}
                  className="rounded-md p-1 text-subtle opacity-0 hover:text-bad group-hover:opacity-100"
                  title="Delete"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-[13px] text-subtle">
            Pick a point and tap the bookmark to save it.
          </p>
        )}
      </section>
      <section>
        <p className="mb-2 text-[12px] font-medium uppercase tracking-wider text-subtle">Routes</p>
        {routes.data?.length ? (
          <ul className="space-y-1">
            {routes.data.map((r) => (
              <li key={r.id} className="group flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-white/[0.04]">
                <RouteIcon className="size-4 shrink-0 text-brand-2" />
                <button className="min-w-0 flex-1 text-left" onClick={() => onRoute(r)}>
                  <span className="block truncate text-sm">{r.name}</span>
                  <span className="block text-[11.5px] text-subtle">
                    {formatDistance(routeLengthM(r.points))} · {r.speed_kmh} km/h{r.loop ? " · loop" : ""}
                  </span>
                </button>
                <button onClick={() => onPlayRoute(r)} className="rounded-md p-1 text-subtle hover:text-fg" title="Play">
                  <Play className="size-3.5" />
                </button>
                <button
                  onClick={() => del.mutate({ kind: "routes", id: r.id })}
                  className="rounded-md p-1 text-subtle opacity-0 hover:text-bad group-hover:opacity-100"
                  title="Delete"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-[13px] text-subtle">
            Draw a route and save it to reuse it later.
          </p>
        )}
      </section>
    </div>
  );
}

function NoDevice({ desktop }: { desktop: boolean }) {
  const navigate = useNavigate();
  return (
    <div className="p-6 text-center">
      <div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl border border-line bg-gradient-to-b from-white/[0.08] to-transparent">
        <Smartphone className="size-5 text-muted" />
      </div>
      <h2 className="font-semibold tracking-tight">{desktop ? "Plug in your iPhone" : "Add your first iPhone"}</h2>
      <p className="mx-auto mt-1 max-w-[260px] text-sm text-muted">
        {desktop
          ? "Connect it with a USB cable and unlock it. It'll show up here automatically."
          : "Setup takes about two minutes: pair once, then scan a QR code."}
      </p>
      {!desktop && (
        <Button className="mt-5" onClick={() => navigate("/app/devices?add=1")}>
          <Plus /> Add device
        </Button>
      )}
    </div>
  );
}
