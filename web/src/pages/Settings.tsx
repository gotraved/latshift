import { Activity, Info } from "lucide-react";
import { useAudit } from "@/lib/api";
import { useApp } from "@/components/app/AppShell";
import { Badge, Card } from "@/components/ui";
import { timeAgo } from "@/lib/utils";

const ACTION_LABELS: Record<string, string> = {
  device_added: "Device added",
  device_deleted: "Device removed",
  device_paired: "Paired over USB",
  pairing_uploaded: "Pairing record uploaded",
  pairing_deleted: "Pairing record deleted",
  pairing_exported: "Pairing file exported",
  session_started: "Session started",
  session_stopped: "Session stopped",
};

export default function SettingsPage() {
  const { meta } = useApp();
  const modeLabel = meta.mode === "desktop" ? "Desktop" : meta.mode === "cloud" ? "Latshift Cloud" : "Self-hosted relay";

  return (
    <div className="h-full overflow-y-auto scrollbar-thin">
      <div className="mx-auto max-w-3xl space-y-10 px-5 py-8 md:px-8 md:py-12">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-1 text-sm text-muted">
            {meta.mode === "desktop" ? "This app runs locally on your computer." : "Manage your account, plan and data."}
          </p>
        </header>


        <Section icon={<Activity />} title="Activity" desc="Everything Latshift did with your devices. Locations are never logged.">
          <AuditLog />
        </Section>

        <Section icon={<Info />} title="About">
          <Card className="divide-y divide-line">
            <Row label="Version" value={<span className="font-mono text-[13px]">{meta.version}</span>} />
            <Row label="Mode" value={modeLabel} />
            <Row label="Device driver" value={meta.driver === "mock" ? <Badge tone="warn">Simulated (demo)</Badge> : "pymobiledevice3"} />
            <Row label="License" value="Open source · AGPL-3.0" />
          </Card>
        </Section>

      </div>
    </div>
  );
}

export function Section({ icon, title, desc, children }: { icon: React.ReactNode; title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section id={title.toLowerCase()}>
      <div className="mb-3 flex items-center gap-2 [&_svg]:size-4 [&_svg]:text-subtle">
        {icon}
        <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
      </div>
      {desc && <p className="-mt-1.5 mb-3 text-[13px] text-subtle">{desc}</p>}
      {children}
    </section>
  );
}

export function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-3.5">
      <span className="text-sm text-muted">{label}</span>
      <span className="truncate text-sm">{value}</span>
    </div>
  );
}

function AuditLog() {
  const audit = useAudit();
  if (audit.isLoading) return <Card className="h-24 animate-pulse" />;
  if (!audit.data?.length) return <Card className="px-5 py-6 text-center text-sm text-subtle">No activity yet.</Card>;
  return (
    <Card className="divide-y divide-line">
      {audit.data.slice(0, 25).map((e) => (
        <div key={e.id} className="flex items-center justify-between gap-4 px-5 py-3">
          <div className="min-w-0">
            <p className="text-sm">{ACTION_LABELS[e.action] ?? e.action}</p>
            {e.device_name && <p className="truncate text-xs text-subtle">{e.device_name}</p>}
          </div>
          <span className="shrink-0 text-xs text-subtle" title={new Date(e.created_at).toLocaleString()}>
            {timeAgo(e.created_at)}
          </span>
        </div>
      ))}
    </Card>
  );
}
