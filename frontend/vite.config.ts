import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
  server: {
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET || "http://localhost:8080",
        xfwd: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
      // The HLS dev proxy exists only when HLS_PROXY_TARGET is set (prototype
      // tooling). With the fallback flags off, no extra route is exposed.
      ...(process.env.HLS_PROXY_TARGET ? {
        "/hls": {
          target: process.env.HLS_PROXY_TARGET,
          rewrite: (path) => path.replace(/^\/hls/, ""),
          configure: (proxy) => {
            // MediaMTX redirects the playlist to a root-relative cookie-check
            // URL. Keep it under the proxy prefix so the browser stays same-origin.
            proxy.on("proxyRes", (proxyRes) => {
              const location = proxyRes.headers.location;
              if (typeof location === "string" && location.startsWith("/")) {
                proxyRes.headers.location = "/hls" + location;
              }
            });
          },
        },
      } : {}),
    },
  },
});
