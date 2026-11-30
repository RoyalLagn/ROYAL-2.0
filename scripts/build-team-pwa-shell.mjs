import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function teamPwaShell(shell) {
  return shell
    .replace(/(<link[^>]*id="royallagn-pwa-manifest"[^>]*href=")[^"]+/, "$1/team-manifest.webmanifest")
    .replace(/(<link[^>]*id="royallagn-apple-touch-icon"[^>]*href=")[^"]+/, "$1/admin-icon-192.png")
    .replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]+/, "$1RL Team")
    .replace(/(<meta name="theme-color" content=")[^"]+/, "$1#06234D")
    .replace(/(<meta name="robots" content=")[^"]+/, "$1noindex, nofollow")
    .replace(/(<link rel="canonical" href=")[^"]+/, "$1https://royallagn.com/TeamLogin")
    .replace(/<title>[^<]*<\/title>/, "<title>RoyalLagn Team Portal</title>");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = resolve(process.argv[2] || "dist");
  const shell = await readFile(resolve(dist, "index.html"), "utf8");
  const team = teamPwaShell(shell);
  if (!team.includes('href="/team-manifest.webmanifest"') || !team.includes('content="RL Team"')) {
    throw new Error("Team PWA shell metadata is missing; refusing to generate the Team install entry.");
  }
  await writeFile(resolve(dist, "team.html"), team);
  console.log("Generated static Team PWA shell with Team install metadata.");
}
