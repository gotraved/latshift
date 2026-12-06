import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { GeoJSONSource, Map as MlMap, Marker, NavigationControl, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { LatLng } from "@/lib/types";
import { distanceM } from "@/lib/utils";

// MapLibre v6 loads its worker as a separate module; point it at the file Vite emits.
setWorkerUrl(workerUrl);

const STYLE = "https://tiles.openfreemap.org/styles/dark";
const VIEW_KEY = "ls.view";

export interface MapHandle {
  flyTo: (lat: number, lon: number, zoom?: number) => void;
  fitPoints: (pts: [number, number][]) => void;
}

interface Props {
  location: LatLng | null;
  live: boolean;
  heading: number | null;
  pick: LatLng | null;
  draft: [number, number][];
  active: { points: [number, number][]; progress: number } | null;
  cursor: "default" | "crosshair";
  onClick: (lat: number, lon: number) => void;
}

type FC = import("geojson").FeatureCollection;
const line = (pts: [number, number][]): FC => ({
  type: "FeatureCollection",
  features:
    pts.length > 1
      ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts.map(([a, b]) => [b, a]) } }]
      : [],
});
const dots = (pts: [number, number][]): FC => ({
  type: "FeatureCollection",
  features: pts.map(([a, b], i) => ({
    type: "Feature",
    properties: { i, first: i === 0 },
    geometry: { type: "Point", coordinates: [b, a] },
  })),
});

/** Split a route at a 0..1 progress fraction into [done, remaining]. */
function splitRoute(points: [number, number][], progress: number): [[number, number][], [number, number][]] {
  const segs = points.slice(1).map((p, i) => distanceM(points[i], p));
  const total = segs.reduce((a, b) => a + b, 0);
  let target = total * progress;
  for (let i = 0; i < segs.length; i++) {
    if (target <= segs[i]) {
      const t = segs[i] === 0 ? 0 : target / segs[i];
      const a = points[i], b = points[i + 1];
      const mid: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      return [[...points.slice(0, i + 1), mid], [mid, ...points.slice(i + 1)]];
    }
    target -= segs[i];
  }
  return [points, []];
}

function deviceEl() {
  const el = document.createElement("div");
  el.className = "relative grid place-items-center";
  el.style.width = "56px";
  el.style.height = "56px";
  el.innerHTML = `
    <span data-ring class="absolute size-6 rounded-full bg-[#8b7bff]/50 animate-pulse-ring"></span>
    <span data-cone class="absolute size-14 hidden" style="background: conic-gradient(from -25deg, rgba(139,123,255,.45), transparent 50deg); border-radius: 50%; mask: radial-gradient(circle, black 30%, transparent 70%);"></span>
    <span class="relative size-[18px] rounded-full border-[3px] border-white shadow-[0_0_0_6px_rgba(139,123,255,0.25),0_4px_16px_rgba(0,0,0,.6)]" style="background: linear-gradient(135deg,#8b7bff,#38bdf8)"></span>`;
  return el;
}

function pickEl() {
  const el = document.createElement("div");
  el.innerHTML = `<svg width="34" height="44" viewBox="0 0 34 44" style="filter: drop-shadow(0 6px 10px rgba(0,0,0,.5))">
    <path d="M17 1C8.2 1 1 7.9 1 16.6 1 28.5 17 43 17 43s16-14.5 16-26.4C33 7.9 25.8 1 17 1z" fill="#fafafa"/>
    <circle cx="17" cy="16.5" r="6" fill="#0b0b0f"/></svg>`;
  return el;
}

export const MapView = forwardRef<MapHandle, Props>(function MapView(props, ref) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const device = useRef<{ marker: Marker; el: HTMLDivElement } | null>(null);
  const pick = useRef<Marker | null>(null);
  const onClick = useRef(props.onClick);
  onClick.current = props.onClick;
  const [loaded, setLoaded] = useState(false);
  const followed = useRef(false);

  useImperativeHandle(ref, () => ({
    flyTo: (lat, lon, zoom) =>
      map.current?.flyTo({ center: [lon, lat], zoom: zoom ?? Math.max(map.current.getZoom(), 15), speed: 1.6 }),
    fitPoints: (pts) => {
      if (!map.current || pts.length === 0) return;
      const lats = pts.map((p) => p[0]), lons = pts.map((p) => p[1]);
      map.current.fitBounds(
        [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
        { padding: { top: 80, bottom: 80, left: window.innerWidth > 768 ? 440 : 40, right: 80 }, maxZoom: 16 },
      );
    },
  }));

  useEffect(() => {
    const saved = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null");
    const m = new MlMap({
      container: container.current!,
      style: STYLE,
      center: saved?.c ?? [-40, 30],
      zoom: saved?.z ?? 1.8,
      attributionControl: { compact: true },
    });
    m.addControl(new NavigationControl({ visualizePitch: false }), "bottom-right");
    m.on("click", (e) => onClick.current(e.lngLat.lat, e.lngLat.lng));
    m.on("moveend", () => {
      const c = m.getCenter();
      localStorage.setItem(VIEW_KEY, JSON.stringify({ c: [c.lng, c.lat], z: m.getZoom() }));
    });
    m.on("load", () => {
      const empty: FC = { type: "FeatureCollection", features: [] };
      for (const id of ["active-rest", "active-done", "draft", "draft-pts"]) m.addSource(id, { type: "geojson", data: empty });
      m.addLayer({
        id: "active-rest",
        type: "line",
        source: "active-rest",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#8b7bff", "line-width": 4, "line-opacity": 0.35, "line-dasharray": [1, 2] },
      });
      m.addLayer({
        id: "active-done",
        type: "line",
        source: "active-done",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#a99dff", "line-width": 5 },
      });
      m.addLayer({
        id: "draft",
        type: "line",
        source: "draft",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#38bdf8", "line-width": 4, "line-opacity": 0.9 },
      });
      m.addLayer({
        id: "draft-pts",
        type: "circle",
        source: "draft-pts",
        paint: {
          "circle-radius": ["case", ["get", "first"], 7, 5],
          "circle-color": ["case", ["get", "first"], "#38bdf8", "#0b0b0f"],
          "circle-stroke-color": "#38bdf8",
          "circle-stroke-width": 2.5,
        },
      });
      setLoaded(true);
    });
    map.current = m;
    // Keep the canvas in sync with layout changes (panels, mobile keyboard), not just window resizes.
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(container.current!);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      device.current = null;
      pick.current = null;
    };
  }, []);

  // Device marker
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!props.location) {
      device.current?.marker.remove();
      device.current = null;
      followed.current = false;
      return;
    }
    const ll: [number, number] = [props.location.lon, props.location.lat];
    if (!device.current) {
      const el = deviceEl();
      device.current = { marker: new Marker({ element: el }).setLngLat(ll).addTo(m), el };
    } else device.current.marker.setLngLat(ll);
    const ring = device.current.el.querySelector<HTMLElement>("[data-ring]");
    if (ring) ring.style.display = props.live ? "" : "none";
    const cone = device.current.el.querySelector<HTMLElement>("[data-cone]");
    if (cone) {
      cone.classList.toggle("hidden", props.heading == null);
      cone.style.transform = `rotate(${props.heading ?? 0}deg)`;
    }
    if (!followed.current) {
      followed.current = true;
      m.flyTo({ center: ll, zoom: Math.max(m.getZoom(), 15), speed: 1.8 });
    }
  }, [props.location?.lat, props.location?.lon, props.live, props.heading]);

  // Pick marker
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!props.pick) {
      pick.current?.remove();
      pick.current = null;
      return;
    }
    const ll: [number, number] = [props.pick.lon, props.pick.lat];
    if (!pick.current) pick.current = new Marker({ element: pickEl(), anchor: "bottom" }).setLngLat(ll).addTo(m);
    else pick.current.setLngLat(ll);
  }, [props.pick?.lat, props.pick?.lon]);

  // Route layers
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    (m.getSource("draft") as GeoJSONSource).setData(line(props.draft));
    (m.getSource("draft-pts") as GeoJSONSource).setData(dots(props.draft));
  }, [loaded, props.draft]);

  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const [done, rest] = props.active ? splitRoute(props.active.points, props.active.progress) : [[], []];
    (m.getSource("active-done") as GeoJSONSource).setData(line(done));
    (m.getSource("active-rest") as GeoJSONSource).setData(line(rest));
  }, [loaded, props.active]);

  useEffect(() => {
    const c = map.current?.getCanvas();
    if (c) c.style.cursor = props.cursor === "crosshair" ? "crosshair" : "";
  }, [props.cursor, loaded]);

  // MapLibre's own CSS sets .maplibregl-map { position: relative }, so size it with an explicit wrapper.
  return (
    <div className="absolute inset-0">
      <div ref={container} className="h-full w-full" />
    </div>
  );
});
