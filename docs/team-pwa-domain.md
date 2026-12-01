Team Portal domain activation

The team PWA has a distinct manifest ID, shell and team icons. The intended separate origin is https://team.royallagn.com. DNS did not resolve during verification on 1 December 2026.

1. Add team.royallagn.com to the existing Vercel project and create the DNS record Vercel specifies. Wait for TLS/domain verification.
2. Add https://team.royallagn.com/** to Supabase Auth's allowed redirect URLs.
3. Set EXPO_PUBLIC_TEAM_PORTAL_ORIGIN=https://team.royallagn.com in the web build environment and rebuild/deploy. The Team install control then opens the installer on that origin; the root redirects to TeamLogin.
4. Install Admin and Team on the same device and confirm separate home-screen icons and independent launches. Sign into Team on its separate origin (browser auth storage does not cross origins).

Until activation, the current origin's Team manifest remains available and no dead-domain redirect is enabled.
