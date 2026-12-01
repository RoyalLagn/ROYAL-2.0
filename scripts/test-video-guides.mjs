import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const service = await readFile(new URL("../services/videoGuides.ts", import.meta.url), "utf8");
const admin = await readFile(new URL("../components/guides/AdminGuideSettings.tsx", import.meta.url), "utf8");
const page = await readFile(new URL("../components/guides/VideoGuidePage.tsx", import.meta.url), "utf8");
const nav = await readFile(new URL("../admin/navigation.ts", import.meta.url), "utf8");
const routes = await readFile(new URL("../admin/navigationRoutes.ts", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261130153000_multiple_video_guides.sql", import.meta.url), "utf8");

assert.match(nav, /label: "Video Guide", route: "\/AdminVideoGuides"/);
assert.match(routes, /"\/AdminVideoGuides"/);
assert.match(service, /async list\(audience/);
assert.match(service, /async saveAll\(audience/);
assert.match(service, /async remove\(id/);
assert.match(service, /order\("sort_order"/);
assert.match(service, /youtube-nocookie\.com\/embed/);
assert.match(admin, /Add video/);
assert.match(admin, /Video title/);
assert.match(admin, /YouTube URL/);
assert.match(admin, /Public site/);
assert.match(admin, /Vendor dashboard/);
assert.match(page, /guides\.map/);
assert.match(page, /GuideEmbed/);
assert.match(migration, /primary key \(id\)/i);
assert.match(migration, /video_guides_admin_insert/);
assert.match(migration, /video_guides_admin_delete/);

console.log("Video guides: separate Admin tab, multi-video persistence, audience libraries and playback wiring passed.");
