# Changelog

All notable changes to the **FUHGAWZ Global Menu** GNOME Shell extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Added

- **Media Chip Appearance Presets (`prefs.js`, `schemas/`)**:
  - Added `tonal` (16% theme accent surface) and `outline` (1px accent-mix border) style presets to GSettings and Libadwaita ComboRow preferences.
  - Shell theme-derived styling using `-st-accent-color` and `-st-accent-fg-color` without hardcoded color palettes.
- **Outside-Click Dismissal Layer (`src/mediaFloatingCard.js`)**:
  - Added a temporary `global.stage` captured-event listener and transparent dismissal layer below the panel indicator to dismiss unpinned cards on outside clicks.
- **Screencast Regression Test Suite (`tests/test_screencast_regression.js`)**:
  - Added deep lifecycle test coverage for rapid hover transitions, anchor hit-testing, and menu-zone presentation consistency.

---

### Changed

- **GNOME Shell 51 Layout Orientation Migration (`src/mediaFloatingCard.js`, `src/userSwitcher.js`)**:
  - Migrated `St.BoxLayout` actors from the removed `vertical` boolean property to explicit `orientation: Clutter.Orientation.VERTICAL` and `orientation: Clutter.Orientation.HORIZONTAL` as required by GNOME Shell 51 ([GNOME Shell 51 migration guide](https://gjs.guide/extensions/upgrading/gnome-shell-51.html)).
- **Keyboard Shortcut Deconfliction (`src/taskIndicatorButton.js`, `README.md`)**:
  - Removed `Alt+F` global panel shortcut grab to allow application menu access keys to pass through to active windows; `F10` and `Escape` remain dedicated card pinning/dismissal shortcuts.
- **Independent Panel Modes**:
  - Kept the focused app icon and name separate from the selected view, so they aren’t merged into the global-menu, MPRIS, or system-metrics mode.
- **Logo-independent Scrolling**:
  - Enabled mouse-wheel mode switching from the panel area without requiring the System Menu logo, an open app menu, or an active window.



---

### Fixed

- **Direct Media Chip Hover Reliability (`src/taskIndicatorButton.js`)**:
  - Direct chip pointer enter events now take immediate precedence, preventing missed hovers before geometry settles.
- **Menu-Zone Sibling Arbitration (`src/taskIndicatorButton.js`, `extension.js`)**:
  - Harmonized `onMenuZoneEnter` and `onAppMenuEnter` transitions between AppMenuButton and global menus to prevent presentation oscillation.
- **Installer Session Reload Guidance (`install.sh`)**:
  - Added session reload instructions explaining Wayland logout vs. X11 restart requirements.
- **Blank Panel Entries**:
  - Hide whitespace-only menu labels so they don’t leave unlabeled buttons or empty slots in the panel.
- **Indicator Mode Visibility**:
  - Show the live activity indicator only when its mode is selected, preventing it from appearing alongside another panel mode.

  

---

## [1.1.1] - 2026-09-28

### Major Architectural Highlights

- **Idle Global Menu Collapse & Live Indicator Reveal (`src/taskIndicatorButton.js`, `extension.js`)**:
  - Implemented an intelligent state model where global menu buttons gracefully collapse when idle while a live indicator is active, freeing top panel space for media playback and task status.
  - Moving the pointer into the top-left menu zone smoothly expands the global menu buttons with configurable 180ms ease-out animations.
  - Slot reservation architecture preserves layout geometry so the top panel does not jump or shift when menu items reveal or collapse.
  - Controlled via new GSettings key `menu-hide-when-idle` (default: enabled).
- **Media Card & Submenu Pinning Architecture**:
  - Added keyboard shortcuts (`F10`, `Alt+F`, `Escape`) and click-to-pin support for the floating media card.
  - Suppresses automatic pointer leave-grace dismissal while pinned, allowing users to comfortably adjust playback, scrub waveforms, and review track history.

---

### Added

- **Live Indicator Reveal & Hide Motion Preferences (`prefs.js`)**:
  - Added Libadwaita preferences switches:
    - "Hide the Global Menu When Idle": Automatically collapse menu buttons when live media or tasks are active.
    - "Hide the Indicator When the Menu Appears": Option to share or yield the panel slot when the pointer hovers over the global menu.
  - Added configuration options for reveal animation styles (`slide-fade`, `fade`, `none`) and transition duration (0–400ms).
- **GSettings Schema Additions (`schemas/org.gnome.shell.extensions.fuhgawzglbmenu.gschema.xml`)**:
  - Added `menu-hide-when-idle`, `task-indicator-reveal`, `task-indicator-reveal-ms`, `task-indicator-reduced-motion`, `indicator-hide-on-hover`, and `indicator-hide-return`.
  - Fully respects system-wide animation settings (`org.gnome.desktop.interface.enable-animations`).

---

### Fixed

- **Waveform Equalizer & Seek Scrubbing (`src/mediaFloatingCard.js`)**:
  - Fixed issue where clicking on an unallocated waveform area caused playback to reset to `0:00`.
  - Added throttle (120ms) for drag-scrubbing with explicit press and release commitments, preventing seek flooding over D-Bus.
- **Media Player Identity Normalization (`src/mediaManager.js`)**:
  - Normalized MPRIS player titles by prioritizing the D-Bus `Identity` property over process instance numbers, properly displaying application names like "Firefox" instead of "instance4321".
- **Marquee Title Stability & Bar Wobble**:
  - Fixed panel width jitter during track title scrolling by pinning the title label width (`MEDIA_LABEL_MAX_WIDTH`) during marquee animations.
- **Hover Disappearance & Contention Guards**:
  - Prevented indicator hover dropouts when interacting with playback controls, volume sliders, or multi-level submenus.
  - Unified leave-grace timer so popovers and menu zones collapse synchronously without race conditions.

---

### Packaging, CI & Compatibility

- **Version Bump**:
  - Bumped extension version to 3 (1.1.1) supporting GNOME Shell 45, 46, 47, 48, 49, 50, and 51.

---

## [1.1.0] - 2026-09-25

### Major Architectural Highlights

- **Dynamic Live Media Ingestion & MPRIS Engine (`src/mediaManager.js`)**:
  - Headless D-Bus session listener monitoring `org.mpris.MediaPlayer2.*` endpoints.
  - Multi-player priority arbitration preferring Spotify (`org.mpris.MediaPlayer2.spotify`) when active.
  - Startup player discovery via `Properties.GetAll` and dynamic `PropertiesChanged` signal subscription for track metadata, position, and playback state.
  - Persistent FIFO playback history caching the last 10 tracks to `~/.cache/fuhgawz-global-menu/recent-tracks.json`.
  - Asynchronous remote album artwork downloader caching in `~/.cache/fuhgawz-global-menu/media-art/`.
- **Interactive Libadwaita Floating Media Popover (`src/mediaFloatingCard.js`)**:
  - Elevated popup card anchored to the top panel indicator on `Main.layoutManager.uiGroup`, clamped within screen bounds with 12px margin.
  - 80×80px rounded album art container with symbolic fallback (`audio-x-generic-symbolic`).
  - Real-time Cairo wave equalizer and progress visualizer with interactive seek scrubbing.
  - Full ATK accessibility integration with `Atk.Role.SLIDER` and dynamic value reporting.
  - Comprehensive keyboard navigation (Tab focus navigation, Left/Right arrow keys for ±5s seek, Home/End, Enter/Space, and Escape dismissal returning focus to the panel indicator).
  - Integrated collapsible drawer displaying recently played tracks.
- **Unified Dynamic Task & Media Arbitration (`src/taskIndicatorButton.js`)**:
  - Real-time panel display arbitration: prioritizes active background operations (such as Nautilus file transfers, downloads, and package installs) and transitions to live media playback (`[ 🎵 Spotify • ▶ Song - Artist ]`) when tasks are idle.
  - Configurable persistent idle pill keeping paused media visible with dimmed styling.
  - Direct panel pill interaction: Left-click raises the active player window; middle-click toggles Play/Pause.
  - 250ms hover grace period for smooth pointer transition into the popover.

---

### Preferences & GSettings Schema

- **"Media & Dynamic Indicators" Configuration Group (`prefs.js`)**:
  - Added Libadwaita controls for live indicator toggling, Spotify priority, visualizer style selection (`wave` / `bar`), persistent idle, and hover popover.
  - Added 5 GSettings schema keys in `schemas/org.gnome.shell.extensions.fuhgawzglbmenu.gschema.xml`.

---

### Packaging, CI & Compatibility

- **GNOME Shell Version Compatibility**:
  - Expanded official support for **GNOME Shell 45, 46, 47, 48, 49, 50, and 51**.

---

## [1.0.0] - 2026-09-09

### Major Architectural Highlights

- **Universal 6-Tier Fallback Architecture**:
Provides a robust, unified global menu across Wayland and XWayland desktops without compromising performance:
  1. *Tier 1 (Native GTK4 / GIO Actions)*: Direct D-Bus menu extraction via `org.gtk.Actions` and `Gio.DBusMenuModel`.
  2. *Tier 2 (Canonical DBusMenu)*: Standard `com.canonical.dbusmenu` protocol support for traditional desktop applications.
  3. *Tier 3 (Declarative Profiles)*: Zero-overhead JSON profiles providing instant menubars with `{{appName}}` dynamic templating.
  4. *Tier 4 (Compositor Virtual Keyboard)*: Mutter synthetic key injection via `Clutter.VirtualInputDevice` for instant shortcut dispatch.
  5. *Tier 5 (Restricted AT-SPI Scanner)*: Accessibility tree probing with strict 50ms timeouts and domain blacklisting.
  6. *Tier 6 (XWayland Hybrid Mode)*: Dynamic menubar integration for Electron and Chromium apps via `./patch-launcher.sh`.
- **Redesigned 3-Page Libadwaita Preferences (`prefs.js`)**:
A complete overhaul of the extension configuration window built with modern Libadwaita components:
  - **About Page**: Centered branding header with SVG logo (`src/fuhgawz-logo.svg`), version badge, project links, and an integrated support/donation card with high-res QR code (`src/qr-code-fuhg.svg`).
  - **Global Menu Page**: Behavioral switches, Wayland fallback toggles, hover delay adjustments, and button horizontal padding spin-row.
  - **System Menu Page**: System branding menu toggles, custom desktop icon selector (Fedora, Arch, Debian, Ubuntu, macOS, etc.), and submenu toggles.
  - **Custom Styling (`prefs.css`)**: Dynamic CSS provider injection for polished typography, badges, and card spacing.
- **macOS-Style Hover Flyout Submenus (`src/hoverSubMenu.js`)**:
Replaces standard GNOME Shell vertical accordion submenus with true horizontal flyout menus:
  - Built with triangular cursor velocity tracking (`PointerState.BRIDGE`) to prevent accidental submenu dismissal during diagonal mouse movement.
  - Supports recursive multi-level nesting (Level 1 to Level 2 to Level 3).
  - Dynamic screen-edge detection automatically flips menus to the left when near display boundaries.

---

### Added

- **Declarative App Profiles (`profiles/*.json`)**:
  - **Browsers**: Google Chrome and Brave Browser with dynamic bookmarks bar integration.
  - **Development**: Visual Studio Code, Google Antigravity, and Zed Editor.
  - **Productivity & Office**: LibreOffice Suite (Writer, Calc, Impress) and ONLYOFFICE Desktop Editors.
  - **System & Utilities**: GNOME Calculator, GNOME Text Editor, and Warp Terminal.
- **Dynamic Bookmarks Bar Expansion**:
  - Asynchronous background parsing of browser bookmarks (`loadBrowserBookmarksAsync`).
  - In-memory cache with filesystem `mtime` invalidation to prevent disk I/O on menu open.
  - 50-item safety cap per folder with automatic "Open Bookmarks Manager" fallback item.
- **Integrated System Logo Menu**:
  - Top-left branding menu inspired by classic macOS system menus.
  - Distro-specific symbolic icons (Fedora, Arch, Debian, Ubuntu, openSUSE, Bazzite, Nobara, Windows, macOS).
  - Recent Items submenu with direct document launch.
  - Native Force Quit process selector and User Switcher service.
- **Comprehensive Automated Test Suite (`tests/`)**:
  - Validates 309+ keyboard shortcuts and JSON schemas across all app profiles.
  - Unit tests for hover submenu lifecycles, modal grab order, and click routing.
  - Unit tests for panel button recycling pool and safe DING filtering.
  - Native GJS test runner executable via `gjs -m tests/...`.

---

### Performance & Reliability

- **True Lazy Dropdown Population**:
  - Overrode GNOME Shell's `isEmpty()` check on menu buttons so buttons instantiate empty with zero actor overhead.
  - Dropdown and submenu actors are constructed on-demand only when first opened by user click or keyboard navigation.
  - Completely eliminates window focus freezes and dropped frames during rapid window switching.
- **Panel Button Recycling Pool**:
  - Introduced reusable panel slot IDs (`fuhgawz-menu-slot-N`) and pooled button allocation.
  - Avoids continuous destroying and re-instantiating of Clutter actors on each window change, drastically reducing garbage collection overhead.
- **Window Focus Race Guards**:
  - Added monotonic `updateCycleId` and active window verification before committing top-bar UI updates.
  - Prevents ghost buttons and race conditions when rapidly Alt-Tabbing across applications.
- **Decoupled Window Tracking**:
  - Decoupled profile discovery from window map/unmap signals to eliminate 200–500ms main loop blocking.
- **Safe Desktop Icons NG (DING) Filtering**:
  - Safely identifies and ignores DING desktop worker windows to prevent registering ghost application menus.

---

### Fixed

- **Firefox Wayland Menubar**:
  - Fixed an early unconditioned `return` in `_probeMenubarPath` that prevented Firefox from falling through to the declarative menubar profile.
- **Unclickable Flyout Submenus**:
  - Resolved event interception issues by enforcing strict LIFO modal grab dismissals and routing background clicks through `topMenu.actor.contains` delegation.
- **Startup Ghost Popups**:
  - Fixed bug where secondary popup actors rendered at `(0, 0)` on startup by enforcing explicit hiding on instantiation and attaching to `Main.layoutManager.addTopChrome()` on `open()`.
- **Non-GTK About Dialog**:
  - Replaced deprecated GNOME Shell `Main.notify` calls with a native `ModalDialog.ModalDialog` displaying app icon, version, and desktop info.
- **Wayland Sandboxed App ID Matching**:
  - Added `WindowTracker` bidirectional fallback and support for bare app IDs (e.g. `dev.zed.Zed` without `.desktop` suffix) under Flatpak environments.

---

### Packaging, CI & Compatibility

- **Automated GitHub Release Workflow (`.github/workflows/release.yml`)**:
  - Compiles GSettings schemas and packages extension with `gnome-extensions pack`.
  - Verifies inclusion of all runtime directories (`src/`, `profiles/`, `icons/`, `sysmenu/`, `app/`, `prefs.css`, `stylesheet.css`, `schemas/`).
  - Generates SHA-256 checksums and publishes release assets on tag push.
- **GNOME Shell Version Compatibility**:
  - Officially validated for **GNOME Shell 45, 46, 47, 48, 49, and 50**.