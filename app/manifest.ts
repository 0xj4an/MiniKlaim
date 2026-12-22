import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MiniKlaim",
    short_name: "MiniKlaim",
    description:
      "Capture city blocks by moving through them. Walk, bike, or drive.",
    start_url: "/",
    display: "standalone",
    // The app background (light) behind the splash icon; the brand orange
    // for the browser bar, as in app/layout.tsx.
    background_color: "#F5F7F9",
    theme_color: "#F2541B",
    orientation: "portrait",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
