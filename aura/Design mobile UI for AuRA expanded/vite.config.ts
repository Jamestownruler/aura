import { defineConfig } from "vite";
import path from "path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";

const reactNativeWeb = path.resolve(__dirname, "node_modules/react-native-web/dist/index.js");


function figmaAssetResolver() {
  return {
    name: 'figma-asset-resolver',
    resolveId(id) {
      if (id.startsWith('figma:asset/')) {
        const filename = id.replace('figma:asset/', '')
        return path.resolve(__dirname, 'src/assets', filename)
      }
    },
  }
}

export default defineConfig({
  plugins: [
    figmaAssetResolver(),react(), tailwindcss()],
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve(__dirname, "./src") },
      { find: /^react-native$/, replacement: reactNativeWeb },
    ],
    extensions: [".web.mjs", ".web.js", ".web.ts", ".web.tsx", ".mjs", ".js", ".ts", ".tsx", ".json"],
    dedupe: ["react", "react-dom", "react-native-web"],
  },
  optimizeDeps: {
    include: ["react-native-web"],
    exclude: ["react-native", "expo-linear-gradient", "expo-blur", "lucide-react-native"],
  },
  assetsInclude: ["**/*.svg", "**/*.csv"],
});
