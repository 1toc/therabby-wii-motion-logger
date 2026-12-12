import { build } from "esbuild";
import {
  mkdirSync,
  cpSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { resolve, join, relative } from "node:path";
const release = resolve("releases/therabby-wii-v0.1.0-win-x64-node24-required");
mkdirSync(join(release, "hub"), { recursive: true });
await build({
  entryPoints: ["hub/main.ts"],
  outfile: join(release, "hub/main.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  target: "node24",
});
for (const name of [
  "dist",
  "docs",
  "sample-data",
  "LICENSE",
  "README.md",
  "CHANGELOG.md",
  "IMPLEMENTATION_REPORT.md",
  "THIRD_PARTY_NOTICES.md",
  "licenses",
])
  if (existsSync(name)) cpSync(name, join(release, name), { recursive: true });
for (const name of ["node-hid", "pkg-prebuilds", "node-addon-api", "ws"]) {
  cpSync(join("node_modules", name), join(release, "node_modules", name), {
    recursive: true,
    filter: (src) => {
      const target = src
        .split(/[\\/]/)
        .find((p) => p.startsWith("HID-") || p.startsWith("HID_hidraw-"));
      return !target || target === "HID-win32-x64";
    },
  });
}
writeFileSync(
  join(release, "package.json"),
  JSON.stringify(
    {
      name: "therabby-wii-portable",
      version: "0.1.0",
      type: "module",
      private: true,
    },
    null,
    2,
  ),
);
writeFileSync(
  join(release, "START.cmd"),
  '@echo off\r\ncd /d "%~dp0"\r\nwhere node >nul 2>nul\r\nif errorlevel 1 (\r\n echo Node.js 24 LTS x64 required.\r\n pause\r\n exit /b 1\r\n)\r\nnode hub\\main.mjs\r\npause\r\n',
);
writeFileSync(
  join(release, "DISTRIBUTION_README.txt"),
  "Therabby Wii Hub & Motion Logger v0.1\r\nWindows x64 / Node.js 24 LTS x64 required (runtime not bundled).\r\nExtract all files, double-click START.cmd, open the URL printed in the console.\r\nNo npm install, network connection or .NET SDK is needed after extraction.\r\nDefault: http://127.0.0.1:8765\r\nIf busy: an available port from 8766 to 8785 is selected automatically.\r\nResearch prototype; hardware validation pending.\r\nRecording data is stored locally in recordings/. Stop with Ctrl+C.\r\nRead README.md and docs/USER_GUIDE.md for Japanese instructions.\r\n",
);
console.log(release);
