import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Bike, Car, Check, ChevronDown, Footprints, MapPin, PersonStanding, Search, Smartphone, X } from "lucide-react";
import { searchPlaces } from "@/lib/api";
import type { Device, LatLng, Place } from "@/lib/types";
import { StatusDot, Spinner } from "@/components/ui";
import { cn } from "@/lib/utils";

export function deviceStatus(d: Device): { tone: "ok" | "warn" | "bad" | "neutral" | "brand"; label: string; pulse?: boolean } {
  const s = d.session;
  if (s.status === "active") {
    if (s.mode === "route")
      return { tone: "ok", label: s.route?.paused ? "Route paused" : `Moving · ${Math.round((s.route?.progress ?? 0) * 100)}%`, pulse: !s.route?.paused };
    if (s.mode === "joystick") return { tone: "ok", label: s.joystick?.active ? "Joystick · moving" : "Joystick", pulse: true };
    return { tone: "ok", label: "Location set", pulse: true };
  }
  if (s.status === "connecting") return { tone: "warn", label: "Connecting…", pulse: true };
  if (s.status === "error") return { tone: "bad", label: "Error" };
  if (d.transport === "usb") {
    if (d.link.state !== "online") return { tone: "neutral", label: "Not plugged in" };
    if (!d.usb?.paired) return { tone: "warn", label: "Needs pairing" };
    return { tone: "brand", label: "Ready" };
  }
  if (!d.has_pairing) return { tone: "warn", label: "Needs pairing file" };
  if (d.link.state === "offline") return { tone: "neutral", label: "Phone offline" };
  return { tone: "brand", label: "Ready" };
}

export function DeviceSwitcher({
  devices,
  selected,
  onSelect,
}: {
  devices: Device[];
  selected: Device;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const st = deviceStatus(selected);
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 rounded-xl p-1.5 pr-2.5 text-left transition-colors hover:bg-white/[0.04]"
      >
        <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-gradient-to-b from-white/[0.08] to-white/[0.02]">
          <Smartphone className="size-[18px] text-muted" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-semibold tracking-tight">{selected.name}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-muted">
            <StatusDot tone={st.tone} pulse={st.pulse} />
            <span className="truncate">{st.label}</span>
            {selected.ios_version && <span className="text-subtle">· iOS {selected.ios_version}</span>}
          </div>
        </div>
        <ChevronDown className={cn("size-4 text-subtle transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1.5 animate-fade-in overflow-hidden rounded-xl border border-line bg-surface-2 p-1 shadow-2xl">
          {devices.map((d) => {
            const s = deviceStatus(d);
            return (
              <button
                key={d.id}
                onClick={() => {
                  onSelect(d.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-white/[0.05]"
              >
                <StatusDot tone={s.tone} />
                <span className="flex-1 truncate">{d.name}</span>
                <span className="text-xs text-subtle">{s.label}</span>
                {d.id === selected.id && <Check className="size-3.5 text-brand" />}
              </button>
            );
          })}
          <Link to="/app/devices" className="mt-1 block border-t border-line px-2.5 pb-1.5 pt-2 text-[13px] text-muted hover:text-fg">
            Manage devices →
          </Link>
        </div>
      )}
    </div>
  );
}

export function PlaceSearch({ near, onPick }: { near?: LatLng | null; onPick: (p: Place) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [focus, setFocus] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        setResults(await searchPlaces(q.trim(), near ?? undefined, ctl.signal));
        setActive(0);
      } catch {
        /* aborted */
      } finally {
        setLoading(false);
      }
    }, 280);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q]);

  const choose = (p: Place) => {
    onPick(p);
    setQ(p.name);
    setFocus(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => setFocus(true)}
        onBlur={() => setTimeout(() => setFocus(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, results.length - 1));
          else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter" && results[active]) choose(results[active]);
          else if (e.key === "Escape") (e.target as HTMLInputElement).blur();
        }}
        placeholder="Search any place or address"
        className="h-11 w-full rounded-xl border border-line bg-white/[0.04] pl-10 pr-9 text-sm placeholder:text-subtle focus:border-brand/50 focus:bg-white/[0.06] focus:outline-none focus:ring-4 focus:ring-brand/10"
      />
      <div className="absolute right-3 top-1/2 -translate-y-1/2">
        {loading ? (
          <Spinner className="size-3.5" />
        ) : q ? (
          <button onClick={() => setQ("")} className="text-subtle hover:text-fg">
            <X className="size-3.5" />
          </button>
        ) : (
          <kbd className="hidden rounded border border-line px-1.5 text-[10px] text-subtle md:inline">/</kbd>
        )}
      </div>
      {focus && results.length > 0 && (
        <div className="absolute inset-x-0 top-full z-20 mt-1.5 animate-fade-in overflow-hidden rounded-xl border border-line bg-surface-2 p-1 shadow-2xl">
          {results.map((r, i) => (
            <button
              key={`${r.lat},${r.lon},${i}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(r)}
              onMouseEnter={() => setActive(i)}
              className={cn("flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left", i === active && "bg-white/[0.06]")}
            >
              <MapPin className="mt-0.5 size-4 shrink-0 text-subtle" />
              <span className="min-w-0">
                <span className="block truncate text-sm">{r.name}</span>
                {r.detail && <span className="block truncate text-xs text-subtle">{r.detail}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const SPEEDS = [
  { kmh: 5, label: "Walk", icon: Footprints },
  { kmh: 10, label: "Jog", icon: PersonStanding },
  { kmh: 18, label: "Bike", icon: Bike },
  { kmh: 50, label: "Drive", icon: Car },
] as const;

export function SpeedPicker({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const preset = SPEEDS.find((s) => s.kmh === value);
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-4 gap-1.5">
        {SPEEDS.map((s) => (
          <button
            key={s.kmh}
            onClick={() => onChange(s.kmh)}
            className={cn(
              "flex flex-col items-center gap-1 rounded-xl border py-2 text-[11.5px] font-medium transition-all",
              value === s.kmh
                ? "border-brand/40 bg-brand/10 text-fg"
                : "border-line bg-white/[0.02] text-subtle hover:border-line-strong hover:text-muted",
            )}
          >
            <s.icon className="size-4" />
            {s.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={1}
          max={120}
          step={1}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-1 flex-1 cursor-pointer accent-[#8b7bff]"
        />
        <span className="w-[72px] text-right text-xs tabular-nums text-muted">
          {value} km/h{!preset && " ·"}
        </span>
      </div>
    </div>
  );
}

export function JoystickPad({
  maxKmh,
  disabled,
  onChange,
}: {
  maxKmh: number;
  disabled?: boolean;
  onChange: (v: { heading: number; speed_kmh: number; active: boolean }) => void;
}) {
  const pad = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const dragging = useRef(false);
  const last = useRef(0);
  const cb = useRef(onChange);
  cb.current = onChange;
  const R = 56;

  const emit = (x: number, y: number, active: boolean, force = false) => {
    const now = performance.now();
    if (!force && now - last.current < 180) return;
    last.current = now;
    const mag = Math.min(1, Math.hypot(x, y) / R);
    const heading = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
    cb.current({ heading, speed_kmh: active ? Math.round(mag * maxKmh * 10) / 10 : 0, active: active && mag > 0.08 });
  };

  const move = (clientX: number, clientY: number) => {
    const r = pad.current!.getBoundingClientRect();
    let x = clientX - (r.left + r.width / 2);
    let y = clientY - (r.top + r.height / 2);
    const d = Math.hypot(x, y);
    if (d > R) {
      x = (x / d) * R;
      y = (y / d) * R;
    }
    setKnob({ x, y });
    emit(x, y, true);
  };

  const release = () => {
    if (!dragging.current) return;
    dragging.current = false;
    setKnob({ x: 0, y: 0 });
    emit(0, 0, false, true);
  };

  // Keyboard: WASD / arrows
  useEffect(() => {
    if (disabled) return;
    const keys = new Set<string>();
    const map: Record<string, [number, number]> = {
      w: [0, -1], arrowup: [0, -1], s: [0, 1], arrowdown: [0, 1],
      a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0],
    };
    const update = () => {
      let x = 0, y = 0;
      keys.forEach((k) => {
        x += map[k][0];
        y += map[k][1];
      });
      const d = Math.hypot(x, y) || 1;
      const kx = (x / d) * R, ky = (y / d) * R;
      setKnob(keys.size ? { x: kx, y: ky } : { x: 0, y: 0 });
      emit(keys.size ? kx : 0, keys.size ? ky : 0, keys.size > 0, true);
    };
    const down = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!(k in map) || (e.target as HTMLElement).tagName === "INPUT") return;
      e.preventDefault();
      if (!keys.has(k)) {
        keys.add(k);
        update();
      }
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (keys.delete(k)) update();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [disabled, maxKmh]);

  return (
    <div className="flex flex-col items-center gap-3 py-2">
      <div
        ref={pad}
        onPointerDown={(e) => {
          if (disabled) return;
          dragging.current = true;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          move(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => dragging.current && move(e.clientX, e.clientY)}
        onPointerUp={release}
        onPointerCancel={release}
        className={cn(
          "relative grid size-40 touch-none select-none place-items-center rounded-full border border-line",
          "bg-[radial-gradient(circle,rgba(255,255,255,0.05),rgba(255,255,255,0.01)_70%)]",
          disabled ? "opacity-40" : "cursor-grab active:cursor-grabbing",
        )}
      >
        <div className="absolute inset-5 rounded-full border border-dashed border-white/[0.07]" />
        {["N", "E", "S", "W"].map((c, i) => (
          <span
            key={c}
            className="absolute text-[10px] font-semibold text-subtle"
            style={{
              top: i === 0 ? 6 : i === 2 ? undefined : "50%",
              bottom: i === 2 ? 6 : undefined,
              left: i === 3 ? 8 : i === 1 ? undefined : "50%",
              right: i === 1 ? 8 : undefined,
              transform: i % 2 === 0 ? "translateX(-50%)" : "translateY(-50%)",
            }}
          >
            {c}
          </span>
        ))}
        <div
          className="pointer-events-none size-14 rounded-full border border-white/20 bg-brand-gradient shadow-[0_8px_30px_rgba(139,123,255,0.45)] transition-transform duration-75"
          style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
        />
      </div>
      <p className="text-xs text-subtle">
        Drag the stick, or hold <kbd className="rounded border border-line px-1">W</kbd>
        <kbd className="ml-0.5 rounded border border-line px-1">A</kbd>
        <kbd className="ml-0.5 rounded border border-line px-1">S</kbd>
        <kbd className="ml-0.5 rounded border border-line px-1">D</kbd>
      </p>
    </div>
  );
}
