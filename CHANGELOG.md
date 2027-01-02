# Changelog

## 02.01.2027
- Move online sessions and nickname lookup to Audience, restrict chat editing and publishing to administrators, and link calendar chart and hourly list hover highlights.
- Add nickname, IP, and combined quick bans to pixel inspection with separate active ban statuses and per-action feedback.
- Upgrade legacy pixel_accounts tables on startup so existing local databases no longer break `npm run dev`.
- Move pause controls to canvas rollback and add banned-pixel previews, backed-up history cleanup, canvas/statistics rebuilds, and live snapshot reloads.
- Add moderator management with per-user block permissions and a persistent admin action log for bans, canvas edits, cooldowns, fills, and other manual changes.

## 25.12.2026
- Add a public Twitch privacy policy page at /privacy/ and document the extension review submission fields.

## 24.12.2026
- Add the Twitch extension config page to the CDN package so the console configuration path no longer returns 404.
- Document the TCP MTU probing requirement for Twitch extension clients behind reduced-MTU proxies.
- Fix the Twitch extension connection failure caused by calling native fetch with a non-global receiver.

## 23.12.2026
- Match Twitch palette and dialogs to the website with original skin artwork, exact dimensions, a vertical hue strip, and draggable frames.
- Add a desktop and mobile Twitch canvas extension with identity sharing, shared account cooldowns, cookie-free sessions, and a CDN upload package.

## 21.12.2026
- Make row hover tests discover rendered row bounds instead of relying on platform-specific font coordinates.

## 15.12.2026
- Restore subtle full-row hover highlights for chat messages, leaderboard participants and online players.
- Center rating nicknames vertically and lower platform icons by 2px for optical alignment in the leaderboard and online list.
- Fix clipped rating loading text and invisible Japanese nicknames by sizing the window and nickname text to fit their content.
- Load Japanese and emoji fallback fonts before displaying rating players and let rows grow to fit nickname font metrics.

## 14.12.2026
- Add --preview to play episode animations in a visible Chromium window in real time without saving frames or modifying output files.
- Document the player client design system in DESIGN.md, including tokens, components and mobile behavior, excluding the admin UI.
- Grow new canvas areas pixel by pixel during expansion animations while preserving existing artwork and synchronizing with the camera.

## 13.12.2026
- Keep the timelapse camera top-down during playback instead of repeating a tilt after the intro and each expansion.
- Move the animated timelapse generation guide from README to docs/episode-animation.md.
- Match intro tiles to pixel size, keep the camera continuous at playback start and ramp pixel playback from single events to batches.
- Add a configurable 3D episode frame renderer with floating tiles, camera flyovers, paused expansion reveals and PIXEL BATTLE end titles.
- Add a Windows CMD script to install npm dependencies and fetch locked Rust dependencies.
- Document how to enable local development authentication and reload the server configuration.
- Add a CMD launcher for the Windows development script.
- Add a PowerShell script to launch the development server on Windows.
- Remove the hidden FAQ build-commit toast and its build-time Git metadata.
- Show the build commit in a two-second bottom toast after every ten FAQ icon taps or clicks.
- Use a directly tappable HTML chat input in Telegram Mini Apps to open the mobile keyboard while sharing Slint draft and send state.
- Add delayed hover tooltips to the toolbar for login/logout, chat, rating, timelapse, FAQ and admin.
- Balance toolbar SVG padding, prevent chat outline clipping and outline the tools gear without changing button placement or hit areas.
- Serve .mjs as JavaScript on the Telegram nginx host so the Rust client bridge can load instead of leaving a blank canvas.
- Validate frontend build inputs and stage site assembly before replacing dist-release, preserving the published site on failure.
- Add build:site to assemble the website and Telegram output, and reuse it in the full build command.
- Document Rust 1.96.1, the WASM target and Trunk 0.22.1 installation for the server build environment.
- Switch the Telegram host to the current Rust/WASM release and document frontend builds and publishing the complete dist-release directory.
- Store logout events and auth removal atomically in SQLite; add an idempotent logout.log migration tool and read logout history from SQLite in prepareSessions.
- Move auth, cooldown ranges and bans to SQLite; add transactional JSON migration tools and preserve other tables when rebuilding chat.
- Pass API redirects through Trunk to the browser and start loopback OAuth on the callback hostname so state cookies survive 127.0.0.1/localhost changes.
- Fix VK SDK login using an access token posted to the current API and exchange Twitch authorization codes in the POST body with response validation.
- Show the local login form without waiting for `/start` and route login from the Telegram subdomain to the shared API host.
- Add login regression coverage for missing, stale and malformed session cookies, existing game sessions and invalid credentials.
- Issue a server session during OAuth login when the browser has none, and fix the logout page submitting before `<body>` exists.
- Require a live server session before `authorizeUser` binds a token, cap tokens per account and prune abandoned ones from `auth.json`.
- Key the chat cooldown by account instead of token so extra tabs and reconnects cannot bypass it.
- Make logout POST-only and update the admin logout page, closing the GET logout CSRF.
- Group IPv6 addresses by `/64` for all per-IP limits so clients cannot rotate within their subnet.
- Raise the guest `/start` limit to 100 per 10 minutes and answer `busy` with exponential client backoff.
- Accept `moderatorIds` (immutable Twitch user ids) alongside the mutable moderator nick list.
- Verify Steam OpenID assertions with `check_authentication` so forged callbacks cannot authorize an arbitrary Steam account.
- Bind Twitch, Discord and Steam logins to an OAuth `state` cookie and reject stale Telegram signatures (5 minutes for the login widget, a day for the Mini App).
- Cap request bodies at 64 KB, bound guest `/start` and WebSocket sockets per IP, trim the session map, and limit WebSocket frames to 16 KB.
- Await async route handlers and log unhandled rejections instead of letting a rejected promise stop the server.
- Send the Discord access token to the `hoops` service in the `Authorization` header and validate session tokens before reading session files.

## 12.12.2026
- Keep anti-bot analysis and workers in server TypeScript; manual tools reuse the shared implementation without server dependencies on tools.
- Add an admin anti-bot dashboard with worker-based analysis, account/IP bans and timeouts, opt-in automation, evidence and moderation history.
- Preserve account cooldowns through OAuth, expire all ban types, and return bounded failures for banned HTTP requests.
- Count unique authorized accounts per IP instead of sessions, handle live auth changes, and verify shared cooldowns across tabs and sessions.
- Enforce per-IP session limits on WebSocket admission, retain open sessions until their last tab closes, and normalize trusted proxy IPs.
- Add 50% white fills to login and logout icons to match the toolbar and keep them visible on dark backgrounds.
- Align canvas rendering and touch coordinates at emulated mobile pixel ratios in Chromium.
- Reduce window title fonts from 28px to 21px, including the HTML FAQ fallback.
- Match chat send states to the supplied artwork, including the original arrow, wider bevel and input hover background.
- Integrate the chat send button into the input border with light hover, dark pressed state, a white active arrow and keyboard support.
- Remove the one-off skin extraction script and its README instructions; builds use the existing skin assets.
- Apply the shared pb-skin window frame and recessed inner borders to the color picker, with the title "Цвет".
- Use extracted pb-skin artwork and nine-slice borders to preserve original bevels, stripes and close icons across existing window sizes.
- Match the reference grey recessed close button, neutral header and palette stripes, and sunken inner window borders.
- Restyle Chat, Rating, FAQ, login, palette and timelapse frames to match pb-skin.png with square bevels and striped window titles.

## 06.12.2026
- Extend timelapse speed presets with 0.01x, 0.05x and 16x, including step controls and dropdown selection.
- Add 0.1x timelapse speed and restore click-to-toggle pixel counts and elapsed/total viewing time without a unit selector.
- Add timelapse speed presets with minus/plus controls, an explicit pixels/remaining-time selector, and responsive keyboard-accessible controls.
- Replace text WebSocket heartbeats with single-byte binary ping 0x06 and pong 0x07 in the game, admin and server.
- Document distinct localhost, IPv4 and IPv6 development origins to prevent WebSocket rejection on 127.0.0.1.
- Report rejected WebSocket sessions with close code 1008 and log browser close details to diagnose reconnect loops.
- Accept the configured site host as a WebSocket origin and document the Trunk development origin to prevent local reconnect loops.
- Move pixel placement to WebSocket protobuf commands with correlated results, preserving authorization, cooldown, IP limits and bans.
- Let pixel tooltip author rows grow to fit fallback font metrics instead of hiding Japanese names and emoji.
- Load Japanese and emoji fallback fonts before showing pixel tooltip authors, even when chat has not been opened.

## 05.12.2026
- Increased season timer padding to preserve outline corners at the left edge.
- Fixed clipping around the season timer outline and reduced its thickness from 2px to 1px.
- Limited link hover highlighting to the season-finished banner; chat and other styled links retain their original colors.
- Documented disabling Secure session cookies for local HTTP development to avoid Safari reconnect loops.
- Open external season-finished links in a new tab while keeping platform and timelapse links in the current tab.
- Blocked canvas gestures beneath the season-finished banner and restored the React link hover color.
- Removed unused `config.json` keys and fixed the admin stream freeze toggle rejecting requests without `withBg`.
- Moved the admin tools icon back to the last position in the top toolbar, after About.
- Fixed clipped bottom and right corners of mobile palette swatches by rounding the inner bevel contour.
- Styled the About window like other game panels, added a question-mark icon, and replaced the HTML panel with a draggable Slint window when JavaScript is enabled.
- Added an HTML game guide, unique timelapse content and metadata, and consistent canonical URLs across SEO files.
- Show the logo in the top-left corner and a centered 404 image when JavaScript is disabled.

## 29.11.2026
- Centered the padded mascot image on the canvas corner, matched the reference size, and placed his hands above the field.
- Added mascot to the Rust/Slint canvas corner, moving and scaling with the field and hidden when the snapshot is unavailable.
- Replaced the React canvas corner character with mascot, aligned to the top-left corner and scaling with the canvas.

## 23.11.2026
- Reworked the admin panel with a shared dark GUI theme (`styles/gui.scss`) and accessible, labeled controls.
- Split admin sections into `api.ts` and `model.ts` modules and added `scripts/tests/admin-*.test.cjs` unit tests.
- Added a canvas pixel highlight marker that follows the selected pixel and avoids overlapping the floating panels.
- Bumped the package version to 2.0.0 and gave Parcel dev builds separate `dist`/`cache` directories under `.parcel-cache`.

## 17.11.2026
- Added `tools/analyzePixels.js` with `tools/pixelSynchronization.js` and `tools/renderPixelReport.js` to flag automation and coordinated accounts in `pixels.log`, plus tests and docs.

## 16.11.2026
- Chat input now scrolls horizontally, so a long draft keeps the caret in view instead of running past the field.
- Fixed chat links to YouTube videos whose id contains `-` or `_`, such as `watch?v=oQT-SYyppYI`.
- Vendored `i-slint-core` in `vendor/slint-core` via `[patch.crates-io]` to fix clicks on chat links wrapped across several lines, plus a `wrapped_chat_link` test.
- Restructured the repo into npm and Cargo workspaces: `apps/admin` (React/Parcel), `apps/app` (Slint + Trunk) and `apps/server`.
- Added a Slint + Rust WebAssembly client with build/activation scripts and a `PIXELBATTLE_SLINT_DEFAULT` deploy toggle.
- `tools/prepareTimelapse.js` now writes a complete snapshot for every part and marks archives with `completeSnapshots`.
- Updated `canvas` to 3.2.3 and removed the `nan` override.
- Local auth now builds the login redirect URL from the request host.

## 21.09.2026
- Refactored `tools/drawEpisode.js` to render episode frames in parallel via `child_process.fork` (`DRAW_EPISODE_WORKERS` sets the worker count), byte-identical to serial output.
- Fixed `tools/drawEpisode.js` keeping residue of the previous frame: the frame canvas is now cleared (`ctx.clearRect`) before each draw, so smaller or transparent backgrounds no longer show stale pixels.

## 20.09.2026
- Fixed `tools/drawEpisode.js` failing with `ENOENT` when the output `frames/` directory does not exist: the directory is now created automatically before rendering.
- Fixed `tools/drawEpisode.js` crashing with `EISDIR` when the background directory (e.g. `./tmp`) contains subdirectories: only image files (`.jpg`/`.jpeg`/`.png`/`.webp`) are now used as background frames.
- Added a debug overlay to `tools/drawEpisode.js` (enabled via the `debugInfo` flag) that draws frame number, last rendered pixel, expansion number, canvas size and expansion shift in the top-left corner of every frame.
- Fixed `tools/prepareTimelapse.js` expanding the canvas: the previously rendered image (and the emitted `expand.shift`) now uses the shift delta between consecutive expansions instead of the cumulative shift, so the image is no longer offset twice on multi-axis expansions.
- Added `scripts/packTimelapse.sh`, which copies archived episode timelapses into `tmp/timelapse/<season>/` and generates `tmp/timelapse/index.json` with the season list.
- Added `tools/loadColorSchemes.js`, which loads the color schemes from `server/constants/colorSchemes.ts` via `ts-node`, so `tools/prepareTimelapse.js` and `tools/drawEpisode.js` work on Node 18 as well as Node 24+ instead of relying on the experimental `require('.ts')`.
- Pinned `nan` to `^2.29.0` for `canvas` via npm `overrides` so the native module compiles on Node 24 (canvas 2.11.2 requires a newer `nan`).

## 05.09.2026
- Moved `server/tools` one level up to the repo root `tools/` and fixed all relative import paths.
- Added a husky pre-commit hook that runs `npm run build && npm run render` and aborts the commit on any build/render error.
- Added a mandatory rule to CLAUDE.md requiring a CHANGELOG.md entry for every change.
- Fixed admin activity maps to account for canvas expansion shifts (shiftX/shiftY) and the current canvas size.
- Fixed tools/drawEpisode.js to restore the previous canvas at the shift delta (like the live expand) instead of the full cumulative shift when the board expands.
- Fixed tools/drawEpisode.js collapsing the last frames: the trailing empty line of `expands.log` was parsed as a phantom expansion (its `shiftX/shiftY` become `0`), which reset the current shift back to `(0,0)` and redrew all content up-left, leaving the bottom-right of the board empty/white. Empty expands lines are now filtered out.
