import type { MetadataRoute } from "next";

/** Web app manifest: what makes Cadence installable on Android. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Cadence",
    short_name: "Cadence",
    description: "The next concrete action, right now.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#09090b",
    theme_color: "#09090b",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Long-press the app icon on Android. One shortcut for all tallies: the manifest is static, not per user (ADR 0016).
    shortcuts: [
      {
        name: "Tallies",
        short_name: "Tallies",
        description: "Open the tallies panel",
        url: "/?tallies=open",
        icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
