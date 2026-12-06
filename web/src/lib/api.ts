import { useEffect } from "react";
import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { AuditEvent, Device, Favorite, Meta, Place, SavedRoute, SessionState, User } from "./types";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const res = await fetch(path, { credentials: "same-origin", ...init, headers });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const body = await res.json();
      msg = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail ?? body);
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, msg || `Request failed (${res.status})`);
  }
  const type = res.headers.get("content-type") ?? "";
  return (type.includes("json") ? res.json() : res.text()) as Promise<T>;
}

export const api = {
  get: <T,>(p: string) => request<T>(p),
  post: <T,>(p: string, body?: unknown) =>
    request<T>(p, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T,>(p: string, body: unknown) => request<T>(p, { method: "PATCH", body: JSON.stringify(body) }),
  put: <T,>(p: string, body: FormData) => request<T>(p, { method: "PUT", body }),
  del: <T,>(p: string) => request<T>(p, { method: "DELETE" }),
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, err) => !(err instanceof ApiError && err.status < 500) && n < 2,
      refetchOnWindowFocus: true,
      staleTime: 5_000,
    },
    mutations: {
      onError: (err) => toast.error(err instanceof Error ? err.message : "Something went wrong"),
    },
  },
});

export const useMeta = () =>
  useQuery({ queryKey: ["meta"], queryFn: () => api.get<Meta>("/api/meta"), staleTime: 60_000 });

export const useMe = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api.get<User>("/api/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
  });

export const useDevices = (enabled = true) =>
  useQuery({
    queryKey: ["devices"],
    queryFn: () => api.get<Device[]>("/api/devices"),
    refetchInterval: 10_000,
    enabled,
  });

export const useFavorites = () => useQuery({ queryKey: ["favorites"], queryFn: () => api.get<Favorite[]>("/api/favorites") });
export const useRoutes = () => useQuery({ queryKey: ["routes"], queryFn: () => api.get<SavedRoute[]>("/api/routes") });
export const useAudit = () => useQuery({ queryKey: ["audit"], queryFn: () => api.get<AuditEvent[]>("/api/audit") });

function patchSession(qc: QueryClient, deviceId: string, session: SessionState) {
  qc.setQueryData<Device[]>(["devices"], (prev) => prev?.map((d) => (d.id === deviceId ? { ...d, session } : d)));
}

export function useControl(deviceId: string | undefined) {
  const qc = useQueryClient();
  const run = (path: string, body?: unknown) => api.post<SessionState>(`/api/devices/${deviceId}${path}`, body);
  const opts = { onSuccess: (s: SessionState) => deviceId && patchSession(qc, deviceId, s) };
  return {
    teleport: useMutation({ mutationFn: (p: { lat: number; lon: number }) => run("/location", p), ...opts }),
    route: useMutation({
      mutationFn: (p: { points: [number, number][]; speed_kmh: number; loop: boolean }) => run("/route", p),
      ...opts,
    }),
    pause: useMutation({ mutationFn: (paused: boolean) => run("/route/pause", { paused }), ...opts }),
    joystick: useMutation({
      mutationFn: (p: { heading: number; speed_kmh: number; active: boolean }) => run("/joystick", p),
      ...opts,
      onError: () => {},
    }),
    stop: useMutation({ mutationFn: () => run("/stop"), ...opts }),
  };
}

/** Live session updates over WebSocket, merged into the devices query cache. */
export function useLiveSessions(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 1000;
    let timer: number | undefined;
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/api/ws`);
      ws.onopen = () => (retry = 1000);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === "session") patchSession(qc, msg.device_id, msg.session);
      };
      ws.onclose = () => {
        if (closed) return;
        timer = window.setTimeout(connect, retry);
        retry = Math.min(retry * 2, 15000);
      };
    };
    connect();
    const ping = window.setInterval(() => ws?.readyState === 1 && ws.send("ping"), 25000);
    return () => {
      closed = true;
      window.clearTimeout(timer);
      window.clearInterval(ping);
      ws?.close();
    };
  }, [enabled, qc]);
}

export async function searchPlaces(q: string, near?: { lat: number; lon: number }, signal?: AbortSignal): Promise<Place[]> {
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", q);
  url.searchParams.set("limit", "6");
  if (near) {
    url.searchParams.set("lat", String(near.lat));
    url.searchParams.set("lon", String(near.lon));
  }
  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.features ?? []).map((f: any) => {
    const p = f.properties ?? {};
    const detail = [p.street && `${p.street}${p.housenumber ? " " + p.housenumber : ""}`, p.city, p.state, p.country]
      .filter(Boolean)
      .filter((x: string) => x !== p.name)
      .join(", ");
    return {
      name: p.name ?? p.street ?? p.city ?? "Unnamed place",
      detail,
      lat: f.geometry.coordinates[1],
      lon: f.geometry.coordinates[0],
    } satisfies Place;
  });
}
