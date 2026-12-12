import {
  mkdirSync,
  copyFileSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
const packages = [
  "react",
  "react-dom",
  "scheduler",
  "three",
  "ws",
  "node-hid",
  "pkg-prebuilds",
  "node-addon-api",
  "vite",
  "typescript",
  "tsx",
  "esbuild",
  "prettier",
  "@playwright/test",
];
mkdirSync("licenses", { recursive: true });
let notices =
  "# Third-party notices\n\n確定版はpackage-lock.json参照。実行時・ビルド時に外部通信は必要ありません。配布物に以下の原文を同梱します。\n\n|Package|Version|Manifest license|License file|\n|---|---|---|---|\n";
for (const name of packages) {
  const folder = join("node_modules", name),
    pkg = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const file = readdirSync(folder).find((n) => /^licen[cs]e/i.test(n));
  const dest =
    name.replaceAll("/", "-").replace("@", "") + "-" + (file ?? "LICENSE");
  if (file) copyFileSync(join(folder, file), join("licenses", dest));
  notices += `|${name}|${pkg.version}|${pkg.license}|${file ? `[原文](licenses/${dest})` : "パッケージ同梱資料を参照"}|\n`;
}
for (const name of ["LICENSE-bsd.txt", "LICENSE-orig.txt", "LICENSE.txt"])
  copyFileSync(
    join("node_modules/node-hid/hidapi", name),
    join("licenses", "hidapi-" + name),
  );
notices +=
  "\nnode-hidのnpm manifestはMIT OR X11と記載されていますが、実際の配布パッケージのLICENSE-bsd.txtはBSD形式の条文です。その原文を保持します。内包HIDAPIはBSD形式の選択肢を使用し、選択肢の説明と原文を保持します。WiimoteLib、WiiYourself!、Dolphinの実装コードは同梱・転載していません。デザインコンセプトは内蔵Image Genで生成。実行画面はコードで構成しています。Node.js実行環境は配布しません。\n";
writeFileSync("THIRD_PARTY_NOTICES.md", notices);
console.log("Wrote THIRD_PARTY_NOTICES.md and licenses/");
