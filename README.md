# MAGNET BREAK

**MAGNET BREAK** is an original 3D magnetic team-arena shooter that runs entirely in the browser (Three.js + Rapier physics + TypeScript + Vite).
Players fight with weapons, abilities and a real physics-driven **magnet core**: pull, push, rotate and anchor props, rip the Flux Core out of the enemy's hands, or sling yourself across the arena with magnetic movement.

- Bright, colorful "neon-sport" presentation, fully original names, characters, weapons, maps and UI.
- Runs on **PC (keyboard + mouse or gamepad)** and **smartphones (landscape, multi-touch + optional gyro)**.
- Real physics: Rapier rigid bodies, character controller, ray-casts, impulses and object pools.
- **Local & Online play** — play locally against AI bots, train or sandbox, **or host/join real online matches** via the bundled WebSocket room server (`npm run online`, see [Online Multiplayer](#online-multiplayer)).

---

## Quick start

Requirements: Node.js 20+ (developed on Node 26), npm.

```bash
npm install
npm run dev       # Vite dev server with HMR (http://localhost:5173)
npm run build     # tsc --noEmit && vite build -> dist/
npm run preview   # serve the production build
```

Open the printed URL in a desktop browser (Chrome/Edge/Firefox) or a phone browser on the same network (Vite `--host`).
The first click on the game canvas asks for pointer lock on desktop. On touch devices the game switches automatically to the touch HUD. Desktop players can also force the touch HUD on with **Settings → Controls → TOUCH CONTROLS · MOBILE MODE → ON (MOBILE MODE)** to try the mobile layout with a mouse.

---

## Controls

### PC — keyboard & mouse (all keys can be rebound in Settings → Controls)

| Action | Default | Notes |
| --- | --- | --- |
| Move | `W A S D` | Sprint is the default top speed; strafing is fast |
| Look | Mouse | Click canvas to lock the pointer; `Esc` releases / pauses |
| Jump / **Repulse Jump** / Air Hop | `Space` | On the ground: jump. In the air: Repulse Jump (12 energy) or, when energy is short, a free light Air Hop. One air jump per airtime |
| Dash / **Mag Dash** | `Shift` | On ground: burst dash. In air while holding magnet: dash toward the targeted object |
| Slide / **Slide Hop** | `Ctrl` | Low-profile slide with momentum; jumping out of a slide keeps the slide speed and adds a small kick |
| Fire | `LMB` | Primary fire (hold / charge depends on weapon) |
| Alt Fire / Scope / Vent | `RMB` | Secondary mechanic of the active weapon (see weapon table) |
| Reload | `R` | Normal reload; on `PULSE` it instantly purges heat / ends overheat |
| Magnet (hold) | `E` | Applies the current magnet mode to the focused object / enemy core |
| Cycle magnet mode | `Q` | `ATTRACT` → `REPEL` → `ROTATE` |
| Anchor / Combine | `F` | Anchor a dynamic object for 6 s; combine with a nearby placed anchor to build a field |
| Ability | `G` | Fires the equipped ability when the gauge is full |
| Switch weapon slot | `1` / `2` | Slot 1 = primary, slot 2 = secondary |
| Toggle view | `V` | First-person ↔ shoulder camera. In first person your own avatar is hidden (only the weapon view-model is drawn) |
| Scoreboard (hold) | `Tab` | Live scoreboard |
| Pause | `Esc` | Pause menu (resume, settings, change loadout, leave) |

### Gamepad

Standard gamepad mapping is supported (left stick move, right stick look, buttons/triggers mapped to jump, dash, fire, alt fire, magnet, ability, etc.). Touching the mouse/keyboard switches control back instantly. Gamepad input is active as soon as the browser reports a connected pad.

### Smartphone / tablet (landscape recommended)

- **No accidental zoom:** pinch-zoom, double-tap zoom, multi-touch page zoom and `Ctrl`+wheel zoom are blocked in-game and the layout is locked to the visible viewport (`100dvh`), so the screen stays fixed while you play. Text inputs stay 16 px so mobile browsers do not auto-zoom forms.
- **Left thumb — fixed thumbstick (Roblox-style):** the circular base is parked at the lower-left with a knob inside it. Touch anywhere in the left zone (you do not have to hit the base) and the knob follows your thumb relative to the fixed base; lifting the thumb snaps it back.
- **Right thumb:** drag anywhere outside the stick and buttons to aim (multi-touch aware — one thumb can move while the other aims/fires/looks).
- **Right thumb — action cluster (Roblox-style):** a large `JUMP` button in the bottom-right corner, `FIRE` (largest ring) just left of it, `MAG` above `JUMP`, `ULT` above `FIRE` (shows a live charge % / READY / remaining seconds and glows), and `DASH` to the left of `ULT`.
- **Top row (small tabs):** weapon slots `2` / `1`, `R` reload/vent, `VIEW`, `USE` (anchor/combine), `MODE` (magnet mode).
- **HUD:** top-center score bar, top-left compact magnet panel, bottom-left HP/MAG bars, bottom-center compact weapon readout and the ability ring above it. All buttons are hit-testable at their centres and the stick never overlaps the cluster.
- **CUSTOM TOUCH LAYOUT (draggable buttons):** open **Pause → Settings → Controls → CUSTOMIZE TOUCH LAYOUT** to enter layout-edit mode. Drag any touch button (stick, FIRE, JUMP, DASH, MAG, ULT, tabs…) to a new spot; positions are stored as normalised viewport coordinates in `Settings.touchLayout` (sanitised + clamped on load), persist across reloads (`mb_settings_v1`), and work together with left-handed mode, button scale and opacity. `RESET LAYOUT` restores the defaults.
- **HANDEDNESS (TOUCH):** `LEFT` swaps the default stick/cluster sides for left-handed players while still respecting your custom positions; button size and opacity are adjustable.
- Gyroscope aiming can be enabled in Settings → Controls (requires a user gesture / sensor permission on iOS).
- **Mobile mode:** `TOUCH CONTROLS · MOBILE MODE` in Settings → Controls has `AUTO` (default: phones/tablets get touch controls, desktops get keyboard + mouse), `ON` (force the touch HUD and mobile layout on any device, e.g. to test the mobile layout on a PC) and `OFF` (always keyboard + mouse). Switching it live releases pointer lock and swaps the HUD immediately.
- Pointer lock is not used while touch controls are active; the desktop lock hint stays hidden and the game never auto-pauses when the lock is gone in mobile mode.

### Sandbox-only keys (desktop)

| Key | Effect |
| --- | --- |
| `B` | Spawn a light crate 3 m ahead |
| `N` | Spawn a heavy crate |
| `M` | Spawn a Flux Orb (core-like sphere) |
| `X` | Undo / remove the last spawned object |
| `C` | Clear all spawned objects and reset props |

---

## Core mechanics

### Movement

- Custom kinematic character controller on Rapier. Ground acceleration, air control, ground friction, gravity, sprinting, sliding, wall cling and rail/moving-platform riding.
- **Slide Hop:** jumping while sliding launches slightly higher (1.04× jump speed), ends the slide and converts the momentum into slide speed × 1.08, so slide → jump → air jump chains move fast across the arena.
- **Air jumps (one per airtime):** with at least 12 energy the air jump is the **Repulse Jump** (costs 12 energy, launches at 8.4 m/s upward with a camera kick and cancels an active dash); with less than 12 energy it becomes a free **Air Hop** (7.6 m/s, keeps momentum). A third press in the same airtime does nothing. Touching the ground or slide-hopping resets it; a Mag Dash also refreshes it.
- **Mag Dash**: hold magnet + dash in the air to dash toward the focused object (needs a magnet target); regular dash works on the ground.
- **First-person view:** your own body/name ring is hidden whenever the camera is in (or blending into) first person, so it never blocks the view; the weapon view-model, crosshair and HUD stay visible. Third person still shows your avatar and ring.
- Health regenerates after 6 s without damage (15 HP/s). Energy regenerates passively and from magnetic play.
- Pre-round freeze: during the countdown you can look around, but cannot move, fire or capture.

### Magnet system

The magnet is the heart of the game and uses actual Rapier bodies and forces.

- **Focus:** a ray from the camera finds magnetic objects (crates, canisters, cores, anchors, gates, rails and other dynamic props) and enemy players carrying the core.
- **Modes** (`Q` to cycle):
  - `ATTRACT` — pull the object toward your aim point; objects become heavier "weapons" when slung.
  - `REPEL` — shove objects away; can knock enemies off objectives.
  - `ROTATE` — lifts the object slightly and spins it around the vertical axis (spin direction follows your view); spinning props carry momentum and shove whatever they hit.
- **Interaction distances:** each object has a mass class (light / medium / heavy / fixed) and a focus range. Fixed objects can be anchored but not moved.
- **Anchor (`F`):** pins a dynamic object in space for 6 s (consumes energy per second). If you stand near an anchor you placed, pressing `F` on another object **combines** them: this creates a magnetic field between the two anchors (launch rails, deflection fields, pressure plates).
- **Core play:** in relay-style modes the Flux Core is a heavy magnetic object. It can be picked up / carried by touching it, ripped toward you with `ATTRACT`, blasted away with `REPEL`, or anchored to hold a lane.
- **Energy:** every magnet action costs energy (magnet hold drains slowly, impulses cost per second, anchoring costs more). When energy hits zero the magnet shuts off with a short lockout. Energy regen is paused briefly after spending and accelerated while you stand in a friendly field / anchor network.
- **HUD:** the magnet panel (top-left) shows the current mode, the focused target's name/weight, distance and the required energy. On touch devices this panel is compact.

### Damage, deaths and respawns

- Hit-scan and projectile weapons with falloff, crits (headshots on the upper capsule), splash and knockback.
- Shields/absorption pools from abilities intercept damage before health.
- Kills award score (team modes: 1 kill + assists 50; FFA: 1 kill = 1 score), deaths increment, respawn after a short timer with brief invulnerability. Falling into the void kills the player ("VOID").
- Friendly fire is disabled by default (except self-damage from your own explosives reduced).

---

## Weapons (11)

Each loadout has a **primary** and a **secondary** weapon (any two different weapons unlocked at your level, bound to `1` / `2`) and one **ability**. Every weapon has a distinct primary fire, and each one has its own alt-fire / special handling (`RMB`). The roster was rebalanced across damage, fire rate, spread, projectile speed and range, and three new mechanic-driven weapons were added.

| Weapon | Role | Primary | Alt fire (`RMB`) |
| --- | --- | --- | --- |
| **COIL BLASTER** | Starter rifle | Fast energy bolts; hold to charge a stronger shot | 3-bolt burst (`COIL BURST`) |
| **PULSE REPEATER** | Sustained automatic | Repeating pulse bolts; builds heat and overheats if held too long | **PULSE SWEEP** — 5-shot fan sweep; while overheated, alt-fire vents the heat instantly |
| **ARC DISC** | Bouncy area control | Launches a ricocheting energy disc that damages on contact | **RETURN CONTROL** — recalls all your discs back to you |
| **RAIL SPEAR** | Precision piercing | Charge and release a rail shot that pierces up to 2 targets (charged deals bonus damage) | Hold to scope (zoom 0.6×) |
| **SCRAP BURST** | Close-range burst | Short-range 8-pellet shrapnel blast (uses 2 of 24 shells, semi-auto) | **SCRAP OVERLOAD** — spends 6 shells on an 18-pellet heavy cone volley |
| **TETHER LANCE** | Mobility / control | Fires a tether; attaches to players and magnetic objects | **PULL** — reel yourself toward the tethered target (great for vertical routes and escapes) |
| **ANCHOR DRIVER** | Field builder | Fires anchors that stick into the world (max 2 at once) | Recall the last placed anchor |
| **MAG HAMMER** | Melee bruiser | Tap for a quick swing, hold (up to 0.9 s) and release for a heavy arc slam with knockback and impact shockwave | — (charge replaces alt-fire) |
| **PRISM CARBINE** | Spread skirmisher | Fires a 3-bolt prism fan that sweeps a small arc | **PRISM FLARE** — 7-bolt wide fan (costs 3 ammo) |
| **ARC MORTAR** | Area denial | Ballistic lobbed shell that lands on the aimed point and explodes (splash damage + prop impulse) | **CLUSTER SHELL** — small blast at impact plus 3 scattered bomblets (costs 3 ammo) |
| **FLAK CANNON** | Airburst | Flak shell that bursts near the target or on impact, spraying shrapnel | **AIRBURST BARRAGE** — wider 16-pellet airburst |

Projectiles are pooled. Hits are resolved against player capsules, magnetic objects (which receive impulses and can be knocked loose) and world geometry.

---

## Abilities (8)

The ability gauge fills over time and from dealing damage / playing the objective; at 100% press `G` (or `ULT` on touch).

| Ability | Effect |
| --- | --- |
| **MAGNETIC OVERLOAD** | Wide radial pulse around you: heavy knockback and damage to enemies, shoves every loose prop away |
| **VECTOR DOME** | Deploys a dome with an absorption pool: enemy projectiles hitting the dome drain the pool instead of hurting allies inside; also heals allies slowly; collapses at pool 0 |
| **GRAVITY WELL** | Throws a gravity well to the aim point; pulls loose objects and slows/holds enemies inside |
| **MAG SLING** | Instant magnetic sling to the aimed ground point (short range); leaves a trail and grants brief invulnerability |
| **ORBITAL ARMOR** | 3 orbiting plates; each plate fully blocks one hit (any damage type) and then shatters |
| **POLARITY SHIFT** | Reverses the magnetic polarity of a field: enemy projectiles inside are slowed, enemies move slower, while your side gets a speed/energy edge |
| **ANCHOR NETWORK** | Places 3 pylon anchors on a triangle around you; allies inside move faster, have longer/stronger magnet range, and regenerate energy |
| **FLUX OVERDRIVE** | 8 s overdrive: +22% move speed, +60% magnet range, +85% magnet force and −45% magnet energy cost |

---

## Modes (8)

| Mode | Teams | Objective | Win condition |
| --- | --- | --- | --- |
| **FLUX RELAY** | 4v4 | Carry / magnet the enlarged Flux Core into the enemy goal zone (CYAN defends −Z, AMBER defends +Z); the core auto-bounces off arena walls with a lively rebound | First to 3 goals, or highest score when the 5:00 timer ends. Ties trigger a 30 s **OVERTIME** (next goal wins; still tied = DRAW) |
| **DUAL BREAK** | 2v2 | Same rules as Flux Relay on smaller squads | First to 3, 4:00 |
| **CIRCUIT CONTROL** | 3v3 | Capture 3 conductor plates / terminals; hold them to generate score over time | First to 300 points, 5:00 |
| **ORB CHASE** | 4v4 | A small golden orb darts freely around the arena and actively flees the nearest player (never climbing too high). The arena's morphing pylons shift in real time to match the orb's position | **Catch the orb to end the match instantly — the catching team wins.** Eliminating opponents also scores +1 team point each; first to 20 points or the 4:00 timer is the fallback |
| **MEGA OVERLOAD** | 6v6 | Large-team Flux Relay with more players and 5 goals to win (chaos mode) | First to 5, 7:00 |
| **FREE MAGNET** | FFA (8) | Free-for-all; every player for themselves, bots included | First to 25 eliminations (kills only; assists don't score in FFA), 5:00 |
| **TRAINING** | You + 4 passive dummies | Infinite time: practice movement, magnet, every weapon, ability and alt fire; dummies respawn quickly | No end condition — leave from the pause menu |
| **SANDBOX** | Solo | No bots, no timer; use magnet / anchors on props and spawn your own crates/orbs with `B`/`N`/`M` | No end condition |

**Maps (5):** SKYLINE DISTRICT (open rooftop arena, skyline, jump pads and rails), MECHA FACTORY (indoor lanes, heavy machinery, catwalks), OCEAN RING (floating circular platform over water), NEON PLAZA (urban plaza with three conductor plates for Circuit Control), and **AETHER SUMMIT** (new vertical stage: base deck → 3.6 m corner terraces → 7.2 m upper terraces → 10.8 m crown decks → a 12.6 m floating apex platform with stepping stones, linked by staircases, sky bridges and rails). All four classic stages are enlarged to **1.25×** (≈83.5 m × 88.5 m playable footprint and matching wider bounds/spawn/objects) and every mode can be launched on every map; menus show the recommended map for each mode.

### Bots

- 4 difficulty levels (EASY / NORMAL / HARD / EXPERT) that change reaction time, aim error, aggression and magnet/ability usage.
- Bots use the same Player / Weapon / Ability / Movement systems as the local player (they fire real projectiles, take real damage, activate abilities, carry the core, capture terminals, use anchors and magnets).
- Bots validate line-of-sight with raycasts (ignoring their own collider), strafe, retreat, chase, and can be knocked off ledges or killed by the void.

---

## Progression, loadout & profile

- **XP & levels:** every match awards XP (score, objectives, kills, win bonus) and credits. Level-up threshold: `XP_TABLE(level) = round(900 + level*320 + level*level*45)`.
- **Unlocks:**
  - Level 2 — `ARC DISC`, `VECTOR DOME`
  - Level 3 — `RAIL SPEAR`, `GRAVITY WELL`
  - Level 4 — `SCRAP BURST`, `MAG SLING`
  - Level 5 — `TETHER LANCE`, `ORBITAL ARMOR`
  - Level 6 — `ANCHOR DRIVER`, `POLARITY SHIFT`
  - Level 7 — `MAG HAMMER`, `ANCHOR NETWORK`
  - Level 8 — `PRISM CARBINE`, `FLUX OVERDRIVE`
  - Level 10 — `ARC MORTAR`
  - Level 12 — `FLAK CANNON`, skin `EMBER CIRCUIT`
  - Level 15 — skin `VOID CURRENT`
  - Levels 9 / 12 / 15 — skins `AURORA SHIFT`, `EMBER CIRCUIT`, `VOID CURRENT`
- **Loadout screen:** choose primary + secondary weapon and one ability from unlocked items, plus skin; shows stats.
- **Profile & settings** persist in `localStorage` through the versioned save layer (`core/SaveSystem.ts`): XP, level, credits, unlocked items, loadout, matches/wins, bindings, sensitivity, FOV, quality preset, audio volumes, colorblind assist, language and custom touch layout.
- **Save data & integrity:** the six player-data keys (`mb_profile_v1`, `mb_settings_v1`, `mb_loadout_v1`, `mb_lobby_v1`, `mb_online_url_v1` and the tutorial flag) stay in place as plain/versioned JSON (`__v: 2`), so existing v1 saves migrate in place without losing progress. Each write goes through validation (`sanitize`) + read-back verification, keeps a one-version backup (`mb_save_bak_<key>`), auto-recovers corrupt primaries from that backup and repairs invalid fields to safe defaults. Multi-slice operations use `saveSystem.commit({ opId, writes })`: all-or-nothing with rollback on quota/validation failure, idempotent replay (a re-used `opId` never double-applies), and interrupted writes are recovered on next boot. Metadata and the op journal live in `mb_save_meta_v2` / `mb_save_ops_v2`; failures surface a toast and `save.lastError` instead of throwing.
- **Results screen:** VICTORY / DEFEAT / DRAW headline, score, XP bar, credits, unlocks, buttons for REMATCH, CHANGE LOADOUT and title.

---

## Settings

Four tabs:

- **VIDEO:** quality preset (LOW / MEDIUM / HIGH / ULTRA / ULTRA PERF — sets shadows, bloom, particle budget and resolution scale together; ULTRA PERF is an FPS-first mode that disables shadows, bloom and most particles), FPS limit, individual toggles for shadows / bloom / motion blur / camera shake, FOV (60–110), draw distance, particle amount, resolution scale.
- **CONTROLS:** touch controls mode (AUTO / ON = mobile mode / OFF), **CUSTOMIZE TOUCH LAYOUT** (drag-and-drop touch buttons + RESET LAYOUT, persisted), mouse & touch sensitivity, gyro on/off + gyro sensitivity, aim assist strength, invert Y, left/right-handed touch layout, touch button scale & opacity, default camera view, camera distance, shoulder offset, and per-action key bindings (click a binding, press a key; RESET BINDINGS restores defaults).
- **AUDIO:** master, music, SFX and UI volume sliders.
- **GAME:** colorblind assist (adds a `colorblind` body class with a high-contrast team palette), crosshair color, show FPS, damage numbers, and the online/crossplay status note (local-only in this build).

Settings apply immediately and are persisted to `localStorage` (`mb_settings_v1`) through the save layer with sanitising on load, so a corrupt save can never break the game (and recovers from the backup copy when one exists).
**Mobile detection:** `touchMode` in settings (`auto` by default). In `auto`, phones/tablets (mobile user agent, or multi-touch + narrow screen, or a coarse primary pointer) get the touch HUD, compact layout and touch hint texts automatically; desktops get keyboard + mouse + pointer lock. `ON` forces the touch HUD/mobile layout on any device (body classes `is-mobile` + `touch-mode`, touch hint texts, pointer lock released, no auto-pause); `OFF` forces keyboard + mouse everywhere. Changing it live swaps HUD, touch controls, lock state and hints immediately, and the value is persisted.

---

## Architecture

```
src/
  shared/          types.ts, constants.ts, gameData.ts, math.ts   (pure data & helpers, no DOM)
  client/
    main.ts        boot, error overlay
    Game.ts        lifecycle: lobby/menu 3D backdrop, match start/dispose, settings application,
                   frame loop (requestAnimationFrame), pause/resume, results glue, window.__magnetBreak
    core/          SaveSystem.ts (versioned slices, migrations, backups, validated writes,
                   atomic + idempotent commit, boot recovery), Settings.ts, Storage.ts (ProfileStore, XP, unlocks)
    physics/       PhysicsWorld.ts (Rapier world, colliders, raycast, character controller, sphere overlap)
    rendering/     Renderer.ts (WebGLRenderer, post-processing bloom, quality scaling), Lighting.ts,
                   Effects.ts (pooled particles, rings, flashes, beams, trails), Materials.ts
    audio/         AudioManager.ts (fully synthesized SFX + music via WebAudio)
    input/         InputManager.ts (keyboard, mouse, pointer lock, gamepad, virtual test input),
                   TouchControls.ts (Roblox-style fixed stick, look pad, thumb cluster, ULT badge, gyro)
    player/        Player.ts (state, colliders, energy, stats), PlayerModel.ts (procedural 3D avatar),
                   PlayerMovement.ts (kinematic controller + dash/slide/wall cling/rail riding)
    camera/        CameraController.ts (first/third person, zoom, recoil, shake, clipping)
    weapons/       WeaponSystem.ts (fire logic per weapon), ProjectileSystem.ts (pooled projectiles, discs,
                   tethers, anchors), WeaponModels.ts, WeaponViewmodel.ts (view-model animation)
    magnet/        MagnetSystem.ts (focus, modes, forces, anchors, combine), MagneticObject.ts (props, core,
                   contacts, visuals)
    abilities/     AbilitySystem.ts (8 abilities, modifiers, damage interception, field updates)
    maps/          MapBuilder.ts + map data (skyline, factory, ocean, plaza at 1.25× scale, summit at 1×):
                   geometry, spawns, goals, terminals, anchors, rails, jump pads, lighting
    modes/         ModeLogic.ts: ModeHost + createMode(id, host): relay / duel / mega (shared Relay mode
                   with bouncing core), circuit, chase (ORB CHASE + arena morph), free, training, sandbox
    bots/          BotController.ts: perception (raycast LOS), decisions, movement, aim, abilities, magnet use
    match/         Match.ts: owns all gameplay systems; fixed 1/60 step; input → combat → physics →
                   mode → victory/results; HUD snapshot provider. RemoteMatch.ts: online guest viewer
    net/           NetClient.ts: typed WebSocket client for the online room server
    ui/            Hud.ts, UIManager.ts, OnlineLobby.ts, LoadoutPanel.ts, SettingsPanel.ts, HelpPanel.ts,
                   dom.ts, menuArt.ts
  styles.css       all UI/HUD/responsive/touch styling (100dvh fixed viewport, zoom guards, touch layout)
server/
  online-server.mjs  Node + ws room/relay server (rooms, public list, chat, practice state relay)
scripts/
  smoke.mjs          headless browser smoke test (desktop + --mobile), screenshots + console error capture
  gameplay-test.mjs  deterministic integration test A (33 checks): training, relay, circuit, FFA, sandbox
  gameplay-test2.mjs deterministic integration test B (65 checks): all weapons, all abilities, mode×map
                     matrix, results/progression, persistence, pause/settings
  feature-test.mjs   deterministic test C (58 checks): first-person hidden body, slide hop & air hop,
                     mobile mode forced ON on desktop, phone viewport with real touch events (stick, look
                     drag, FIRE, JUMP, MAG, MODE, pause/resume), button hit-testing & layout overlap
  newfeatures-test.mjs test D (19 checks): ORB CHASE orb flight/altitude/capture-win/kill-points,
                     AETHER SUMMIT heights, scaled stages, big bouncing relay core, PRISM/MORTAR/FLAK
  online-test.mjs    online E2E (14 checks): host/guest room, chat, lobby practice range + hologram +
                     breakable target, live match sync, bot takeover, 0 console errors
  save-ui-test.mjs   save + UI test (40 checks): v1 migration, backups/corruption recovery, quota rollback,
                     atomic/idempotent commit, reload round-trip, shared UI tokens on every screen,
                     in-place lobby updates (DOM identity, draft, scroll, unread badge), 390px reflow
```

Key design points:

- **Pure shared data** (`src/shared`) is imported by client code and tests; IDs are literal union types.
- **Fixed timestep** 1/60 s with accumulator (max 3 substeps), rendering interpolates visually where needed.
- **Object pooling:** projectiles, particles, effects rings/beams, damage numbers, bot projectiles. Geometry/materials are shared; per-quality presets reduce shadow map size, bloom and particle budgets. Menu background stops rendering during matches; the match scene is disposed on exit.
- **Extensibility:** add a weapon by adding an entry to `WEAPONS` + a `tick<Name>` method in `WeaponSystem.ts`; an ability via `ABILITIES` + a `case` in `AbilitySystem.ts`; a map via a new builder module; a mode via `ModeLogic.ts` + `createMode`.

---

## Testing

The project ships automated browser test scripts (Puppeteer Core + a locally installed Edge or Chrome; paths are auto-detected). They spawn `vite preview` (or the WebSocket server for online tests) on dedicated ports, drive the real game through its public actions/UI, and fail on any console error.

```bash
npm run build
node scripts/smoke.mjs             # desktop smoke: boot, menu flow, launch, walk/fire/ability, pause, results
node scripts/smoke.mjs --mobile    # 915×412 touch device smoke with screenshots (m01..m09)
node scripts/gameplay-test.mjs     # integration suite A: 33 checks
node scripts/gameplay-test2.mjs    # integration suite B: 65 checks
node scripts/feature-test.mjs      # feature suite C: 58 checks (first-person body, hops, mobile mode, touch)
node scripts/newfeatures-test.mjs  # new features D: 19 checks (ORB CHASE, SUMMIT, 1.25× maps, core, 3 weapons)
node scripts/online-test.mjs       # online E2E: 14 checks (room server on ws://127.0.0.1:8793)
node scripts/save-ui-test.mjs      # save + UI suite: 40 checks (online server on ws://127.0.0.1:8796)
```

Latest run (this build):

| Script | Result |
| --- | --- |
| `smoke.mjs` (desktop) | pass — 0 console errors |
| `smoke.mjs --mobile` | pass — 0 console errors (screenshots `test-output/m01..m09*.png`) |
| `gameplay-test.mjs` | **33 passed, 0 failed**, 0 console errors |
| `gameplay-test2.mjs` | **65 passed, 0 failed**, 0 console errors |
| `feature-test.mjs` | **58 passed, 0 failed**, 0 console errors |
| `newfeatures-test.mjs` | **19 passed, 0 failed**, 0 console errors |
| `online-test.mjs` | **14 passed, 0 failed**, 0 console errors |
| `save-ui-test.mjs` | **40 passed, 0 failed**, 0 console errors |
| `npm run build` | clean (`tsc --noEmit` + `vite build`) |

What the tests verify (non-exhaustive):

- Boot → title → deploy → mode/map/difficulty selection → launch → countdown → gameplay → pause → results → rematch/title.
- Training: each of the 11 weapons' primary/charged/alt mechanics (including PRISM fan, ARC MORTAR ballistic splash & cluster, FLAK airburst), slot switching, view toggle, damage, kills, respawn, magnet energy drain, ability gauge fill.
- New features suite: ORB CHASE launches on AETHER SUMMIT, orb roams freely and never exceeds its altitude band, touching the orb ends the match instantly with the catching team winning, eliminations add team points; SUMMIT raycast heights base 0 → terrace 3.6 → crown 10.8 → apex 12.6; classic stages are 1.25× (bounds ≥ 80 m); relay core radius ≥ 1.0 and reflects off walls (`vx` flips); PRISM / MORTAR / FLAK primary and alt both damage targets.
- Save/UI suite: legacy v1 profile/settings/loadout/lobby/URL boot intact and become versioned `__v: 2` records with one-version backups; quota failure rolls back primary + backup without consuming credits; corrupt settings JSON auto-restores from backup; `commit()` applies once, replays by `opId` are no-ops, mid-transaction failures roll back every slice and an interrupted pending marker is recovered at boot; profile/settings/language/touch layout/lobby/URL survive reload; every menu screen uses the shared radii/tokens; live lobby updates patch in place (same screen/layout/log/input/member nodes) keeping draft, focus and scroll while showing/clearing the unread badge, with no duplicate chat rows, and reflows to one column at 390px.
- Online E2E: host/guest room join, chat, host starts the practice range and the guest follows, breakable practice target + relocated guest hologram, host exit returns both to the lobby, live match snapshot sync, seamless bot takeover on disconnect, 0 console errors.
- Magnet: focus acquisition on props, ATTRACT/REPEL/ROTATE changes object velocity, anchor/combine, energy exhaustion & regen.
- All 8 abilities: activation consumes gauge, effect exists (overload damages, dome pool, well, sling teleport, armor blocks a hit, polarity field, network nodes, overdrive modifiers).
- Modes: relay core goal scoring in both directions, score limit VICTORY, DEFEAT, overtime and DRAW; circuit capture + score-over-time; FFA bots fight/score/respawn; sandbox spawn/undo/clear; every mode launches on every map and disposes back to the lobby without leaking the scene into the menu.
- Results & progression: XP/credits rewards, level-up unlocks, profile and settings survival across a full page reload.
- Pause/settings: pause freezes simulation, LOW preset applies (shadows/bloom/resolution), FOV slider, key rebinding and reset, colorblind toggle, settings persist.
- Touch: mobile viewport smoke with on-screen controls, joystick/button interaction and screenshots.
- First person: `V` toggles view; the local avatar's root is hidden while in (or blending into) first person, the camera sits at eye height, and the avatar is visible again in third person.
- Action hops: sprint → slide → slide hop (higher jump + slide momentum kept), Repulse Jump in air (12 energy, one per airtime), third press ignored, landing resets, low-energy Air Hop (free, 7.6 m/s upward).
- Mobile mode (`TOUCH CONTROLS · MOBILE MODE = ON`) forced on a desktop page: `is-mobile` + `touch-mode` body classes, touch HUD visible, compact HUD layout, pointer lock released without pausing, every touch button hit-testable at its centre, stick on top of the look layer, stick base clear of the action cluster, all buttons inside the viewport; pointer-event stick (fixed base, knob follows, zeroes on release), FIRE (fires + releases), JUMP, look drag (yaw + pitch, two drags) and hidden body in first person; switching back to AUTO removes everything.
- Phone viewport (auto touch): mobile detected, training launched, first-person hidden body, then **real CDP touch events** — right-side drag turns the camera without firing, thumb on the fixed stick moves the player and lifting stops it, FIRE fires and releasing stops, JUMP lifts, MAG holds/releases, MODE cycles polarity, pause/resume keeps touch controls active.

Screenshots and logs land in `test-output/` (`01..16*.png` desktop, `m01..m09*.png` mobile smoke, `f01..f07*.png` feature suite — `f01` first-person, `f03` mobile mode on desktop, `f04..f06` phone first-person / firing / magnet, `g01..g09*.png` gameplay, `gameplay-log.txt`, `gameplay2-log.txt`).

Headless runs use SwiftShader (software GL), so real-time frame rate in CI is not representative; gameplay tests therefore advance the simulation deterministically with fixed 1/60 steps. On real hardware the quality presets and resolution scaling keep frame time low; devices with low memory are auto-detected as LOW.

### Debug / test hooks

For automated testing, `window.__magnetBreak` exposes the `Game` instance (`mode`, `match`, `input`, `ui`, `settings`, `profile`, `toTitle()`, `pause()`, ...), and `InputManager.virtual` lets scripts inject actions/movement without real devices. These hooks are inert during normal play.

---

## Online Multiplayer

MAGNET BREAK now ships a real **host-authoritative online multiplayer** stack:

1. **Build the client:** `npm run build`
2. **Start the room server (serves `dist/` + WebSocket `/ws`):**
   ```bash
   npm run online          # http://localhost:8787  (custom port: PORT=9000 npm run online)
   ```
   The server prints your LAN URLs on startup so friends on the same Wi-Fi (or behind a tunnel such as Cloudflare Tunnel / ngrok) can open the exact same URL and play immediately.
3. **Host a match:** open **ONLINE → CREATE ROOM**, pick mode (`FLUX RELAY`, `DUAL BREAK`, `CIRCUIT CONTROL`, `MEGA OVERLOAD`, `FREE MAGNET`), map, bot difficulty, **Public / Private**, and **Bot Fill ON / Humans Only (1v1 OK)**. Share the 4-letter room code or click **COPY INVITE LINK** (`?room=XXXX`).
4. **Join a match:** enter the 4-letter code, click a room in **PUBLIC ROOMS**, use **QUICK JOIN**, or open the invite URL directly. Players can pick teams (`AUTO` / `CYAN` / `AMBER`), toggle `READY`, and chat in the lobby or send quick tactical callouts (`T`) during matches.

### Public internet play — Cloudflare Tunnel (fixed URL, recommended)

The room server speaks plain HTTP+WebSocket on `:8787`, so any HTTPS tunnel that forwards to `localhost:8787` makes the game playable from anywhere. A **named Cloudflare Tunnel** gives you a permanent URL like `https://play.yourdomain.com` — no port forwarding, no dynamic DNS.

**One-time setup** (needs a free Cloudflare account and a domain whose DNS is managed by Cloudflare — add the site at dash.cloudflare.com and switch the nameservers at your registrar first):

```powershell
winget install cloudflare.cloudflared    # if not installed
powershell -ExecutionPolicy Bypass -File scripts/setup-cloudflare-tunnel.ps1 -Hostname play.example.com
```

The script logs you in via the browser, creates the `magnet-break` tunnel, writes `~/.cloudflared/config.yml`, and routes the DNS record.

**Every session** — two terminals:

```bash
npm run online      # terminal 1: game + room server on :8787 (you play at http://localhost:8787)
npm run tunnel:cf   # terminal 2: cloudflared tunnel run magnet-break
```

Share `https://play.example.com` (or the room invite link) with friends — they open it, the client auto-connects to the same-origin `/ws`, and the host creates a room as usual.

Temporary alternatives (random URL each run): `npm run tunnel` (Cloudflare quick tunnel — trycloudflare.com, no account needed) or `npm run tunnel:pinggy` (Pinggy via SSH — use the `*.free.pinggy.net` URL it prints).

### Always-on hosting — Render (no PC required)

The repo includes `render.yaml`, so deploying is a one-click Blueprint:

1. Push this repo to GitHub.
2. In the [Render dashboard](https://dashboard.render.com) choose **New → Blueprint** and connect the repo.
3. Render runs `npm ci && npm run build` then `node server/online-server.mjs` (it injects `PORT` automatically). You get a permanent `https://<service>.onrender.com` URL that serves the game **and** the `/ws` room server — share it like any tunnel URL.

Note: the free plan sleeps after ~15 min idle, so the first visit after idle takes ~30–60 s to wake. For always-on, pick a paid instance or keep the PC+tunnel setup above.

### How it works

- `server/online-server.mjs`: Node + `ws` room server handling room codes, public room browser, quick join, team assignment, ready state, ping display, chat, rematch flow, and message relay.
- `src/client/net/NetClient.ts`: typed WebSocket client with RTT ping measurement and same-origin `/ws` auto-detection.
- `src/client/match/Match.ts` (host): runs the real Rapier simulation, broadcasts `NetSnapshot` (~20 Hz), applies guest `NetInputMsg` frames, and seamlessly converts disconnected guests into AI bots.
- `src/client/match/RemoteMatch.ts` (guest): lightweight viewer (no double physics simulation) that interpolates host snapshots, drives instant local camera control, plays shot/hit/explosion FX & audio, renders the tactical radar, nametags, ability fields, kill feed and scoreboard, and sends local inputs (~30 Hz).
- **Lobby practice range (Splatoon-style test firing):** while waiting in a room, the host presses **START PRACTICE RANGE** in the lobby. The host's game starts a local sandbox match with a fan of **destructible practice targets** (8 breakable panels that restore after a while) while still connected to the room. Guests automatically follow the host into their own local practice range (`NetPracticeMsg`, host-controlled). Every participating player's pose is relayed at ~12 Hz and shown to the others as **glowing holograms** (alive/firing/weapon pose) — it is an honest local sandbox, not host-simulated combat. The host can exit via `EXIT PRACTICE` / pause; guests are returned to the lobby automatically, and late joiners receive the current practice state.
- **New online modes:** ORB CHASE is selectable in the online room config (mode order includes `chase`), with the golden orb position/velocity replicated in snapshots (`orb`) and the arena morph rebuilt on guests.

### Also added in this evolution

- **Unified shop/lobby-ready UI language (item 21):** one shared token set (`--navy-*`, `--gunmetal-*`, `--cyan`, `--amber`, `--ink`, radius/shadow/motion tokens) now drives every screen — title, deploy/mode select, arsenal, settings, help, collection, online lobby, pause, dialogs and results. Rounded navy/gunmetal panels with cyan/amber accents replace the old mixed neon outlines, buttons/chips/tabs/pills/toggles/inputs share consistent states and focus rings, and transitions stay crisp. Phone widths (≤640px) and short landscape viewports get larger tap targets, wrapped panel headers and single-column lobby cards. The online lobby renders incrementally: room/chat/team updates patch existing DOM in place, keeping your chat draft, focus and scroll position; a “新着メッセージ” badge jumps to the newest message.
- **Data persistence & integrity (item 22 foundation):** all player data now runs through `core/SaveSystem.ts` — versioned slices with migration chain, sanitising, verified writes, one-version backups, corrupt-data quarantine/recovery, atomic idempotent `commit()` transactions and interrupted-transaction recovery at boot, ready for future forge/shop/inventory slices.
- **Tactical Radar (HUD):** rotating minimap showing allies, nearby/firing enemies, and the Flux Core.
- **World Nametags & Core Marker:** lightweight projected ally/enemy tags with HP bars and a live `◆ CORE` marker.
- **Kill Streaks & Multi-Kills:** `DOUBLE BREAK!`, `TRIPLE BREAK!`, `MAGNET RAMPAGE!`, `UNSTOPPABLE!`, and a live streak badge.
- **Fixes:** fixed team-mode win detection for AMBER hosts, fixed `convertRemoteToBot` bot flag, enforced clear team colors in team modes, added `npm run online` script, and fixed same-origin WebSocket URL detection on custom ports / cloud deploys.

### Other limitations

- Because the match is host-authoritative, the host's browser runs the physics and must remain open during a match (if the host leaves, the match ends cleanly and notifies guests). Dedicated server physics / rollback netcode / persistent accounts are not included.

- Audio uses synthesized WebAudio; there are no voice lines or licensed music.
- Google Fonts are requested in `index.html` with a system-font fallback, so the game still renders correctly offline.
- Tested on Chromium-based browsers (Edge/Chrome) and mobile Chromium emulation; Safari/Firefox should work (standard WebGL2 + WebAudio) but were not part of automated runs.
- Gyroscope aiming depends on device sensor permissions and is opt-in.

---

## Credits & license

Design, code, procedural models, synthesized audio and UI are original and were authored for this project. Built with [Three.js](https://threejs.org/), [Rapier](https://rapier.rs/) (`@dimforge/rapier3d-compat`), [Vite](https://vite.dev/) and TypeScript. No third-party game assets are included.
