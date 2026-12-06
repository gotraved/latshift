import { createBrowserRouter, Navigate } from "react-router";

// The dashboard (and the ~1 MB map engine) loads only when you open /app.
export const router = createBrowserRouter([
  { path: "/", element: <Navigate to="/app" replace /> },
  {
    path: "/app",
    lazy: async () => ({ Component: (await import("@/components/app/AppShell")).default }),
    children: [
      { index: true, lazy: async () => ({ Component: (await import("@/pages/MapPage")).default }) },
      { path: "devices", lazy: async () => ({ Component: (await import("@/pages/Devices")).default }) },
      { path: "settings", lazy: async () => ({ Component: (await import("@/pages/Settings")).default }) },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);
