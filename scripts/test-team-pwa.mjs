import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { teamPwaShell } from "./build-team-pwa-shell.mjs";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const install = await readFile(new URL("../public/team-install.html", import.meta.url), "utf8");
const control = await readFile(new URL("../components/team/TeamPwaInstallControl.tsx", import.meta.url), "utf8");
const portal = await readFile(new URL("../app/TeamPortal.tsx", import.meta.url), "utf8");
const guard = await readFile(new URL("../components/auth/TeamRouteGuard.tsx", import.meta.url), "utf8");
const teamAuth = await readFile(new URL("../services/teamAuth.ts", import.meta.url), "utf8");
const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
const manifest = JSON.parse(await readFile(new URL("../public/team-manifest.webmanifest", import.meta.url), "utf8"));
const team = teamPwaShell(html);
const source = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]).find(script => script.includes("syncPwaMetadata"));
const rewrite = config.rewrites.find(route => route.destination === "/team.html");
const matcher = new RegExp(`^${rewrite.source}$`);

for (const path of ["/team", "/TeamPortal", "/TeamLogin", "/TeamMfaSetup", "/TeamMfaVerify"]) assert.ok(matcher.test(path), `Team document must cover ${path}`);
for (const path of ["/", "/AdminLogin", "/admin-dashboard", "/VendorGallery"]) assert.ok(!matcher.test(path), `Team rewrite must not intercept ${path}`);
assert.equal((team.match(/rel="manifest"/g) || []).length, 1);
assert.match(team, /href="\/team-manifest.webmanifest"/);
assert.match(team, /content="RL Team"/);
assert.equal(manifest.id, "/team-portal");
assert.equal(manifest.start_url, "/TeamLogin?source=pwa");
assert.match(control, /__royalLagnTeamInstallPrompt/);
assert.match(control, /location\.assign\("\/team-install\.html"\)/);
assert.doesNotMatch(portal, /Admin Console|Open admin console|router\.push\("\/admin-dashboard"\)/);
assert.match(guard, /TeamMfaSetup/);
assert.match(guard, /TeamMfaVerify/);
assert.match(teamAuth, /TEAM_PORTAL_EMAIL = "royallagn@gmail\.com"/);
assert.match(teamAuth, /normalizeEmail\(current\.user\.email \|\| ""\) !== TEAM_PORTAL_EMAIL/);
assert.match(teamAuth, /normalizedEmail !== TEAM_PORTAL_EMAIL/);

const nodes = { manifest: { href: "/manifest.webmanifest" }, icon: { href: "/icon-180.png" }, theme: { content: "#E91E63" }, appleTitle: { content: "RoyalLagn" }, canonical: { href: "https://royallagn.com/" } };
const location = { pathname: "/", hostname: "royallagn.com", origin: "https://royallagn.com" };
const context = { location, navigator: {}, document: {
  getElementById: id => id.includes("manifest") ? nodes.manifest : nodes.icon,
  querySelector: selector => selector.includes("theme-color") ? nodes.theme : selector.includes("apple-mobile") ? nodes.appleTitle : nodes.canonical,
}, history: {
  pushState: (_, __, path) => { location.pathname = path; },
  replaceState: (_, __, path) => { location.pathname = path; },
}, Event: class { constructor(type) { this.type = type; } }, addEventListener: () => {}, dispatchEvent: () => {} };
context.window = context;
vm.runInNewContext(source, context);
for (const path of ["/team", "/TeamPortal", "/TeamLogin", "/TeamMfaSetup", "/TeamMfaVerify"]) {
  context.history.pushState({}, "", path);
  assert.equal(nodes.manifest.href, "/team-manifest.webmanifest");
  assert.equal(nodes.appleTitle.content, "RL Team");
  assert.equal(nodes.canonical.href, "https://royallagn.com/TeamLogin");
}
context.history.replaceState({}, "", "/AdminLogin");
assert.equal(nodes.manifest.href, "/admin-manifest.webmanifest");

const launchScript = install.match(/<script>([\s\S]*?)<\/script>/)[1];
for (const [standalone, media, expected] of [[false, false, null], [true, false, "/TeamLogin?source=pwa"], [false, true, "/TeamLogin?source=pwa"]]) {
  let target = null;
  vm.runInNewContext(launchScript, { navigator: { standalone }, matchMedia: () => ({ matches: media }), location: { replace: value => { target = value; } } });
  assert.equal(target, expected);
}
console.log("Team PWA: separate metadata, route shell, install control, secure entry and Admin shortcut removal passed.");
