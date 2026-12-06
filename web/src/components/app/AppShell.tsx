import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Link, Navigate, NavLink, Outlet } from "react-router";
import { FlaskConical, Map as MapIcon, Settings, Smartphone } from "lucide-react";
import { useDevices, useLiveSessions, useMe, useMeta } from "@/lib/api";
import type { Device, Meta, User } from "@/lib/types";
import { LogoMark, Spinner } from "@/components/ui";
import { cn } from "@/lib/utils";

interface AppCtx {
  meta: Meta;
  user: User;
  devices: Device[];
  devicesLoading: boolean;
  selected: Device | undefined;
  setSelectedId: (id: string) => void;
}

const Ctx = createContext<AppCtx | null>(null);
export const useApp = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppShell");
  return v;
};

const NAV = [
  { to: "/app", label: "Map", icon: MapIcon, end: true },
  { to: "/app/devices", label: "Devices", icon: Smartphone, end: false },
  { to: "/app/settings", label: "Settings", icon: Settings, end: false },
];

export default function AppShell() {
  const meta = useMeta();
  const me = useMe();
  const ready = !!meta.data && me.data !== undefined;
  const authed = !!me.data;
  const devices = useDevices(authed);
  useLiveSessions(authed);

  const [selectedId, setSelectedIdState] = useState<string | null>(() => localStorage.getItem("ls.device"));
  const setSelectedId = (id: string) => {
    localStorage.setItem("ls.device", id);
    setSelectedIdState(id);
  };
  const list = devices.data ?? [];
  const selected = useMemo(() => list.find((d) => d.id === selectedId) ?? list[0], [list, selectedId]);

  useEffect(() => {
    document.title = "Latshift";
  }, []);

  if (meta.isError || me.isError)
    return (
      <Splash>
        <p className="text-sm text-muted">Can't reach the Latshift server.</p>
      </Splash>
    );
  if (!ready) return <Splash><Spinner className="size-5" /></Splash>;
  if (!authed) return <Navigate to="/login" replace />;

  const ctx: AppCtx = {
    meta: meta.data!,
    user: me.data!,
    devices: list,
    devicesLoading: devices.isLoading,
    selected,
    setSelectedId,
  };

  return (
    <Ctx.Provider value={ctx}>
      <div className="flex h-dvh flex-col bg-bg md:flex-row">
        <Rail />
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {meta.data!.driver === "mock" && (
            <div className="pointer-events-none absolute left-1/2 top-3 z-30 -translate-x-1/2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/30 bg-bg/80 px-3 py-1 text-[11.5px] font-medium text-warn backdrop-blur">
                <FlaskConical className="size-3.5" /> Demo mode: simulated iPhone
              </span>
            </div>
          )}
          <Outlet />
        </main>
        <BottomNav />
      </div>
    </Ctx.Provider>
  );
}

function Splash({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid h-dvh place-items-center bg-bg">
      <div className="flex flex-col items-center gap-4">
        <LogoMark className="size-10" />
        {children}
      </div>
    </div>
  );
}

function Rail() {
  return (
    <aside className="hidden w-[68px] shrink-0 flex-col items-center border-r border-line bg-surface/60 py-4 md:flex">
      <Link to="/app" className="mb-6" title="Latshift">
        <LogoMark className="size-9" />
      </Link>
      <nav className="flex flex-1 flex-col gap-1.5">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) =>
              cn(
                "group relative grid size-11 place-items-center rounded-xl text-subtle transition-colors hover:bg-white/[0.06] hover:text-fg",
                isActive && "bg-white/[0.08] text-fg",
              )
            }
          >
            <n.icon className="size-[19px]" />
            <span className="pointer-events-none absolute left-14 z-50 whitespace-nowrap rounded-md border border-line bg-surface-2 px-2 py-1 text-xs text-fg opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
              {n.label}
            </span>
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}

function BottomNav() {
  return (
    <nav className="flex shrink-0 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          end={n.end}
          className={({ isActive }) =>
            cn(
              "flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-medium text-subtle",
              isActive && "text-fg",
            )
          }
        >
          <n.icon className="size-5" />
          {n.label}
        </NavLink>
      ))}
    </nav>
  );
}
