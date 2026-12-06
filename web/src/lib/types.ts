export type Mode = "cloud" | "selfhost" | "desktop";

export interface Meta {
  name: string;
  version: string;
  mode: Mode;
  driver: "pmd3" | "mock";
  signup_allowed: boolean;
}

export interface User {
  id: string;
  email: string;
  plan: "free" | "cloud";
  entitled: boolean;
  created_at: string | null;
}

export type LatLng = { lat: number; lon: number };

export interface SessionState {
  status: "idle" | "connecting" | "active" | "error";
  mode: "idle" | "static" | "route" | "joystick";
  error: string | null;
  error_code: string | null;
  location: LatLng | null;
  connected_since: string | null;
  route: {
    points: [number, number][];
    progress: number;
    speed_kmh: number;
    loop: boolean;
    paused: boolean;
    total_m: number;
  } | null;
  joystick: { heading: number; speed_kmh: number; active: boolean } | null;
}

export interface Device {
  id: string;
  name: string;
  transport: "wg" | "usb";
  udid: string | null;
  ios_version: string | null;
  model: string | null;
  wg_ip: string | null;
  has_pairing: boolean;
  created_at: string | null;
  link: { state: "online" | "offline" | "unknown"; last_handshake_at: string | null };
  usb: { paired: boolean | null; developer_mode: boolean | null } | null;
  session: SessionState;
}

export interface Favorite {
  id: string;
  name: string;
  lat: number;
  lon: number;
  created_at: string;
}

export interface SavedRoute {
  id: string;
  name: string;
  points: [number, number][];
  speed_kmh: number;
  loop: boolean;
  created_at: string;
}

export interface AuditEvent {
  id: string;
  action: string;
  device_id: string | null;
  device_name: string | null;
  created_at: string;
}

export interface Place {
  name: string;
  detail: string;
  lat: number;
  lon: number;
}
