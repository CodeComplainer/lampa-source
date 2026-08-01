# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Lampa is a media-center web app (torrents / online cinema / IPTV) that runs on TVs, Android, and browsers. This repo is the app source. The user runs Lampa on an **LG webOS TV** and wants to build **custom plugins** for it.

## Commands

```bash
npm install          # first-time setup
npm run start        # gulp default: watch + build + browser-sync serving ./build/web at http://localhost:3000
npm run debug        # same, but bundles with inline sourcemaps (isDebugEnabled = true)
npm run test         # vitest (specs in ./spec)
npm run doc          # generate JSDoc-style docs to ./build/doc/index.html from @doc comments
```

There is no lint step. Tests use vitest; run a single test with `npx vitest run spec/seasons_parser.spec.js` (or `npx vitest -t "<test name>"`).

Gulp packaging tasks (invoke with `npx gulp <task>`): `pack_webos`, `pack_tizen`, `pack_github` build platform bundles into `./build/<platform>/`; `pack_plugins` bundles all plugins; `write_manifest` regenerates `index/github/assembly.json`.

## Fast local dev loop (for plugin work)

`npm run start` must be running once to produce `build/web/` and serve it. Restarting it is cheap (~100 ms) as long as `build/web/app.js` exists: chokidar is started with `ignoreInitial`, so it no longer fires an `add` event per existing file and no longer triggers a full rebuild on every start. The full chain runs only when `build/web/` is empty, or when a `src/`/`public/` file actually changes — and that chain still costs **~1.5–2 min**, which is why plugin work must not go through it.

Use the dedicated single-plugin builder instead (~1.5–3 s):

```bash
node tools/plugin-dev.js <name> --watch
```

It compiles `plugins/<name>/css/*.scss`, rolls up `plugins/<name>/<name>.js`, resolves `@@include` directives, and writes both `build/web/plugins/<name>.js` and `dest/<name>/<name>.js` — served at `http://localhost:3000/plugins/<name>.js`.

**`plugins/` is deliberately excluded from gulp's watcher** ([gulpfile.js:273](gulpfile.js:273)). While both watched it, they raced for the same output file: an edit kicked off gulp's 1.5–2 min chain, which ends by copying `dest/<name>/<name>.js` over `build/web/plugins/` ([gulpfile.js:184](gulpfile.js:184)) — overwriting a fresh bundle with one built before the edit, minutes later, in the middle of debugging. That produced bundles calling functions that weren't in them, and sessions spent debugging code the browser never had. Writing both paths from `plugin-dev.js` closes the remaining hole: a `src/` change still triggers the copy, but it now copies the same bytes.

**Loading a plugin without clicking through the TV UI**: Lampa reads its plugin list from localStorage key `plugins`, an array of `{url, status}`. Set it in the browser and reload:

```js
localStorage.setItem('plugins', JSON.stringify([{url: 'http://localhost:3000/plugins/devtest.js', status: 1}]))
```

`plugins/devtest/` is a scratch plugin used to smoke-test this loop (adds a menu item + Noty). Verify a plugin loaded by checking its `window.plugin_<name>_ready` flag.

`docker-compose.yml` runs TorrServer (`ghcr.io/yourok/torrserver`) at `http://localhost:8090` for testing torrent playback locally; data lands in the gitignored `.torrserver/`.

### Settings survive a fresh browser profile

The debug browser starts with an empty profile, so Lampa's localStorage — parser, TorrServer
address, plugin list — is wiped every session. `tools/dev-settings.js` hooks browser-sync and
injects a snippet ahead of `app.js` that restores a snapshot from the gitignored
`tools/dev-settings.json`. Keys already present are never overwritten, so changes made in the
app survive a reload. To capture the current state, run `devSettingsSave()` in the browser console.

### Debugging on the TV

`video.audioTracks` does not exist in Chrome and webOS builds its track list from
`webos.sourceInfo` ([video.js:652](src/interaction/player/video.js:652)), so **audio and subtitle
switching cannot be tested in the browser at all** — only on the device.

Lampa's own «Консоль → Терминал» is not usable for this: verified that the CUB server does not
relay `terminal_eval` between devices of an account, the channel only works from their own web UI.

Instead, `plugins/devtools/` opens a channel to the dev server: the TV polls it, evaluates what
comes back and returns the result, and ships its console along the way. Connect it once on the TV
as `http://<laptop-ip>:3000/plugins/devtools.js`, then:

```bash
node tools/tv.js --deploy memory
```

That is the whole debug cycle: it builds the plugin, points the TV at this machine, restarts
Lampa and **waits until the plugin is actually loaded** (~10 s). Without the wait, the next
command lands in a still-loading Lampa and answers "no response", which reads like a broken
plugin.

`--state` dumps the current screen, card, audio and subtitle tracks, player `params` and the
stored record — the things worth looking at during playback. `--press <selector>` clicks for
the user, `--plugins` lists what is connected and from where, `--logs` prints the TV console,
`--local` / `--github` switch every own plugin at once, `--status` shows whether the TV is
connected, `--reload` restarts Lampa. Arbitrary expressions still work: `node tools/tv.js "<js>"`.

Prefer the named commands over raw expressions in bash: a `$(...)` from jQuery is eaten by the
shell as command substitution.

The channel evaluates arbitrary code, so it is restricted to the local network on both ends: the
plugin refuses to start unless the address it was loaded from is private, and the bridge
(`tools/tv-bridge.js`) answers `403` to everyone else. **`devtools` must never be published.**

## Build architecture

Gulp + Rollup, no bundler config files beyond `gulpfile.js`.

- **App bundle**: `merge` task rolls up `src/app.js` (entry) → single IIFE `dest/app.js` via Rollup + Babel (`@babel/preset-env`). `uglify_task` concats to `dest/app.min.js` and substitutes `{__APP_HASH__}` / `{__APP_BUILD__}` placeholders. `build_web` copies the result to `build/web/`.
- **Plugins**: the `plugins` task iterates every subdirectory of `plugins/`, and for each folder `X` rolls up `plugins/X/X.js` → `dest/X/X.js`, then copies to `build/web/plugins/X.js`. **The entry file must be named after its folder** (`plugins/foo/foo.js`). SCSS in `plugins/X/css/*.scss` is compiled + minified in place.
- **`@@include` directive**: plugin sources use `gulp-file-include` (`@@include('../plugins/foo/css/style.css')`) to inline CSS/assets into the JS bundle at build time. This is why plugins ship as a single self-contained `.js`.
- `watch` debounces changes and re-runs `series(merge, plugins, sass_task, lang_task, sync_web, build_web)`; browser-sync serves `build/web/`.

## App structure (`src/`)

`src/app.js` is the entry point. It wires every module and, near the end, assigns the global **`window.Lampa`** object exposing ~120 modules (see the large `window.Lampa = { ... }` literal). This global is the plugin API surface — plugins reference `Lampa.Component`, `Lampa.Storage`, `Lampa.Listener`, `Lampa.Manifest`, etc., and do **not** import from `src/`.

Directory roles:
- `src/core/` — foundation: `manifest.js` (versions, domains, plugin registry via `Manifest.plugins` setter), `plugins.js` (loads external plugins by URL from Storage), `storage/`, `account/`, `api/`, `platform.js`, `controller.js` (D-pad/remote navigation), `component.js` (`Component.add(name, class)` registry for screens).
- `src/interaction/` — UI: `activity/` (screen lifecycle), `player/`, `settings/`, `card.js`, `menu/`, `head/`, `select.js`, `scroll.js`, etc.
- `src/components/` — feature components (e.g. `torrents/parser.js`, covered by specs).
- `src/services/`, `src/utils/`, `src/templates/`, `src/lang/` (translations; `ru`/`en` bundled, others fetched at runtime), `src/sass/`.

`src/core/manifest.js` holds `app_version`/`css_version` (used to gate features via `Manifest.app_digital`), domain names, and the in-app plugin list.

## Plugin architecture

Plugins are standalone `.js` files loaded at runtime by URL through the in-app Extensions UI (`src/core/plugins.js` → `Storage.get('plugins')`). They interact only through `window.Lampa`. Structure of `plugins/*/` (see `plugins/iptv`, `plugins/online`, `plugins/snow` as references — simple → complex):

```js
function startPlugin() {
    if (window.plugin_foo_ready) return
    window.plugin_foo_ready = true            // idempotency guard, always present

    // Register a manifest (adds to menu, main screen rows, etc.)
    Lampa.Manifest.plugins = { type: 'video', name: 'Foo', component: 'foo', ... }

    // Register a screen component if the plugin has its own page
    Lampa.Component.add('foo', ComponentClass)
}

// Run now if app is ready, else wait for the ready event
if (window.appready) startPlugin()
else Lampa.Listener.follow('app', e => { if (e.type === 'ready') startPlugin() })
```

Key plugin APIs: `Lampa.Component.add`, `Lampa.Manifest.plugins` (setter appends), `Lampa.ContentRows.add` (v3.0+, gate with `Lampa.Manifest.app_digital >= 300`), `Lampa.Storage`, `Lampa.Listener`, `Lampa.Settings`/`SettingsApi` (config screens), `Lampa.Lang` (translations), `Lampa.Activity`, `Lampa.Player`.

**Building a custom plugin here**: create `plugins/myplugin/myplugin.js` (+ optional `css/`, `lang.js`, `component.js`), run `npm run start`, and the bundled result is served at `http://localhost:3000/plugins/myplugin.js`. Add that URL in Lampa's plugin catalog on the TV to load it. Note: several plugin folders are gitignored (`plugins/clear`, `anime`, `trailers`, etc.) — untracked local plugins are expected.

## Notes

- Version 3.0 restructured the project; see [UPGRADE.md](UPGRADE.md) for migration and API changes. Gate new-API usage on `Lampa.Manifest.app_digital`.
- jQuery (`$`) is a global used throughout, including in plugins.
- Comments and console logs are largely in Russian; keep new comments consistent with surrounding code.
