import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Cable, Check, Download, Pencil, RefreshCw, Smartphone } from "lucide-react";
import { api } from "@/lib/api";
import type { Device } from "@/lib/types";
import { useApp } from "@/components/app/AppShell";
import { deviceStatus } from "@/components/app/Controls";
import { Badge, Button, Card, EmptyState, Input, StatusDot } from "@/components/ui";
import { cn } from "@/lib/utils";

export default function DevicesPage() {
  const { meta } = useApp();
  return <DesktopDevicesPage usbHint={meta.driver !== "mock"} />;
}

function DesktopDevicesPage({ usbHint }: { usbHint: boolean }) {
  const { devices, devicesLoading } = useApp();
  const qc = useQueryClient();
  const usbStatus = useQuery({
    queryKey: ["desktop-status"],
    queryFn: () => api.get<{ usb_error: string | null }>("/api/desktop/status"),
    refetchInterval: 5000,
  });
  const rescan = useMutation({
    mutationFn: () => api.post<Device[]>("/api/desktop/scan"),
    onSuccess: (d) => qc.setQueryData(["devices"], d),
  });

  return (
    <div className="h-full overflow-y-auto scrollbar-thin">
      <div className="mx-auto max-w-4xl px-5 py-8 md:px-8 md:py-12">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Devices</h1>
            <p className="mt-1 text-sm text-muted">iPhones connected to this computer over USB.</p>
          </div>
          <Button variant="secondary" onClick={() => rescan.mutate()} loading={rescan.isPending}>
            <RefreshCw /> Rescan
          </Button>
        </header>

        {usbStatus.data?.usb_error && (
          <div className="mt-6 rounded-xl border border-warn/25 bg-warn/[0.07] px-4 py-3 text-sm text-warn">
            {usbStatus.data.usb_error}
          </div>
        )}

        <div className="mt-8 space-y-3">
          {devicesLoading ? (
            <Card className="h-28 animate-pulse" />
          ) : devices.length === 0 ? (
            <Card>
              <EmptyState icon={<Cable />} title="No iPhone detected">
                Plug your iPhone in with a cable and unlock it.
                {usbHint && " On Windows, open the Apple Devices app once so Apple's USB service is running."}
              </EmptyState>
            </Card>
          ) : (
            devices.map((d) => <UsbDeviceCard key={d.id} device={d} />)
          )}
        </div>
      </div>
    </div>
  );
}

export function DeviceHeader({ device, extra }: { device: Device; extra?: React.ReactNode }) {
  const st = deviceStatus(device);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(device.name);
  const qc = useQueryClient();
  const rename = useMutation({
    mutationFn: () => api.patch<Device>(`/api/devices/${device.id}`, { name: name.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["devices"] });
      setEditing(false);
    },
  });
  return (
    <div className="flex items-start gap-4">
      <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-line bg-gradient-to-b from-white/[0.08] to-white/[0.01]">
        <Smartphone className="size-5 text-muted" />
      </div>
      <div className="min-w-0 flex-1">
        {editing ? (
          <form
            className="flex max-w-xs gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) rename.mutate();
            }}
          >
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="h-8" onBlur={() => !rename.isPending && setEditing(false)} />
          </form>
        ) : (
          <button onClick={() => setEditing(true)} className="group flex items-center gap-2 text-left">
            <span className="font-semibold tracking-tight">{device.name}</span>
            <Pencil className="size-3 text-subtle opacity-0 group-hover:opacity-100" />
          </button>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
          <span className="flex items-center gap-1.5">
            <StatusDot tone={st.tone} pulse={st.pulse} /> {st.label}
          </span>
          {device.ios_version && <span>iOS {device.ios_version}</span>}
          {device.model && <span className="text-subtle">{device.model}</span>}
          {device.udid && <span className="font-mono text-[11px] text-subtle">{device.udid.slice(0, 13)}…</span>}
        </div>
      </div>
      {extra}
    </div>
  );
}

function UsbDeviceCard({ device }: { device: Device }) {
  const qc = useQueryClient();
  const plugged = device.link.state === "online";
  const paired = !!device.usb?.paired;
  const devMode = device.usb?.developer_mode;
  const pair = useMutation({
    mutationFn: () => api.post<Device>(`/api/desktop/devices/${device.id}/pair`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["devices"] });
      toast.success("Paired! Wi-Fi connections enabled.");
    },
  });
  const dev = useMutation({
    mutationFn: () => api.post<{ enabled: boolean }>(`/api/desktop/devices/${device.id}/developer-mode`),
    onSuccess: (r) =>
      r.enabled
        ? toast.success("Developer Mode is already on")
        : toast("Developer Mode option revealed", {
            description: "On the iPhone: Settings → Privacy & Security → Developer Mode → On, then restart.",
            duration: 12000,
          }),
  });

  return (
    <Card className="p-5">
      <DeviceHeader device={device} extra={<Badge>{plugged ? "USB" : "Unplugged"}</Badge>} />
      <div className="mt-5 grid gap-2 sm:grid-cols-3">
        <StepCard
          n={1}
          done={paired}
          title="Trust this computer"
          desc={paired ? "Paired" : "Tap Trust on the iPhone when asked."}
          action={
            !paired && (
              <Button size="sm" disabled={!plugged} loading={pair.isPending} onClick={() => pair.mutate()}>
                Pair
              </Button>
            )
          }
        />
        <StepCard
          n={2}
          done={devMode === true}
          title="Developer Mode"
          desc={devMode ? "On" : "Required by iOS for location simulation."}
          action={
            devMode !== true && (
              <Button size="sm" variant="secondary" disabled={!plugged || !paired} loading={dev.isPending} onClick={() => dev.mutate()}>
                Turn on
              </Button>
            )
          }
        />
        <StepCard
          n={3}
          done={false}
          title="Use it wirelessly"
          desc="Export the pairing file for Latshift Cloud or your own relay."
          action={
            <a
              href={`/api/desktop/devices/${device.id}/pairing-file`}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-3 text-[13px] font-medium hover:bg-white/[0.07]",
                (!paired || !plugged) && "pointer-events-none opacity-50",
              )}
            >
              <Download className="size-3.5" /> Export
            </a>
          }
        />
      </div>
    </Card>
  );
}

function StepCard({ n, done, title, desc, action }: { n: number; done: boolean; title: string; desc: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-white/[0.02] p-3.5">
      <div className="flex gap-3">
        <span
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold",
            done ? "border-ok/40 bg-ok/15 text-ok" : "border-line text-muted",
          )}
        >
          {done ? <Check className="size-3" /> : n}
        </span>
        <div>
          <p className="text-[13px] font-medium">{title}</p>
          <p className="mt-0.5 text-[12px] text-subtle">{desc}</p>
        </div>
      </div>
      {action && <div className="pl-9">{action}</div>}
    </div>
  );
}
