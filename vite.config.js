import { defineConfig } from "vite";

function productionCsp() {
  return {
    name: "production-csp",
    transformIndexHtml(html, ctx) {
      if (ctx.server) return html;
      return html.replace(" connect-src 'self' ws: wss:;", " connect-src 'self';");
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [productionCsp()],
  optimizeDeps: {
    exclude: ["mupdf"],
  },
  worker: {
    format: "es",
  },
  build: {
    target: "esnext",
  },
});
