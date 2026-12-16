/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 * prefs.js - Implements the preferences UI for FUHGAWZ Global Menu.
 * Modern Libadwaita 3-page preferences: About, Global Menu, and System Menu.
 */

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {
    MAX_CONFIGURABLE_SENSORS,
    MAX_SELECTED_SENSORS,
    SYSTEM_MONITOR_FALLBACK_ICONS,
    SYSTEM_MONITOR_ICON_NAME,
    SystemMetricsProvider,
    createSymbolicGIcon,
    normalizeSelectedSensorIds,
} from './src/systemMetricsProvider.js';

function loadIconsMetadata(sourcePath) {
    const textDecoder = new TextDecoder();
    const filePath = GLib.build_filenamev([
        sourcePath,
        'src',
        'menu-icons.json',
    ]);

    try {
        const file = Gio.File.new_for_path(filePath);
        const [, contents] = file.load_contents(null);
        const data = JSON.parse(textDecoder.decode(contents));
        return Array.isArray(data) ? data : [];
    } catch (error) {
        logError(error, `Failed to load icons metadata from ${filePath}`);
        return [];
    }
}

function launchUri(window, url) {
    try {
        Gtk.show_uri(window, url, Gdk.CURRENT_TIME);
    } catch (error) {
        logError(error, `Failed to open URI ${url}`);
    }
}

function createLinkRow(window, title, url) {
    const row = new Adw.ActionRow({
        title,
        activatable: true,
    });

    row.add_suffix(new Gtk.Image({ icon_name: 'external-link-symbolic' }));
    row.connect('activated', () => {
        launchUri(window, url);
    });

    return row;
}

function openLegalDialog(window, baseUrl, gettextFunc) {
    const dialog = new Adw.Dialog({
        content_width: 420,
        content_height: 560,
        presentation_mode: Adw.DialogPresentationMode.BOTTOM_SHEET,
    });

    const toolbarView = new Adw.ToolbarView();
    const headerBar = new Adw.HeaderBar({
        show_title: true,
        title_widget: new Adw.WindowTitle({ title: gettextFunc('Legal') }),
    });
    toolbarView.add_top_bar(headerBar);

    const legalPage = new Adw.PreferencesPage();

    const licenseGroup = new Adw.PreferencesGroup({
        title: gettextFunc('License'),
        description: gettextFunc('FUHGAWZ Global Menu is free and open source software.'),
    });
    licenseGroup.add(
        createLinkRow(
            window,
            gettextFunc('GNU General Public License v3.0'),
            `${baseUrl}/blob/main/LICENSE`
        )
    );
    legalPage.add(licenseGroup);

    const copyrightGroup = new Adw.PreferencesGroup({
        title: gettextFunc('Copyright'),
        description: gettextFunc('Copyright © 2026 katon26. Licensed under the terms of the GNU General Public License version 3 or later.'),
    });
    legalPage.add(copyrightGroup);

    const scroller = new Gtk.ScrolledWindow({ vexpand: true, hexpand: true });
    scroller.set_child(legalPage);
    toolbarView.set_content(scroller);
    dialog.set_child(toolbarView);

    dialog.present(window);
}

function createLegalRow(window, baseUrl, gettextFunc) {
    const row = new Adw.ActionRow({
        title: gettextFunc('Legal'),
        activatable: true,
    });
    row.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic' }));
    row.connect('activated', () => {
        openLegalDialog(window, baseUrl, gettextFunc);
    });
    return row;
}

// ── Page 1: About ─────────────────────────────────────────────────────────────
function createAboutPage(window, extensionPath, metadata, gettextFunc) {
    const aboutPage = new Adw.PreferencesPage({
        title: gettextFunc('About'),
        icon_name: 'help-about-symbolic',
        name: 'AboutPage',
    });

    const headerGroup = new Adw.PreferencesGroup();
    const headerBox = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_top: 16,
        margin_bottom: 8,
        margin_start: 16,
        margin_end: 16,
        halign: Gtk.Align.CENTER,
    });

    // App Logo
    const logoCandidates = [
        GLib.build_filenamev([extensionPath ?? '.', 'src', 'fuhgawz-logo.svg']),
        GLib.build_filenamev([extensionPath ?? '.', 'icons', 'gnome-icon-symbolic.svg']),
    ];
    for (const candPath of logoCandidates) {
        const candFile = Gio.File.new_for_path(candPath);
        if (candFile.query_exists(null)) {
            const logoImage = new Gtk.Picture({
                file: candFile,
                width_request: 128,
                height_request: 128,
                content_fit: Gtk.ContentFit.CONTAIN,
                halign: Gtk.Align.CENTER,
            });
            headerBox.append(logoImage);
            break;
        }
    }

    const extensionName = metadata.name ?? 'FUHGAWZ Global Menu';
    headerBox.append(
        new Gtk.Label({
            label: `<span size="xx-large" weight="bold">${GLib.markup_escape_text(extensionName, -1)}</span>`,
            use_markup: true,
            halign: Gtk.Align.CENTER,
        })
    );

    headerBox.append(
        new Gtk.Label({
            label: '<a href="https://katon26.github.io">Katon (katon26)</a>',
            use_markup: true,
            halign: Gtk.Align.CENTER,
        })
    );

    const rawVersionName = metadata['version-name'] ?? null;
    const versionNumber =
        metadata.version !== undefined && metadata.version !== null
            ? `${metadata.version}`
            : null;
    const versionLabel =
        rawVersionName && versionNumber
            ? `${rawVersionName} (${versionNumber})`
            : rawVersionName ?? versionNumber ?? '1.0.0';
    const releaseVersion = rawVersionName ?? versionNumber ?? '1.0.0';

    const versionButton = new Gtk.Button({
        label: versionLabel,
        halign: Gtk.Align.CENTER,
        margin_top: 4,
        tooltip_text: gettextFunc('Changelog & Releases'),
    });
    versionButton.add_css_class('pill');
    versionButton.add_css_class('fuhgawz-version-pill');

    const baseUrl = metadata.url ?? 'https://github.com/katon26/fuhgawz-global-menu';
    const normalizedBaseUrl = baseUrl.replace(/\/$/, '');
    const releasesBaseUrl = normalizedBaseUrl.endsWith('/releases')
        ? normalizedBaseUrl
        : `${normalizedBaseUrl}/releases`;

    versionButton.connect('clicked', () => {
        let targetUrl = releasesBaseUrl;
        if (releaseVersion && releaseVersion !== 'Unknown') {
            const safeVersion = encodeURIComponent(releaseVersion.replace(/^v/, ''));
            targetUrl = `${releasesBaseUrl}/tag/v${safeVersion}`;
        }
        launchUri(window, targetUrl);
    });

    headerBox.append(versionButton);
    headerGroup.add(headerBox);
    aboutPage.add(headerGroup);

    // Two-column Content Box: Links (Left) and QR + Sponsor (Right)
    const contentGroup = new Adw.PreferencesGroup();
    const contentBox = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 24,
        margin_top: 8,
        margin_bottom: 16,
        margin_start: 16,
        margin_end: 16,
        hexpand: true,
        homogeneous: true,
    });

    const leftColumn = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        hexpand: true,
        halign: Gtk.Align.FILL,
    });

    const websiteCard = new Adw.PreferencesGroup();
    websiteCard.add(createLinkRow(window, gettextFunc('Website'), normalizedBaseUrl));
    leftColumn.append(websiteCard);

    const issueCard = new Adw.PreferencesGroup();
    issueCard.add(createLinkRow(window, gettextFunc('Report an Issue'), `${normalizedBaseUrl}/issues`));
    leftColumn.append(issueCard);

    const infoGroup = new Adw.PreferencesGroup();
    infoGroup.add(createLinkRow(window, gettextFunc('Credits'), `${normalizedBaseUrl}/graphs/contributors`));
    infoGroup.add(createLegalRow(window, normalizedBaseUrl, gettextFunc));
    leftColumn.append(infoGroup);

    contentBox.append(leftColumn);

    const rightColumn = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        halign: Gtk.Align.FILL,
        valign: Gtk.Align.START,
        margin_top: 35,
        hexpand: true,
    });

    // QR Code Button
    const qrButton = new Gtk.Button({
        halign: Gtk.Align.CENTER,
        tooltip_text: gettextFunc('Buy Me a Coffee'),
    });
    qrButton.add_css_class('flat');
    const qrFile = Gio.File.new_for_path(`${extensionPath}/src/qr-code-fuhg.svg`);
    const qrImage = new Gtk.Image({
        gicon: new Gio.FileIcon({ file: qrFile }),
        pixel_size: 128,
    });
    qrButton.set_child(qrImage);
    qrButton.connect('clicked', () => {
        launchUri(window, 'https://buymeacoffee.com/fuhg');
    });
    const qrBox = new Gtk.Box({
        halign: Gtk.Align.CENTER,
        valign: Gtk.Align.CENTER,
        margin_bottom: 12,
    });
    qrBox.append(qrButton);
    rightColumn.append(qrBox);

    // Sponsor Button
    const sponsorButton = new Gtk.Button({
        halign: Gtk.Align.CENTER,
        tooltip_text: gettextFunc('Become a sponsor on GitHub'),
    });
    sponsorButton.add_css_class('pill');
    sponsorButton.add_css_class('fuhgawz-coffee-button');

    const sponsorContent = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 8,
    });
    sponsorContent.append(new Gtk.Image({
        gicon: new Gio.FileIcon({ file: Gio.File.new_for_path(`${extensionPath}/src/github-symbolic.svg`) }),
    }));
    sponsorContent.append(new Gtk.Label({
        label: gettextFunc('Sponsor Me ♡'),
    }));
    sponsorButton.set_child(sponsorContent);
    sponsorButton.connect('clicked', () => {
        launchUri(window, 'https://github.com/sponsors/katon26');
    });
    rightColumn.append(sponsorButton);

    contentBox.append(rightColumn);
    contentGroup.add(contentBox);
    aboutPage.add(contentGroup);

    // Responsive breakpoint: stack columns vertically on narrow window widths
    const aboutBreakpoint = new Adw.Breakpoint({
        condition: Adw.BreakpointCondition.parse('max-width: 500sp'),
    });
    aboutBreakpoint.add_setter(contentBox, 'orientation', Gtk.Orientation.VERTICAL);
    aboutBreakpoint.add_setter(contentBox, 'homogeneous', false);
    aboutBreakpoint.add_setter(rightColumn, 'margin-top', 0);
    window.add_breakpoint(aboutBreakpoint);

    return aboutPage;
}

function formatMetricSensorSubtitle(sensor, duplicateLabels, gettextFunc) {
    const categoryNames = {
        processor: gettextFunc('Processor'),
        memory: gettextFunc('Memory'),
        system: gettextFunc('System'),
        network: gettextFunc('Network'),
        storage: gettextFunc('Storage'),
        gpu: gettextFunc('GPU'),
        battery: gettextFunc('Battery'),
        temperature: gettextFunc('Temperature'),
        fan: gettextFunc('Fan Speed'),
        voltage: gettextFunc('Voltage'),
    };
    const parts = [categoryNames[sensor.category] || gettextFunc('Sensor')];
    if (sensor.unit)
        parts.push(sensor.unit);
    if (duplicateLabels.has(sensor.label) && sensor.id)
        parts.push(sensor.id);
    return parts.join(' · ');
}

// ── Page 2: Global Menu ───────────────────────────────────────────────────────
function createGlobalMenuPage(settings, gettextFunc, window = null) {
    const page = new Adw.PreferencesPage({
        title: gettextFunc('Global Menu'),
        icon_name: 'preferences-system-symbolic',
        name: 'GlobalMenuPage',
    });

    // Group 1: Behavior & Fallbacks
    const generalGroup = new Adw.PreferencesGroup({
        title: gettextFunc('Behavior &amp; Fallbacks'),
        description: gettextFunc('Configure global application menu detection and Wayland fallbacks.'),
    });
    page.add(generalGroup);

    // Wayland Fallback Menus Switch
    const profilesRow = new Adw.SwitchRow({
        title: gettextFunc('Enable Wayland Fallback Menus'),
        subtitle: gettextFunc('Provide top-bar menus for apps like Brave, Firefox, Zed, and Antigravity.'),
    });
    settings.bind(
        'enable-declarative-profiles',
        profilesRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    generalGroup.add(profilesRow);

    // Hover Flyout Submenus Switch
    const hoverSubmenusRow = new Adw.SwitchRow({
        title: gettextFunc('Enable Hover Flyout Submenus'),
        subtitle: gettextFunc('Display nested submenus as macOS-style horizontal flyouts.'),
    });
    settings.bind(
        'enable-hover-submenus',
        hoverSubmenusRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    generalGroup.add(hoverSubmenusRow);

    const panelScrollRow = new Adw.SwitchRow({
        title: gettextFunc('Scroll to Switch Panel Views'),
        subtitle: gettextFunc('Use the mouse wheel on the left side of the top panel to switch views, even when no app or system logo menu is open.'),
    });
    settings.bind(
        'enable-panel-scroll',
        panelScrollRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    generalGroup.add(panelScrollRow);

    // GTK 4 Actions Probe Switch
    const actionsRow = new Adw.SwitchRow({
        title: gettextFunc('Enable GTK 4 Actions Probe'),
        subtitle: gettextFunc('Enumerate org.gtk.Actions for modern Libadwaita applications.'),
    });
    settings.bind(
        'enable-gtk-actions',
        actionsRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    generalGroup.add(actionsRow);

    // Debug Logging Switch
    const debugRow = new Adw.SwitchRow({
        title: gettextFunc('Enable Debug Logging'),
        subtitle: gettextFunc('Print detailed troubleshooting logs to system journal (journalctl).'),
    });
    settings.bind(
        'debug-logging',
        debugRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    generalGroup.add(debugRow);

    // Group 2: Appearance
    const appearanceGroup = new Adw.PreferencesGroup({
        title: gettextFunc('Appearance'),
        description: gettextFunc('Customize panel menu item padding and styling.'),
    });
    page.add(appearanceGroup);

    const paddingRow = new Adw.SpinRow({
        title: gettextFunc('Button Horizontal Padding'),
        subtitle: gettextFunc('Left and right inner padding for top bar menu items in pixels.'),
        adjustment: new Gtk.Adjustment({
            lower: 2,
            upper: 24,
            step_increment: 2,
            page_increment: 4,
            value: settings.get_int('menu-padding'),
        }),
    });
    settings.bind(
        'menu-padding',
        paddingRow.adjustment,
        'value',
        Gio.SettingsBindFlags.DEFAULT
    );
    appearanceGroup.add(paddingRow);

    // Group 3: Live Dynamic Menus Info
    const compatGroup = new Adw.PreferencesGroup({
        title: gettextFunc('Live Dynamic Menus'),
        description: gettextFunc('Compatibility modes for native menubar export.'),
    });
    page.add(compatGroup);

    const xwaylandRow = new Adw.ActionRow({
        title: gettextFunc('Live Dynamic Menus (XWayland Mode)'),
        subtitle: gettextFunc('For native dynamic menus in Brave, Firefox, or VS Code, run ./patch-launcher.sh &lt;app&gt; or start the app in XWayland mode (GDK_BACKEND=x11).'),
    });
    compatGroup.add(xwaylandRow);

    // Group 4: Live Task Indicator
    const taskIndicatorGroup = new Adw.PreferencesGroup({
        title: gettextFunc('Live Task Indicator'),
        description: gettextFunc('Configure real-time desktop task progress and interaction mode.'),
    });
    page.add(taskIndicatorGroup);

    // Switch row for enable-task-indicator
    const taskIndicatorRow = new Adw.SwitchRow({
        title: gettextFunc('Enable Live Task Indicator'),
        subtitle: gettextFunc('Show real-time progress indicator for active desktop tasks inside the application header.'),
    });
    settings.bind(
        'enable-task-indicator',
        taskIndicatorRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    taskIndicatorGroup.add(taskIndicatorRow);

    // Combo row for panel-mode-behavior (Strict Isolation vs Hybrid Unified)
    const panelModeBehaviorList = new Gtk.StringList();
    panelModeBehaviorList.append(gettextFunc('Strict Isolation'));
    panelModeBehaviorList.append(gettextFunc('Hybrid Unified'));

    const panelModeBehaviors = ['strict', 'hybrid'];
    const readPanelModeBehavior = () => {
        try {
            const val = settings.get_string('panel-mode-behavior');
            return panelModeBehaviors.includes(val) ? val : 'strict';
        } catch (error) {
            return 'strict';
        }
    };
    const initialBehaviorIndex = Math.max(0, panelModeBehaviors.indexOf(readPanelModeBehavior()));

    const panelModeBehaviorRow = new Adw.ComboRow({
        title: gettextFunc('Panel Mode Behavior'),
        subtitle: gettextFunc('Strict Isolation keeps Global Menu separate from Media and Tasks; Hybrid Unified allows live indicators inside Global Menu mode while scrolled views stay standalone.'),
        model: panelModeBehaviorList,
        selected: initialBehaviorIndex,
    });
    panelModeBehaviorRow.connect('notify::selected', (widget) => {
        if (widget.selected < 0 || widget.selected >= panelModeBehaviors.length) {
            return;
        }
        const behavior = panelModeBehaviors[widget.selected];
        if (readPanelModeBehavior() !== behavior) {
            settings.set_string('panel-mode-behavior', behavior);
        }
    });
    const panelModeBehaviorSignalId = settings.connect('changed::panel-mode-behavior', () => {
        const behavior = readPanelModeBehavior();
        const idx = panelModeBehaviors.indexOf(behavior);
        if (idx !== -1 && panelModeBehaviorRow.selected !== idx) {
            panelModeBehaviorRow.selected = idx;
        }
    });
    panelModeBehaviorRow.connect('unrealize', () => {
        try { settings.disconnect(panelModeBehaviorSignalId); } catch (error) {}
    });
    taskIndicatorGroup.add(panelModeBehaviorRow);

    // Combo row for task-indicator-placement (active in Hybrid Unified mode)
    const placementList = new Gtk.StringList();
    placementList.append(gettextFunc('Unified Capsule (Inside AppMenu)'));
    placementList.append(gettextFunc('Dedicated Slot (Beside AppMenu)'));

    const indicatorPlacements = ['unified', 'standalone'];
    const currentPlacement = settings.get_string('task-indicator-placement');
    const initialPlacementIndex = Math.max(0, indicatorPlacements.indexOf(currentPlacement));

    const placementRow = new Adw.ComboRow({
        title: gettextFunc('Indicator Placement'),
        subtitle: gettextFunc('Used in Hybrid Unified mode to embed inside the App Menu or use a dedicated slot beside it.'),
        model: placementList,
        selected: initialPlacementIndex,
    });
    placementRow.sensitive = readPanelModeBehavior() === 'hybrid';
    placementRow.connect('notify::selected', (widget) => {
        if (widget.selected < 0 || widget.selected >= indicatorPlacements.length) {
            return;
        }
        const placement = indicatorPlacements[widget.selected];
        if (settings.get_string('task-indicator-placement') !== placement) {
            settings.set_string('task-indicator-placement', placement);
        }
    });
    const placementSettingsSignalId = settings.connect('changed::task-indicator-placement', () => {
        const placement = settings.get_string('task-indicator-placement');
        const idx = indicatorPlacements.indexOf(placement);
        if (idx !== -1 && placementRow.selected !== idx) {
            placementRow.selected = idx;
        }
    });
    const placementBehaviorSignalId = settings.connect('changed::panel-mode-behavior', () => {
        placementRow.sensitive = readPanelModeBehavior() === 'hybrid';
    });
    placementRow.connect('unrealize', () => {
        try { settings.disconnect(placementSettingsSignalId); } catch (error) {}
        try { settings.disconnect(placementBehaviorSignalId); } catch (error) {}
    });
    taskIndicatorGroup.add(placementRow);

    // Combo row for task-indicator-mode
    const modeList = new Gtk.StringList();
    modeList.append(gettextFunc('Compact (Default)'));
    modeList.append(gettextFunc('Hover Expand'));
    modeList.append(gettextFunc('Click Toggle (>>)'));

    const indicatorModes = ['compact', 'hover', 'slider'];
    const currentMode = settings.get_string('task-indicator-mode');
    const initialModeIndex = Math.max(0, indicatorModes.indexOf(currentMode));

    const modeRow = new Adw.ComboRow({
        title: gettextFunc('Indicator Mode'),
        subtitle: gettextFunc('Compact indicator, expand on mouse hover, or toggle with slider button.'),
        model: modeList,
        selected: initialModeIndex,
    });
    modeRow.connect('notify::selected', (widget) => {
        if (widget.selected < 0 || widget.selected >= indicatorModes.length) {
            return;
        }
        const mode = indicatorModes[widget.selected];
        if (settings.get_string('task-indicator-mode') !== mode) {
            settings.set_string('task-indicator-mode', mode);
        }
    });
    const modeSettingsSignalId = settings.connect('changed::task-indicator-mode', () => {
        const mode = settings.get_string('task-indicator-mode');
        const idx = indicatorModes.indexOf(mode);
        if (idx !== -1 && modeRow.selected !== idx) {
            modeRow.selected = idx;
        }
    });
    modeRow.connect('unrealize', () => {
        try { settings.disconnect(modeSettingsSignalId); } catch (error) {}
    });
    taskIndicatorGroup.add(modeRow);

    // Combo row for task-indicator-reveal
    const revealList = new Gtk.StringList();
    revealList.append(gettextFunc('Slide & Fade'));
    revealList.append(gettextFunc('Fade Only'));
    revealList.append(gettextFunc('None'));

    const revealStyles = ['slide-fade', 'fade', 'none'];
    const currentReveal = settings.get_string('task-indicator-reveal');
    const initialRevealIndex = Math.max(0, revealStyles.indexOf(currentReveal));

    const revealRow = new Adw.ComboRow({
        title: gettextFunc('Reveal Animation'),
        subtitle: gettextFunc('Style of entrance animation.'),
        model: revealList,
        selected: initialRevealIndex,
    });
    revealRow.connect('notify::selected', (widget) => {
        if (widget.selected < 0 || widget.selected >= revealStyles.length) {
            return;
        }
        const style = revealStyles[widget.selected];
        if (settings.get_string('task-indicator-reveal') !== style) {
            settings.set_string('task-indicator-reveal', style);
        }
    });
    const revealSettingsSignalId = settings.connect('changed::task-indicator-reveal', () => {
        const style = settings.get_string('task-indicator-reveal');
        const idx = revealStyles.indexOf(style);
        if (idx !== -1 && revealRow.selected !== idx) {
            revealRow.selected = idx;
        }
    });
    revealRow.connect('unrealize', () => {
        try { settings.disconnect(revealSettingsSignalId); } catch (error) {}
    });
    taskIndicatorGroup.add(revealRow);

    // Spin row for task-indicator-reveal-ms (0 to 400 ms, step 10)
    const revealDurationAdjustment = new Gtk.Adjustment({
        lower: 0,
        upper: 400,
        step_increment: 10,
        page_increment: 50,
        value: settings.get_int('task-indicator-reveal-ms'),
    });
    const durationRow = new Adw.SpinRow({
        title: gettextFunc('Reveal Duration (ms)'),
        subtitle: gettextFunc('Total duration for reveal ease.'),
        adjustment: revealDurationAdjustment,
    });
    settings.bind(
        'task-indicator-reveal-ms',
        revealDurationAdjustment,
        'value',
        Gio.SettingsBindFlags.DEFAULT
    );
    taskIndicatorGroup.add(durationRow);

    // Switch row for task-indicator-reduced-motion
    const reducedMotionRow = new Adw.SwitchRow({
        title: gettextFunc('Follow Reduced Motion'),
        subtitle: gettextFunc('Honor org.gnome.desktop.interface.enable-animations.'),
    });
    settings.bind(
        'task-indicator-reduced-motion',
        reducedMotionRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    taskIndicatorGroup.add(reducedMotionRow);

    // Switch row for task-indicator-details
    const detailsRow = new Adw.SwitchRow({
        title: gettextFunc('Show Transfer Details'),
        subtitle: gettextFunc('Show speed and remaining bytes in expanded chip.'),
    });
    settings.bind(
        'task-indicator-details',
        detailsRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    taskIndicatorGroup.add(detailsRow);

    // Spin row for task-auto-hide-seconds (1 to 10 seconds)
    const autoHideAdjustment = new Gtk.Adjustment({
        lower: 1,
        upper: 10,
        step_increment: 1,
        page_increment: 2,
        value: settings.get_int('task-auto-hide-seconds'),
    });
    const autoHideRow = new Adw.SpinRow({
        title: gettextFunc('Completion Auto-Hide Delay'),
        subtitle: gettextFunc('Seconds before auto-hiding the completed task badge (1 to 10 seconds).'),
        adjustment: autoHideAdjustment,
    });
    settings.bind(
        'task-auto-hide-seconds',
        autoHideAdjustment,
        'value',
        Gio.SettingsBindFlags.DEFAULT
    );
    taskIndicatorGroup.add(autoHideRow);

    // Switch row for task-sync-recent-items
    const syncRecentRow = new Adw.SwitchRow({
        title: gettextFunc('Sync Completed Tasks with Recent Items'),
        subtitle: gettextFunc('Automatically append completed operations to the Global Menu Recent Items submenu.'),
    });
    settings.bind(
        'task-sync-recent-items',
        syncRecentRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    taskIndicatorGroup.add(syncRecentRow);

    // Group 5: Media & Dynamic Indicators
    const mediaGroup = new Adw.PreferencesGroup({
        title: gettextFunc('Media & Dynamic Indicators'),
        description: gettextFunc('Show MPRIS playback in the top panel and configure its hover card.'),
    });
    page.add(mediaGroup);

    const mediaEnabledRow = new Adw.SwitchRow({
        title: gettextFunc('Enable Live Media Indicator'),
        subtitle: gettextFunc('Show the active player and track when no file task is running.'),
    });
    settings.bind('enable-media-indicator', mediaEnabledRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    mediaGroup.add(mediaEnabledRow);

    const spotifyPriorityRow = new Adw.SwitchRow({
        title: gettextFunc('Prefer Primary Music App'),
        subtitle: gettextFunc('Choose dedicated music players when playing alongside browser tabs.'),
    });
    settings.bind('media-spotify-priority', spotifyPriorityRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    mediaGroup.add(spotifyPriorityRow);

    const visualizerList = new Gtk.StringList();
    visualizerList.append(gettextFunc('Dynamic Wave Equalizer'));
    visualizerList.append(gettextFunc('Simple Progress Bar'));
    const visualizerStyles = ['wave', 'bar'];
    const visualizerRow = new Adw.ComboRow({
        title: gettextFunc('Progress Visualizer'),
        subtitle: gettextFunc('Choose how playback progress appears in the media card.'),
        model: visualizerList,
        selected: Math.max(0, visualizerStyles.indexOf(settings.get_string('media-visualizer-style'))),
    });
    visualizerRow.connect('notify::selected', widget => {
        const style = visualizerStyles[widget.selected];
        if (style && settings.get_string('media-visualizer-style') !== style)
            settings.set_string('media-visualizer-style', style);
    });
    const visualizerSettingsSignalId = settings.connect('changed::media-visualizer-style', () => {
        const index = visualizerStyles.indexOf(settings.get_string('media-visualizer-style'));
        if (index >= 0 && visualizerRow.selected !== index)
            visualizerRow.selected = index;
    });
    visualizerRow.connect('unrealize', () => {
        try { settings.disconnect(visualizerSettingsSignalId); } catch (error) {}
    });
    mediaGroup.add(visualizerRow);

    const chipAppearanceList = new Gtk.StringList();
    chipAppearanceList.append(gettextFunc('Accent Capsule'));
    chipAppearanceList.append(gettextFunc('Neutral'));
    chipAppearanceList.append(gettextFunc('Tonal Accent'));
    chipAppearanceList.append(gettextFunc('Outlined Accent'));
    const chipAppearances = ['accent', 'neutral', 'tonal', 'outline'];
    const chipAppearanceRow = new Adw.ComboRow({
        title: gettextFunc('Media Chip Appearance'),
        subtitle: gettextFunc('Choose a solid, tonal, outlined, or neutral pill appearance.'),
        model: chipAppearanceList,
        selected: Math.max(0, chipAppearances.indexOf(settings.get_string('media-chip-appearance'))),
    });
    chipAppearanceRow.connect('notify::selected', widget => {
        const appearance = chipAppearances[widget.selected];
        if (appearance && settings.get_string('media-chip-appearance') !== appearance)
            settings.set_string('media-chip-appearance', appearance);
    });
    const chipAppearanceSettingsSignalId = settings.connect('changed::media-chip-appearance', () => {
        const index = chipAppearances.indexOf(settings.get_string('media-chip-appearance'));
        if (index >= 0 && chipAppearanceRow.selected !== index)
            chipAppearanceRow.selected = index;
    });
    chipAppearanceRow.connect('unrealize', () => {
        try { settings.disconnect(chipAppearanceSettingsSignalId); } catch (error) {}
    });
    mediaGroup.add(chipAppearanceRow);

    const persistentIdleRow = new Adw.SwitchRow({
        title: gettextFunc('Keep Paused Track Visible'),
        subtitle: gettextFunc('Keep showing the last track while its player is paused.'),
    });
    settings.bind('media-persistent-idle', persistentIdleRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    mediaGroup.add(persistentIdleRow);

    const hoverPopoverRow = new Adw.SwitchRow({
        title: gettextFunc('Interactive Hover Card'),
        subtitle: gettextFunc('Show album art, playback controls, progress, and recent tracks on hover or keyboard focus.'),
    });
    settings.bind('media-hover-popover', hoverPopoverRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    mediaGroup.add(hoverPopoverRow);

    // Switch row for menu-hide-when-idle
    const menuIdleRow = new Adw.SwitchRow({
        title: gettextFunc('Hide the Global Menu When Idle'),
        subtitle: gettextFunc('Used in Hybrid Unified mode: the menu appears while hovered and a live indicator takes the space when idle.'),
    });
    menuIdleRow.sensitive = readPanelModeBehavior() === 'hybrid';
    settings.bind(
        'menu-hide-when-idle',
        menuIdleRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    const menuIdleBehaviorSignalId = settings.connect('changed::panel-mode-behavior', () => {
        menuIdleRow.sensitive = readPanelModeBehavior() === 'hybrid';
    });
    menuIdleRow.connect('unrealize', () => {
        try { settings.disconnect(menuIdleBehaviorSignalId); } catch (error) {}
    });
    mediaGroup.add(menuIdleRow);

    // Switch row for indicator-hide-on-hover
    const hideRow = new Adw.SwitchRow({
        title: gettextFunc('Hide the Indicator When the Menu Appears'),
        subtitle: gettextFunc('Used in Hybrid Unified mode: off keeps the live indicator next to the menu; on lets the menu take the slot.'),
    });
    hideRow.sensitive = readPanelModeBehavior() === 'hybrid';
    settings.bind(
        'indicator-hide-on-hover',
        hideRow,
        'active',
        Gio.SettingsBindFlags.DEFAULT
    );
    const hideBehaviorSignalId = settings.connect('changed::panel-mode-behavior', () => {
        hideRow.sensitive = readPanelModeBehavior() === 'hybrid';
    });
    hideRow.connect('unrealize', () => {
        try { settings.disconnect(hideBehaviorSignalId); } catch (error) {}
    });
    mediaGroup.add(hideRow);

    // Combo row for indicator-hide-return
    const hideReturnList = new Gtk.StringList();
    hideReturnList.append(gettextFunc('When the Pointer Leaves the Zone'));
    hideReturnList.append(gettextFunc('On Click'));
    hideReturnList.append(gettextFunc('Never'));

    const hideReturnStyles = ['zone-leave', 'click', 'never'];
    const currentHideReturn = settings.get_string('indicator-hide-return');
    const initialHideReturnIndex = Math.max(0, hideReturnStyles.indexOf(currentHideReturn));

    const hideReturnRow = new Adw.ComboRow({
        title: gettextFunc('Show the Indicator Again'),
        subtitle: gettextFunc('What brings the indicator back into its slot.'),
        model: hideReturnList,
        selected: initialHideReturnIndex,
    });
    hideReturnRow.connect('notify::selected', (widget) => {
        if (widget.selected < 0 || widget.selected >= hideReturnStyles.length) {
            return;
        }
        const style = hideReturnStyles[widget.selected];
        if (settings.get_string('indicator-hide-return') !== style) {
            settings.set_string('indicator-hide-return', style);
        }
    });
    const hideReturnSignalId = settings.connect('changed::indicator-hide-return', () => {
        const style = settings.get_string('indicator-hide-return');
        const idx = hideReturnStyles.indexOf(style);
        if (idx !== -1 && hideReturnRow.selected !== idx) {
            hideReturnRow.selected = idx;
        }
    });
    const syncHideReturnSensitivity = () => {
        hideReturnRow.sensitive = readPanelModeBehavior() === 'hybrid' &&
            settings.get_boolean('indicator-hide-on-hover');
    };
    syncHideReturnSensitivity();
    const hideReturnHoverSignalId = settings.connect('changed::indicator-hide-on-hover', syncHideReturnSensitivity);
    const hideReturnBehaviorSignalId = settings.connect('changed::panel-mode-behavior', syncHideReturnSensitivity);
    hideReturnRow.connect('unrealize', () => {
        try { settings.disconnect(hideReturnSignalId); } catch (error) {}
        try { settings.disconnect(hideReturnHoverSignalId); } catch (error) {}
        try { settings.disconnect(hideReturnBehaviorSignalId); } catch (error) {}
    });
    mediaGroup.add(hideReturnRow);

    // Group 6: System Metrics
    const metricsGroup = new Adw.PreferencesGroup({
        title: gettextFunc('System Metrics'),
        description: gettextFunc('Configure panel placement, sensor limit, and pinned native system sensors for the metrics pill.'),
    });
    page.add(metricsGroup);

    const hasMetricsSettingsKey = (key) => {
        if (!settings)
            return false;
        try {
            const schema = settings.settings_schema;
            return !schema || typeof schema.has_key !== 'function' || schema.has_key(key);
        } catch (error) {
            return false;
        }
    };

    const metricsPlacements = ['left-mode', 'right-dock'];
    const readMetricsPlacement = () => {
        try {
            if (hasMetricsSettingsKey('metrics-panel-placement')) {
                const val = settings.get_string('metrics-panel-placement');
                if (metricsPlacements.includes(val))
                    return val;
            }
        } catch (error) {}
        return 'left-mode';
    };

    const getConfiguredMaxSensors = () => {
        try {
            if (hasMetricsSettingsKey('metrics-max-sensors')) {
                const raw = settings.get_int('metrics-max-sensors');
                if (Number.isFinite(raw))
                    return Math.max(1, Math.min(MAX_CONFIGURABLE_SENSORS, Math.trunc(raw)));
            }
        } catch (error) {}
        return MAX_SELECTED_SENSORS;
    };

    const metricsPlacementList = new Gtk.StringList();
    metricsPlacementList.append(gettextFunc('Left Scroll Mode (Default)'));
    metricsPlacementList.append(gettextFunc('Right Top Bar Dock'));

    const hasMetricsPlacementKey = hasMetricsSettingsKey('metrics-panel-placement');
    const metricsPlacementRow = new Adw.ComboRow({
        title: gettextFunc('Panel Placement'),
        subtitle: gettextFunc('Place the metrics pill inside the left scroll-mode cycle or dock it continuously on the right top bar.'),
        model: metricsPlacementList,
        selected: Math.max(0, metricsPlacements.indexOf(readMetricsPlacement())),
    });
    metricsPlacementRow.sensitive = hasMetricsPlacementKey;
    metricsPlacementRow.connect('notify::selected', (widget) => {
        if (!hasMetricsPlacementKey || widget.selected < 0 || widget.selected >= metricsPlacements.length)
            return;
        const placement = metricsPlacements[widget.selected];
        if (readMetricsPlacement() !== placement)
            settings.set_string('metrics-panel-placement', placement);
    });
    metricsGroup.add(metricsPlacementRow);

    const hasMetricsMaxSensorsKey = hasMetricsSettingsKey('metrics-max-sensors');
    const maxSensorsAdjustment = new Gtk.Adjustment({
        lower: 1,
        upper: MAX_CONFIGURABLE_SENSORS,
        step_increment: 1,
        page_increment: 1,
        value: getConfiguredMaxSensors(),
    });
    const maxSensorsRow = new Adw.SpinRow({
        title: gettextFunc('Maximum Pill Sensors'),
        subtitle: gettextFunc('Maximum number of pinned sensors displayed in the panel pill (1 to 6).'),
        adjustment: maxSensorsAdjustment,
    });
    maxSensorsRow.sensitive = hasMetricsMaxSensorsKey;
    if (hasMetricsMaxSensorsKey) {
        settings.bind(
            'metrics-max-sensors',
            maxSensorsAdjustment,
            'value',
            Gio.SettingsBindFlags.DEFAULT
        );
    }
    metricsGroup.add(maxSensorsRow);

    const metricsStatusRow = new Adw.ActionRow({
        title: GLib.markup_escape_text(gettextFunc('Discovering system sensors…'), -1),
        subtitle: GLib.markup_escape_text(gettextFunc('Reading available procfs and sysfs sensors.'), -1),
    });
    const metricsStatusIcon = new Gtk.Image({
        icon_name: 'content-loading-symbolic',
        valign: Gtk.Align.CENTER,
    });
    metricsStatusRow.add_prefix(metricsStatusIcon);
    metricsGroup.add(metricsStatusRow);

    const metricsProvider = new SystemMetricsProvider();
    const sensorRowMap = new Map();
    let discoveredSensors = [];
    let discoveryComplete = false;
    let metricsDisposed = false;
    let syncingMetricRows = false;
    let metricsSettingsSignalId = 0;
    let metricsPlacementSignalId = 0;
    let metricsMaxSensorsSignalId = 0;
    let metricsCloseSignalId = 0;

    const getStoredSelected = () => {
        try {
            return settings.get_strv('system-metric-sensors');
        } catch (error) {
            return ['cpu_usage', 'mem_usage', 'load_1m'];
        }
    };

    const updateMetricsStatusRow = (selectedIds, maxSensors = getConfiguredMaxSensors()) => {
        if (discoveredSensors.length === 0) {
            metricsStatusIcon.set_from_icon_name('dialog-warning-symbolic');
            metricsStatusRow.set_title(GLib.markup_escape_text(gettextFunc('System metrics unavailable'), -1));
            metricsStatusRow.set_subtitle(GLib.markup_escape_text(
                gettextFunc('No readable procfs or sysfs sensors were found on this system.'), -1
            ));
            return;
        }
        if (discoveredSensors.length === 1 && discoveredSensors[0].id === 'cpu_usage') {
            metricsStatusIcon.set_from_icon_name('dialog-information-symbolic');
            metricsStatusRow.set_title(GLib.markup_escape_text(gettextFunc('Only CPU utilization available'), -1));
            metricsStatusRow.set_subtitle(GLib.markup_escape_text(
                gettextFunc('Additional hardware sensors were not exposed by this kernel or environment.'), -1
            ));
            return;
        }
        const monitorGIcon = createSymbolicGIcon(SYSTEM_MONITOR_ICON_NAME, SYSTEM_MONITOR_FALLBACK_ICONS);
        if (monitorGIcon)
            metricsStatusIcon.set_from_gicon(monitorGIcon);
        else
            metricsStatusIcon.set_from_icon_name(SYSTEM_MONITOR_ICON_NAME);
        metricsStatusRow.set_title(GLib.markup_escape_text(
            `${gettextFunc('Selected Sensors')} (${selectedIds.length} / ${maxSensors})`, -1
        ));
        let limitNote;
        if (selectedIds.length >= maxSensors) {
            limitNote = maxSensors === 1
                ? gettextFunc('Maximum of 1 sensor selected. Deselect it to choose another.')
                : gettextFunc('Maximum of %d sensors selected. Deselect one to choose another.').replace('%d', String(maxSensors));
        } else {
            limitNote = maxSensors === 1
                ? gettextFunc('Up to 1 sensor appears in the panel pill. Unavailable sensors fall back to CPU.')
                : gettextFunc('Up to %d sensors appear in the panel pill. Unavailable sensors fall back to CPU.').replace('%d', String(maxSensors));
        }
        metricsStatusRow.set_subtitle(GLib.markup_escape_text(limitNote, -1));
    };

    const syncMetricRowsFromSettings = () => {
        if (metricsDisposed || !discoveryComplete)
            return;
        const maxSensors = getConfiguredMaxSensors();
        const effectiveSelected = normalizeSelectedSensorIds(
            getStoredSelected(),
            discoveredSensors,
            { maxSensors }
        );
        const activeSet = new Set(effectiveSelected);
        const atCap = effectiveSelected.length >= maxSensors;

        syncingMetricRows = true;
        try {
            for (const [id, row] of sensorRowMap.entries()) {
                const isActive = activeSet.has(id);
                if (row.active !== isActive)
                    row.active = isActive;
                row.sensitive = isActive || !atCap;
            }
            updateMetricsStatusRow(effectiveSelected, maxSensors);
        } finally {
            syncingMetricRows = false;
        }
    };

    const cleanupMetrics = () => {
        if (metricsDisposed)
            return;
        metricsDisposed = true;
        if (metricsSettingsSignalId) {
            try { settings.disconnect(metricsSettingsSignalId); } catch (error) {}
            metricsSettingsSignalId = 0;
        }
        if (metricsPlacementSignalId) {
            try { settings.disconnect(metricsPlacementSignalId); } catch (error) {}
            metricsPlacementSignalId = 0;
        }
        if (metricsMaxSensorsSignalId) {
            try { settings.disconnect(metricsMaxSensorsSignalId); } catch (error) {}
            metricsMaxSensorsSignalId = 0;
        }
        if (window && metricsCloseSignalId) {
            try { window.disconnect(metricsCloseSignalId); } catch (error) {}
            metricsCloseSignalId = 0;
        }
        try { metricsProvider.destroy(); } catch (error) {}
    };

    metricsGroup.connect('unrealize', cleanupMetrics);
    if (window && typeof window.connect === 'function') {
        metricsCloseSignalId = window.connect('close-request', () => {
            cleanupMetrics();
            return false;
        });
    }

    metricsSettingsSignalId = settings.connect('changed::system-metric-sensors', syncMetricRowsFromSettings);
    if (hasMetricsPlacementKey) {
        metricsPlacementSignalId = settings.connect('changed::metrics-panel-placement', () => {
            const idx = metricsPlacements.indexOf(readMetricsPlacement());
            if (idx !== -1 && metricsPlacementRow.selected !== idx)
                metricsPlacementRow.selected = idx;
        });
    }
    if (hasMetricsMaxSensorsKey) {
        metricsMaxSensorsSignalId = settings.connect('changed::metrics-max-sensors', () => {
            const cap = getConfiguredMaxSensors();
            if (maxSensorsAdjustment.value !== cap)
                maxSensorsAdjustment.value = cap;
            syncMetricRowsFromSettings();
        });
    }

    (async () => {
        try {
            const sensors = await metricsProvider.discoverSensors();
            if (metricsDisposed)
                return;

            discoveredSensors = Array.isArray(sensors) ? sensors : [];
            discoveryComplete = true;
            const labelCounts = new Map();
            for (const sensor of discoveredSensors)
                labelCounts.set(sensor.label, (labelCounts.get(sensor.label) || 0) + 1);
            const duplicateLabels = new Set(
                Array.from(labelCounts.entries())
                    .filter(([, count]) => count > 1)
                    .map(([label]) => label)
            );

            for (const sensor of discoveredSensors) {
                const row = new Adw.SwitchRow({
                    title: GLib.markup_escape_text(sensor.label, -1),
                    subtitle: GLib.markup_escape_text(
                        formatMetricSensorSubtitle(sensor, duplicateLabels, gettextFunc), -1
                    ),
                });
                sensorRowMap.set(sensor.id, row);
                row.connect('notify::active', (widget) => {
                    if (syncingMetricRows || metricsDisposed)
                        return;
                    const maxSensors = getConfiguredMaxSensors();
                    const current = normalizeSelectedSensorIds(
                        getStoredSelected(),
                        discoveredSensors,
                        { maxSensors }
                    );
                    let next;
                    if (widget.active) {
                        if (current.includes(sensor.id)) {
                            next = current;
                        } else if (current.length >= maxSensors) {
                            syncingMetricRows = true;
                            widget.active = false;
                            syncingMetricRows = false;
                            return;
                        } else {
                            next = normalizeSelectedSensorIds(
                                [...current, sensor.id],
                                discoveredSensors,
                                { maxSensors }
                            );
                        }
                    } else {
                        const remaining = current.filter(id => id !== sensor.id);
                        next = normalizeSelectedSensorIds(remaining, discoveredSensors, { maxSensors });
                    }
                    settings.set_strv('system-metric-sensors', next);
                    syncMetricRowsFromSettings();
                });
                metricsGroup.add(row);
            }

            syncMetricRowsFromSettings();
        } catch (error) {
            if (!metricsDisposed) {
                discoveredSensors = [];
                discoveryComplete = true;
                updateMetricsStatusRow([]);
            }
        }
    })();

    return page;
}

// ── Page 3: System Menu ───────────────────────────────────────────────────────
const SystemMenuPage = GObject.registerClass(
    { GTypeName: 'FUHGAWZSystemMenuPage' },
    class SystemMenuPage extends Adw.PreferencesPage {
        constructor(settings, sourcePath, gettextFunc) {
            super({
                title: gettextFunc('System Menu'),
                icon_name: 'preferences-other-symbolic',
                name: 'SystemMenuPage',
            });

            this._settings = settings;
            this._ = gettextFunc;

            // ── Menu Group ───────────────────────────────────────────────────
            const menuGroup = new Adw.PreferencesGroup({
                title: this._('Menu'),
                description: this._('Adjust how the System Menu looks and behaves.'),
            });

            // Enable System Menu Switch
            const sysMenuSwitchRow = new Adw.SwitchRow({
                title: this._('Enable System Logo Menu'),
                subtitle: this._('Display the top-left system branding menu button on the panel.'),
            });
            this._settings.bind(
                'enable-system-menu',
                sysMenuSwitchRow,
                'active',
                Gio.SettingsBindFlags.DEFAULT
            );
            menuGroup.add(sysMenuSwitchRow);

            // Menu Icon Selector
            const icons = loadIconsMetadata(sourcePath);
            const iconsList = new Gtk.StringList();
            icons.forEach((icon) => iconsList.append(icon.title));

            const iconSelectorRow = new Adw.ComboRow({
                title: this._('Menu Icon'),
                subtitle: this._('Choose the icon to display in the panel.'),
                model: iconsList,
                selected: this._settings.get_int('icon'),
            });
            iconSelectorRow.connect('notify::selected', (widget) => {
                this._settings.set_int('icon', widget.selected);
            });
            this._settings.connect('changed::icon', () => {
                const current = this._settings.get_int('icon');
                if (iconSelectorRow.selected !== current)
                    iconSelectorRow.selected = current;
            });
            menuGroup.add(iconSelectorRow);

            // Show Recent Items Switch
            const recentRow = new Adw.SwitchRow({
                title: this._('Show Recent Items Submenu'),
                subtitle: this._('Display recent documents and files in the system menu.'),
            });
            this._settings.bind(
                'show-recent-items',
                recentRow,
                'active',
                Gio.SettingsBindFlags.DEFAULT
            );
            menuGroup.add(recentRow);

            // Show Force Quit Switch
            const forceQuitSwitchRow = new Adw.SwitchRow({
                title: this._('Show Force Quit Item'),
                subtitle: this._('Display force quit application option in the system menu.'),
            });
            this._settings.bind(
                'show-force-quit',
                forceQuitSwitchRow,
                'active',
                Gio.SettingsBindFlags.DEFAULT
            );
            menuGroup.add(forceQuitSwitchRow);

            // App Store Command Row
            const defaultAppStoreCommand = 'gnome-software';
            const appStoreCommandRow = new Adw.EntryRow({
                title: this._('App Store Command'),
            });
            appStoreCommandRow.set_text(this._settings.get_string('app-store-command'));

            const restoreButton = new Gtk.Button({
                icon_name: 'edit-undo-symbolic',
                has_frame: false,
                tooltip_text: this._('Restore Default'),
                valign: Gtk.Align.CENTER,
            });
            restoreButton.add_css_class('circular');

            const acceptButton = new Gtk.Button({
                icon_name: 'object-select-symbolic',
                has_frame: false,
                tooltip_text: this._('Apply Changes'),
                valign: Gtk.Align.CENTER,
            });
            acceptButton.add_css_class('circular');
            acceptButton.set_visible(false);
            acceptButton.set_sensitive(false);

            appStoreCommandRow.add_suffix(acceptButton);
            appStoreCommandRow.add_suffix(restoreButton);

            const clearEntryFocus = (row) => {
                const root = row.get_root();
                if (root && typeof root.set_focus === 'function')
                    root.set_focus(null);
            };

            const updateRestoreButtonState = () => {
                const currentText = appStoreCommandRow.get_text
                    ? appStoreCommandRow.get_text()
                    : appStoreCommandRow.text ?? '';
                const isDefault = currentText.trim() === defaultAppStoreCommand;
                restoreButton.set_sensitive(!isDefault);
                restoreButton.set_visible(!isDefault);
                acceptButton.set_sensitive(!isDefault);
            };

            restoreButton.connect('clicked', () => {
                appStoreCommandRow.set_text(defaultAppStoreCommand);
                this._settings.set_string('app-store-command', defaultAppStoreCommand);
                clearEntryFocus(appStoreCommandRow);
            });

            acceptButton.connect('clicked', () => {
                const text = appStoreCommandRow.get_text ? appStoreCommandRow.get_text() : appStoreCommandRow.text ?? '';
                this._settings.set_string('app-store-command', text.trim());
                clearEntryFocus(appStoreCommandRow);
            });

            appStoreCommandRow.connect('notify::text', updateRestoreButtonState);
            updateRestoreButtonState();

            const appKeyController = new Gtk.EventControllerKey();
            appKeyController.connect('key-pressed', (controller, keyval) => {
                if (keyval === Gdk.KEY_Escape) {
                    clearEntryFocus(appStoreCommandRow);
                    return true;
                }
                return false;
            });
            appStoreCommandRow.add_controller(appKeyController);

            const appFocusController = new Gtk.EventControllerFocus();
            appFocusController.connect('enter', () => {
                acceptButton.set_visible(true);
            });
            appFocusController.connect('leave', () => {
                acceptButton.set_visible(false);
            });
            appStoreCommandRow.add_controller(appFocusController);

            this._settings.bind(
                'app-store-command',
                appStoreCommandRow,
                'text',
                Gio.SettingsBindFlags.DEFAULT
            );

            menuGroup.add(appStoreCommandRow);

            // Force Quit Shortcut Row
            const defaultForceQuitShortcut = '<Alt><Super>Escape';
            const forceQuitShortcutRow = new Adw.ActionRow({
                title: this._('Force Quit Shortcut'),
                subtitle: this._('Keyboard shortcut that opens the Force Quit window.'),
                activatable: true,
            });

            const forceQuitShortcutLabel = new Gtk.Label({
                valign: Gtk.Align.CENTER,
            });
            forceQuitShortcutLabel.add_css_class('dim-label');
            forceQuitShortcutRow.add_suffix(forceQuitShortcutLabel);

            const forceQuitRestoreButton = new Gtk.Button({
                icon_name: 'edit-undo-symbolic',
                has_frame: false,
                tooltip_text: this._('Restore Default'),
                valign: Gtk.Align.CENTER,
            });
            forceQuitRestoreButton.add_css_class('circular');
            forceQuitRestoreButton.set_visible(false);
            forceQuitShortcutRow.add_suffix(forceQuitRestoreButton);

            const forceQuitClearButton = new Gtk.Button({
                icon_name: 'edit-clear-symbolic',
                has_frame: false,
                tooltip_text: this._('Clear Shortcut'),
                valign: Gtk.Align.CENTER,
            });
            forceQuitClearButton.add_css_class('circular');
            forceQuitClearButton.set_visible(false);
            forceQuitShortcutRow.add_suffix(forceQuitClearButton);

            const updateForceQuitShortcut = () => {
                const bindings = this._settings.get_strv('force-quit-shortcut');
                const accel = bindings.length > 0 ? bindings[0] : '';
                const [ok, keyval, mods] = Gtk.accelerator_parse(accel);
                forceQuitShortcutLabel.set_label(
                    accel && ok ? Gtk.accelerator_get_label(keyval, mods) : this._('Disabled')
                );

                forceQuitClearButton.set_visible(!!accel && ok);

                const [defOk, defKey, defMods] = Gtk.accelerator_parse(defaultForceQuitShortcut);
                const isDefault = ok && defOk && keyval === defKey && mods === defMods;
                forceQuitRestoreButton.set_visible(!isDefault);
                forceQuitRestoreButton.set_sensitive(!isDefault);
            };
            updateForceQuitShortcut();
            this._settings.connect('changed::force-quit-shortcut', updateForceQuitShortcut);

            forceQuitClearButton.connect('clicked', () => {
                this._settings.set_strv('force-quit-shortcut', []);
            });

            forceQuitRestoreButton.connect('clicked', () => {
                this._settings.set_strv('force-quit-shortcut', [defaultForceQuitShortcut]);
            });

            forceQuitShortcutRow.connect('activated', () => {
                this._captureShortcut('force-quit-shortcut', forceQuitShortcutRow);
            });

            menuGroup.add(forceQuitShortcutRow);

            // macOS Style Shortcuts Switch
            const macosAccelSwitch = new Gtk.Switch({
                valign: Gtk.Align.CENTER,
                active: this._settings.get_boolean('macos-accelerators'),
            });
            const macosAccelRow = new Adw.ActionRow({
                title: this._('macOS Style Shortcuts'),
                subtitle: this._('Show accelerator hints using macOS symbols (⌘ ⌥ ⌃ ⇧).'),
                activatable_widget: macosAccelSwitch,
            });
            macosAccelRow.add_suffix(macosAccelSwitch);
            this._settings.bind(
                'macos-accelerators',
                macosAccelSwitch,
                'active',
                Gio.SettingsBindFlags.DEFAULT
            );
            menuGroup.add(macosAccelRow);

            // Custom Menu Item (ExpanderRow)
            const customMenuExpanderRow = new Adw.ExpanderRow({
                title: this._('Custom Menu Item'),
                subtitle: this._('Add a custom menu entry with your own label and command.'),
                show_enable_switch: true,
                enable_expansion: this._settings.get_boolean('custom-menu-enabled'),
            });

            // Label Entry
            const customMenuLabelRow = new Adw.EntryRow({
                title: this._('Menu Label'),
            });
            customMenuLabelRow.set_text(this._settings.get_string('custom-menu-label'));
            this._settings.bind(
                'custom-menu-label',
                customMenuLabelRow,
                'text',
                Gio.SettingsBindFlags.DEFAULT
            );
            customMenuExpanderRow.add_row(customMenuLabelRow);

            // Command Entry
            const customMenuCommandRow = new Adw.EntryRow({
                title: this._('Command'),
            });
            customMenuCommandRow.set_text(this._settings.get_string('custom-menu-command'));
            this._settings.bind(
                'custom-menu-command',
                customMenuCommandRow,
                'text',
                Gio.SettingsBindFlags.DEFAULT
            );
            customMenuExpanderRow.add_row(customMenuCommandRow);

            // Custom Menu Keyboard Shortcut
            const customShortcutRow = new Adw.ActionRow({
                title: this._('Keyboard Shortcut'),
                subtitle: this._('Shortcut that runs the custom command.'),
                activatable: true,
            });

            const customShortcutLabel = new Gtk.Label({
                valign: Gtk.Align.CENTER,
            });
            customShortcutLabel.add_css_class('dim-label');
            customShortcutRow.add_suffix(customShortcutLabel);

            const customShortcutClearButton = new Gtk.Button({
                icon_name: 'edit-clear-symbolic',
                has_frame: false,
                tooltip_text: this._('Clear Shortcut'),
                valign: Gtk.Align.CENTER,
            });
            customShortcutClearButton.add_css_class('circular');
            customShortcutClearButton.set_visible(false);
            customShortcutRow.add_suffix(customShortcutClearButton);

            const updateCustomShortcut = () => {
                const bindings = this._settings.get_strv('custom-menu-shortcut');
                const accel = bindings.length > 0 ? bindings[0] : '';
                const [ok, keyval, mods] = Gtk.accelerator_parse(accel);
                customShortcutLabel.set_label(
                    accel && ok ? Gtk.accelerator_get_label(keyval, mods) : this._('Disabled')
                );
                customShortcutClearButton.set_visible(!!accel && ok);
            };
            updateCustomShortcut();
            this._settings.connect('changed::custom-menu-shortcut', updateCustomShortcut);

            customShortcutClearButton.connect('clicked', () => {
                this._settings.set_strv('custom-menu-shortcut', []);
            });

            customShortcutRow.connect('activated', () => {
                this._captureShortcut('custom-menu-shortcut', customShortcutRow);
            });
            customMenuExpanderRow.add_row(customShortcutRow);

            // Custom Menu Icon Chooser
            const defaultIconSubtitle = this._('Optional image shown next to the menu label.');
            const customMenuIconRow = new Adw.ActionRow({
                title: this._('Icon'),
                subtitle: defaultIconSubtitle,
            });

            const iconPreview = new Gtk.Image({
                pixel_size: 24,
                valign: Gtk.Align.CENTER,
            });

            const iconChooseButton = new Gtk.Button({
                icon_name: 'document-open-symbolic',
                has_frame: false,
                tooltip_text: this._('Choose Icon File'),
                valign: Gtk.Align.CENTER,
            });
            iconChooseButton.add_css_class('circular');

            const iconClearButton = new Gtk.Button({
                icon_name: 'edit-clear-symbolic',
                has_frame: false,
                tooltip_text: this._('Remove Icon'),
                valign: Gtk.Align.CENTER,
            });
            iconClearButton.add_css_class('circular');

            customMenuIconRow.add_suffix(iconPreview);
            customMenuIconRow.add_suffix(iconChooseButton);
            customMenuIconRow.add_suffix(iconClearButton);

            const updateIconRow = () => {
                const path = this._settings.get_string('custom-menu-icon')?.trim() ?? '';
                const hasIcon = path.length > 0;

                if (hasIcon) {
                    const file = Gio.File.new_for_path(path);
                    const exists = file.query_exists(null);
                    if (exists) {
                        iconPreview.set_from_gicon(new Gio.FileIcon({ file }));
                    } else {
                        iconPreview.clear();
                    }
                    iconPreview.set_visible(exists);
                    customMenuIconRow.set_subtitle(
                        exists ? file.get_basename() : this._('Selected file was not found.')
                    );
                } else {
                    iconPreview.clear();
                    iconPreview.set_visible(false);
                    customMenuIconRow.set_subtitle(defaultIconSubtitle);
                }

                iconClearButton.set_visible(hasIcon);
            };

            iconChooseButton.connect('clicked', () => {
                const dialog = new Gtk.FileDialog({
                    title: this._('Select Custom Menu Icon'),
                    modal: true,
                });

                const filter = new Gtk.FileFilter();
                filter.set_name(this._('Images'));
                filter.add_pixbuf_formats();
                filter.add_mime_type('image/svg+xml');

                const filters = new Gio.ListStore({ item_type: Gtk.FileFilter });
                filters.append(filter);
                dialog.set_filters(filters);

                const currentPath = this._settings.get_string('custom-menu-icon')?.trim() ?? '';
                if (currentPath.length > 0) {
                    const currentFile = Gio.File.new_for_path(currentPath);
                    if (currentFile.query_exists(null))
                        dialog.set_initial_file(currentFile);
                }

                const root = customMenuIconRow.get_root();
                dialog.open(root, null, (source, result) => {
                    try {
                        const file = source.open_finish(result);
                        if (file)
                            this._settings.set_string('custom-menu-icon', file.get_path());
                    } catch (_err) {
                        // User dismissed the dialog.
                    }
                });
            });

            iconClearButton.connect('clicked', () => {
                this._settings.set_string('custom-menu-icon', '');
            });

            this._settings.connect('changed::custom-menu-icon', updateIconRow);
            updateIconRow();

            customMenuExpanderRow.add_row(customMenuIconRow);
            customMenuExpanderRow.connect('notify::enable-expansion', (widget) => {
                this._settings.set_boolean('custom-menu-enabled', widget.get_enable_expansion());
            });

            menuGroup.add(customMenuExpanderRow);
            this.add(menuGroup);

            // ── Panel Group ──────────────────────────────────────────────────
            const panelGroup = new Adw.PreferencesGroup({
                title: this._('Panel'),
                description: this._('Hide or show the Activities button from the top bar.'),
            });

            const activityMenuSwitch = new Gtk.Switch({
                valign: Gtk.Align.CENTER,
                active: !this._settings.get_boolean('activity-menu-visibility'),
            });
            const activityMenuRow = new Adw.ActionRow({
                title: this._('Hide Activities Menu'),
                subtitle: this._('Display the Activities button in the top panel.'),
                activatable_widget: activityMenuSwitch,
            });
            activityMenuRow.add_suffix(activityMenuSwitch);
            activityMenuSwitch.connect('notify::active', (widget) => {
                this._settings.set_boolean('activity-menu-visibility', !widget.get_active());
            });
            this._settings.connect('changed::activity-menu-visibility', () => {
                const hidden = !this._settings.get_boolean('activity-menu-visibility');
                if (activityMenuSwitch.active !== hidden)
                    activityMenuSwitch.active = hidden;
            });
            panelGroup.add(activityMenuRow);
            this.add(panelGroup);

            // ── Quick Settings Group ─────────────────────────────────────────
            const quickSettingsGroup = new Adw.PreferencesGroup({
                title: this._('Quick Settings'),
                description: this._('Choose which default quick action buttons stay visible.'),
            });

            const quickActionToggles = [
                {
                    key: 'hide-lock-button',
                    title: this._('Hide Lock Screen Button'),
                    subtitle: this._('Remove the lock screen quick action button.'),
                },
                {
                    key: 'hide-power-button',
                    title: this._('Hide Power Button'),
                    subtitle: this._('Remove the power menu quick action button.'),
                },
                {
                    key: 'hide-settings-button',
                    title: this._('Hide Settings Button'),
                    subtitle: this._('Remove the settings shortcut quick action button.'),
                },
            ];

            quickActionToggles.forEach(({ key, title, subtitle }) => {
                const toggle = new Gtk.Switch({
                    valign: Gtk.Align.CENTER,
                    active: this._settings.get_boolean(key),
                });

                const row = new Adw.ActionRow({
                    title,
                    subtitle,
                    activatable_widget: toggle,
                });
                row.add_suffix(toggle);
                quickSettingsGroup.add(row);

                toggle.connect('notify::active', (widget) => {
                    this._settings.set_boolean(key, widget.get_active());
                });
                this._settings.connect(`changed::${key}`, () => {
                    const val = this._settings.get_boolean(key);
                    if (toggle.active !== val)
                        toggle.active = val;
                });
            });

            this.add(quickSettingsGroup);
        }

        _captureShortcut(settingKey, row) {
            const dialog = new Adw.Dialog({
                title: this._('Set Shortcut'),
                content_width: 420,
                content_height: 240,
            });

            const toolbarView = new Adw.ToolbarView();
            toolbarView.add_top_bar(new Adw.HeaderBar());

            const statusPage = new Adw.StatusPage({
                icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
                title: this._('Press a Shortcut'),
                description: this._('Esc to cancel · Backspace to disable'),
            });
            statusPage.add_css_class('compact');
            statusPage.add_css_class('fuhgawz-shortcut-status');
            toolbarView.set_content(statusPage);
            dialog.set_child(toolbarView);

            const keyController = new Gtk.EventControllerKey();
            keyController.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);
            keyController.connect('key-pressed', (controller, keyval, keycode, state) => {
                let mask = state & Gtk.accelerator_get_default_mod_mask();
                mask &= ~Gdk.ModifierType.LOCK_MASK;

                if (keyval === Gdk.KEY_Escape && mask === 0) {
                    dialog.close();
                    return Gdk.EVENT_STOP;
                }

                if (keyval === Gdk.KEY_BackSpace && mask === 0) {
                    this._settings.set_strv(settingKey, []);
                    dialog.close();
                    return Gdk.EVENT_STOP;
                }

                if (mask === 0 || !Gtk.accelerator_valid(keyval, mask))
                    return Gdk.EVENT_STOP;

                const accel = Gtk.accelerator_name_with_keycode(null, keyval, keycode, mask);
                this._settings.set_strv(settingKey, [accel]);
                dialog.close();
                return Gdk.EVENT_STOP;
            });
            dialog.add_controller(keyController);

            dialog.present(row.get_root());
        }
    }
);

// ── Main Extension Preferences Class ──────────────────────────────────────────
export default class FUHGlobeExtensionPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;
        window.title = this.metadata.name ?? 'FUHGAWZ Global Menu';
        window.set_default_size(510, 710);
        window.set_size_request(360, 500);
        window.set_search_enabled(true);

        // Add custom icons paths to GTK icon theme search path
        const iconTheme = Gtk.IconTheme.get_for_display(Gdk.Display.get_default());
        if (iconTheme) {
            iconTheme.add_search_path(GLib.build_filenamev([this.path, 'src']));
            iconTheme.add_search_path(GLib.build_filenamev([this.path, 'icons']));
        }

        this._ensureCustomCss(window);

        const gettextFunc = this.gettext ? this.gettext.bind(this) : _;

        const aboutPage = createAboutPage(window, this.path, this.metadata, gettextFunc);
        const globalMenuPage = createGlobalMenuPage(settings, gettextFunc, window);
        const systemMenuPage = new SystemMenuPage(settings, this.path, gettextFunc);

        window.add(aboutPage);
        window.add(globalMenuPage);
        window.add(systemMenuPage);
    }

    _ensureCustomCss(window) {
        if (window._fuhgawzVersionCssProvider)
            return;

        const cssProvider = new Gtk.CssProvider();
        const cssPath = GLib.build_filenamev([this.path, 'prefs.css']);
        const cssFile = Gio.File.new_for_path(cssPath);

        if (cssFile.query_exists(null)) {
            cssProvider.load_from_path(cssPath);
            const display = Gdk.Display.get_default();
            if (display) {
                Gtk.StyleContext.add_provider_for_display(
                    display,
                    cssProvider,
                    Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
                );
            }
            window._fuhgawzVersionCssProvider = cssProvider;
        }
    }
}
