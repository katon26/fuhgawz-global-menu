// SPDX-License-Identifier: GPL-3.0-or-later
// src/systemMetricsIndicator.js - Clickable SystemMetrics panel capsule & categorized sensor popover

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import {
    MAX_CONFIGURABLE_SENSORS,
    MAX_SELECTED_SENSORS,
    SYSTEM_MONITOR_FALLBACK_ICONS,
    SYSTEM_MONITOR_ICON_NAME,
    buildMetricPillSegments,
    createSymbolicGIcon,
    formatMetricReadingSegment,
} from './systemMetricsProvider.js';

export { createSymbolicGIcon, SYSTEM_MONITOR_ICON_NAME, SYSTEM_MONITOR_FALLBACK_ICONS };

let St = null;
try {
    const mod = await import('gi://St');
    St = mod.default ?? mod;
} catch (e) {
    St = null;
}

let Clutter = null;
try {
    const mod = await import('gi://Clutter');
    Clutter = mod.default ?? mod;
} catch (e) {
    Clutter = null;
}

let Pango = null;
try {
    const mod = await import('gi://Pango');
    Pango = mod.default ?? mod;
} catch (e) {
    Pango = null;
}

let Shell = null;
try {
    const mod = await import('gi://Shell');
    Shell = mod.default ?? mod;
} catch (e) {
    Shell = null;
}

let PanelMenu = null;
try {
    PanelMenu = await import('resource:///org/gnome/shell/ui/panelMenu.js');
} catch (e) {
    PanelMenu = null;
}

let PopupMenu = null;
try {
    PopupMenu = await import('resource:///org/gnome/shell/ui/popupMenu.js');
} catch (e) {
    PopupMenu = null;
}

const hasClutterContext = typeof global !== 'undefined' && Boolean(global.stage);
const hasShellUI = Boolean(
    hasClutterContext &&
    PanelMenu?.Button &&
    PopupMenu?.PopupMenuSection &&
    PopupMenu?.PopupSubMenuMenuItem &&
    PopupMenu?.PopupBaseMenuItem &&
    PopupMenu?.PopupSeparatorMenuItem &&
    St?.BoxLayout &&
    St?.Button &&
    St?.Icon &&
    St?.Label &&
    St?.Widget &&
    Clutter?.Orientation
);

const FEEDBACK_TIMEOUT_MS = 2500;
const PLACEMENT_LEFT_MODE = 'left-mode';
const PLACEMENT_RIGHT_DOCK = 'right-dock';

export const METRIC_CATEGORY_ORDER = Object.freeze([
    Object.freeze({
        id: 'temperature',
        title: 'Temperature',
        iconName: 'sensors-temperature-symbolic',
        fallbackIconNames: Object.freeze(['weather-clear-symbolic', 'power-profile-performance-symbolic']),
    }),
    Object.freeze({ id: 'voltage', title: 'Voltage', iconName: 'battery-level-100-charged-symbolic', fallbackIconNames: Object.freeze([]) }),
    Object.freeze({ id: 'fan', title: 'Fan', iconName: 'weather-windy-symbolic', fallbackIconNames: Object.freeze([]) }),
    Object.freeze({ id: 'memory', title: 'Memory', iconName: 'drive-harddisk-solidstate-symbolic', fallbackIconNames: Object.freeze([]) }),
    Object.freeze({ id: 'processor', title: 'Processor', iconName: 'computer-symbolic', fallbackIconNames: Object.freeze([]) }),
    Object.freeze({
        id: 'system',
        title: 'System',
        iconName: SYSTEM_MONITOR_ICON_NAME,
        fallbackIconNames: SYSTEM_MONITOR_FALLBACK_ICONS,
    }),
    Object.freeze({ id: 'network', title: 'Network', iconName: 'network-transmit-receive-symbolic', fallbackIconNames: Object.freeze([]) }),
    Object.freeze({ id: 'storage', title: 'Storage', iconName: 'drive-harddisk-symbolic', fallbackIconNames: Object.freeze([]) }),
    Object.freeze({
        id: 'battery',
        title: 'Battery',
        iconName: 'battery-good-symbolic',
        fallbackIconNames: Object.freeze(['battery-level-80-symbolic', 'battery-symbolic']),
    }),
    Object.freeze({ id: 'gpu', title: 'GPU', iconName: 'video-display-symbolic', fallbackIconNames: Object.freeze([]) }),
]);

const CATEGORY_META_BY_ID = new Map(METRIC_CATEGORY_ORDER.map(cat => [cat.id, cat]));

export const SYSTEM_MONITOR_APP_IDS = Object.freeze([
    'org.gnome.SystemMonitor.desktop',
    'gnome-system-monitor.desktop',
    'io.missioncenter.MissionCenter.desktop',
]);

function clampMaxSensors(limit, fallback = MAX_SELECTED_SENSORS) {
    const raw = limit !== null && limit !== '' && typeof limit !== 'boolean' && Number.isFinite(Number(limit))
        ? Math.trunc(Number(limit))
        : fallback;
    return Math.max(1, Math.min(MAX_CONFIGURABLE_SENSORS, raw));
}

function normalizeIdList(ids) {
    if (!Array.isArray(ids))
        return [];
    const normalized = [];
    for (const raw of ids) {
        if (typeof raw !== 'string')
            continue;
        const id = raw.trim();
        if (!id || normalized.includes(id))
            continue;
        normalized.push(id);
    }
    return normalized;
}

function normalizePlacement(placement) {
    return placement === PLACEMENT_RIGHT_DOCK ? PLACEMENT_RIGHT_DOCK : PLACEMENT_LEFT_MODE;
}

/**
 * Group discovered sensor descriptors and live readings into ordered non-empty hardware categories.
 *
 * @param {Array<{ id: string, category: string, label?: string, unit?: string }>|null|undefined} descriptors
 * @param {Array<{ id: string, category?: string, label?: string, value?: number|string, unit?: string }>|null|undefined} readings
 * @returns {Array<{ id: string, title: string, iconName: string, summaryText: string, items: Array<{ id: string, label: string, valueText: string, unit: string }> }>}
 */
export function groupSensorsByCategory(descriptors, readings) {
    const readingById = new Map();
    if (Array.isArray(readings)) {
        for (const reading of readings) {
            if (!reading || typeof reading.id !== 'string')
                continue;
            const id = reading.id.trim();
            if (id && !readingById.has(id))
                readingById.set(id, reading);
        }
    }

    let sourceDescriptors = null;
    if (Array.isArray(descriptors)) {
        sourceDescriptors = descriptors;
    } else if (descriptors == null && Array.isArray(readings)) {
        sourceDescriptors = readings;
    } else {
        return [];
    }

    const itemsByCategory = new Map();
    const summaryByCategory = new Map();
    const seenIds = new Set();

    for (const desc of sourceDescriptors) {
        if (!desc || typeof desc !== 'object')
            continue;
        const id = typeof desc.id === 'string' ? desc.id.trim() : '';
        if (!id || seenIds.has(id))
            continue;

        const reading = readingById.get(id) ?? null;
        const rawCategory = typeof desc.category === 'string' && desc.category.trim()
            ? desc.category.trim()
            : (typeof reading?.category === 'string' ? reading.category.trim() : '');
        if (!CATEGORY_META_BY_ID.has(rawCategory))
            continue;

        seenIds.add(id);

        const formatted = reading ? formatMetricReadingSegment(reading) : null;
        const rawLabel = typeof desc.label === 'string' && desc.label.trim()
            ? desc.label.trim()
            : (typeof reading?.label === 'string' && reading.label.trim() ? reading.label.trim() : id);
        const rawUnit = formatted && typeof reading?.unit === 'string'
            ? reading.unit.trim()
            : (typeof desc.unit === 'string' ? desc.unit.trim() : '');
        const valueText = formatted ? formatted.valueText : '—';

        if (!itemsByCategory.has(rawCategory))
            itemsByCategory.set(rawCategory, []);
        itemsByCategory.get(rawCategory).push({
            id,
            label: rawLabel,
            valueText,
            unit: rawUnit,
        });

        if (formatted && !summaryByCategory.has(rawCategory))
            summaryByCategory.set(rawCategory, formatted.valueText);
    }

    const groups = [];
    for (const cat of METRIC_CATEGORY_ORDER) {
        const items = itemsByCategory.get(cat.id);
        if (!items || items.length === 0)
            continue;
        groups.push({
            id: cat.id,
            title: cat.title,
            iconName: cat.iconName,
            fallbackIconNames: cat.fallbackIconNames ?? [],
            summaryText: summaryByCategory.get(cat.id) ?? '—',
            items,
        });
    }
    return groups;
}

/**
 * Toggle a sensor ID inside the pinned sensor list while enforcing 1 <= ids.length <= maxSensors.
 *
 * @param {string[]|null|undefined} currentIds
 * @param {string} sensorId
 * @param {number} [maxSensors]
 * @returns {{ ids: string[], changed: boolean, reason: 'pinned'|'unpinned'|'min-reached'|'max-reached'|'invalid-sensor' }}
 */
export function togglePinnedSensor(currentIds, sensorId, maxSensors = MAX_SELECTED_SENSORS) {
    const cap = clampMaxSensors(maxSensors, MAX_SELECTED_SENSORS);
    const normalized = normalizeIdList(currentIds);
    const target = typeof sensorId === 'string' ? sensorId.trim() : '';
    if (!target) {
        return {
            ids: normalized,
            changed: false,
            reason: 'invalid-sensor',
        };
    }

    const idx = normalized.indexOf(target);
    if (idx >= 0) {
        if (normalized.length <= 1) {
            return {
                ids: normalized,
                changed: false,
                reason: 'min-reached',
            };
        }
        return {
            ids: normalized.filter(id => id !== target),
            changed: true,
            reason: 'unpinned',
        };
    }

    if (normalized.length >= cap) {
        return {
            ids: normalized,
            changed: false,
            reason: 'max-reached',
        };
    }

    return {
        ids: [...normalized, target],
        changed: true,
        reason: 'pinned',
    };
}

/**
 * Look up the first installed System Monitor desktop application in preference order.
 *
 * @param {{ lookup_app?: (id: string) => object|null }|null|undefined} appSystem
 * @param {readonly string[]} [appIds]
 * @returns {object|null}
 */
export function resolveSystemMonitorApp(appSystem, appIds = SYSTEM_MONITOR_APP_IDS) {
    if (!appSystem || typeof appSystem.lookup_app !== 'function')
        return null;
    for (const id of appIds) {
        try {
            const app = appSystem.lookup_app(id);
            if (app)
                return app;
        } catch (e) {}
    }
    return null;
}

function parseConstructorArgs(globalMenuOrOptions, maybeOptions) {
    if (maybeOptions && typeof maybeOptions === 'object' && Object.keys(maybeOptions).length > 0) {
        return {
            globalMenu: globalMenuOrOptions ?? maybeOptions.globalMenu ?? null,
            options: maybeOptions,
        };
    }
    if (globalMenuOrOptions && typeof globalMenuOrOptions === 'object' && (
        'onPopoverOpenChanged' in globalMenuOrOptions ||
        'onTogglePin' in globalMenuOrOptions ||
        'onRefresh' in globalMenuOrOptions ||
        'onOpenPreferences' in globalMenuOrOptions ||
        'placement' in globalMenuOrOptions ||
        'maxSensors' in globalMenuOrOptions ||
        'selectedSensorIds' in globalMenuOrOptions ||
        'appSystem' in globalMenuOrOptions ||
        'globalMenu' in globalMenuOrOptions
    )) {
        return {
            globalMenu: globalMenuOrOptions.globalMenu ?? null,
            options: globalMenuOrOptions,
        };
    }
    return {
        globalMenu: globalMenuOrOptions ?? null,
        options: maybeOptions || {},
    };
}

// ---------------------------------------------------------------------------
// Headless widget stubs used only outside GNOME Shell (standalone GJS tests)
// ---------------------------------------------------------------------------

class HeadlessEmitter {
    constructor() {
        this._handlers = new Map();
        this._nextSignalId = 1;
    }

    connect(signal, handler) {
        if (!this._handlers.has(signal))
            this._handlers.set(signal, []);
        const id = this._nextSignalId++;
        this._handlers.get(signal).push({ id, handler });
        return id;
    }

    disconnect(id) {
        for (const list of this._handlers.values()) {
            const idx = list.findIndex(entry => entry.id === id);
            if (idx >= 0) {
                list.splice(idx, 1);
                return;
            }
        }
    }

    emit(signal, ...args) {
        const list = (this._handlers.get(signal) || []).slice();
        let lastResult;
        for (const { handler } of list)
            lastResult = handler(this, ...args);
        return lastResult;
    }

    _clearHandlers() {
        this._handlers.clear();
    }
}

class HeadlessActor extends HeadlessEmitter {
    constructor(props = {}) {
        super();
        this.children = [];
        this.style_class = props.style_class || '';
        this._styleClasses = new Set(this.style_class.split(/\s+/).filter(Boolean));
        this.visible = props.visible ?? true;
        this.reactive = props.reactive ?? true;
        this.can_focus = props.can_focus ?? false;
        this.track_hover = props.track_hover ?? false;
        this.opacity = props.opacity ?? 255;
        this.accessible_name = props.accessible_name ?? '';
        this.y_align = props.y_align ?? null;
        this.x_align = props.x_align ?? null;
        this.x_expand = props.x_expand ?? false;
        this.orientation = props.orientation ?? 0;
        this.clutter_text = {};
        if (props.child)
            this.add_child(props.child);
    }

    add_style_class_name(cls) {
        this._styleClasses.add(cls);
        this.style_class = Array.from(this._styleClasses).join(' ');
    }

    remove_style_class_name(cls) {
        this._styleClasses.delete(cls);
        this.style_class = Array.from(this._styleClasses).join(' ');
    }

    has_style_class_name(cls) {
        return this._styleClasses.has(cls);
    }

    add_child(child) {
        if (child && !this.children.includes(child))
            this.children.push(child);
    }

    insert_child_below(child, sibling) {
        const idx = this.children.indexOf(sibling);
        if (idx >= 0)
            this.children.splice(idx, 0, child);
        else
            this.add_child(child);
    }

    get_children() {
        return this.children.slice();
    }

    get_n_children() {
        return this.children.length;
    }

    show() {
        this.visible = true;
    }

    hide() {
        this.visible = false;
    }

    destroy() {
        this.emit('destroy');
        this.children = [];
        this._clearHandlers();
    }
}

class HeadlessLabel extends HeadlessActor {
    constructor(props = {}) {
        super(props);
        this._text = String(props.text ?? '');
    }

    get text() { return this._text; }
    set text(v) { this._text = String(v ?? ''); }
    get_text() { return this._text; }
    set_text(v) { this._text = String(v ?? ''); }
}

class HeadlessIcon extends HeadlessActor {
    constructor(props = {}) {
        super(props);
        this.icon_name = props.icon_name ?? '';
        this.gicon = props.gicon ?? null;
    }
}

class HeadlessButton extends HeadlessActor {
    constructor(props = {}) {
        super(props);
        this.child = props.child ?? null;
    }

    set_child(child) {
        this.child = child;
    }

    click() {
        if (!this.reactive)
            return;
        this.emit('clicked');
    }
}

class HeadlessMenuBase extends HeadlessEmitter {
    constructor() {
        super();
        this.items = [];
        this.isOpen = false;
        this.actor = new HeadlessActor({ visible: false });
        this._openedSubMenu = null;
    }

    addMenuItem(item) {
        this.items.push(item);
        if (typeof item._setParent === 'function')
            item._setParent(this);
    }

    removeAll() {
        for (const item of this.items.slice())
            item.destroy?.();
        this.items = [];
    }

    isEmpty() {
        return !this.items.some(item => {
            if (item instanceof HeadlessSeparatorMenuItem)
                return false;
            if (item instanceof HeadlessMenuSection)
                return !item.isEmpty();
            return item.visible !== false;
        });
    }

    _getTopMenu() {
        return this._parent ? this._parent._getTopMenu() : this;
    }

    _setParent(parent) {
        this._parent = parent;
    }

    _setOpenedSubMenu(submenu) {
        if (this._openedSubMenu && this._openedSubMenu !== submenu)
            this._openedSubMenu.close({ animate: false });
        this._openedSubMenu = submenu;
    }

    open() {
        if (this.isOpen || this.isEmpty())
            return false;
        this.isOpen = true;
        this.actor.visible = true;
        this.emit('open-state-changed', true);
        return true;
    }

    close() {
        if (!this.isOpen)
            return false;
        if (this._openedSubMenu?.isOpen)
            this._openedSubMenu.close();
        this.isOpen = false;
        this.actor.visible = false;
        this.emit('open-state-changed', false);
        return true;
    }

    toggle() {
        if (this.isOpen)
            this.close();
        else
            this.open();
    }

    setSourceAlignment() {}

    destroy() {
        this.close();
        this.removeAll();
        this._clearHandlers();
    }
}

class HeadlessMenuSection extends HeadlessMenuBase {
    constructor() {
        super();
        this.isOpen = true;
    }

    open() {
        this.emit('open-state-changed', true);
        return true;
    }

    close() {
        this.emit('open-state-changed', false);
        return true;
    }
}

class HeadlessBaseMenuItem extends HeadlessActor {
    constructor(props = {}) {
        super(props);
        this.actor = this;
    }
}

class HeadlessSeparatorMenuItem extends HeadlessBaseMenuItem {}

class HeadlessSubMenu extends HeadlessMenuBase {
    constructor(sourceItem) {
        super();
        this._sourceItem = sourceItem;
    }

    open() {
        if (this.isOpen || this.items.length === 0)
            return false;
        this.isOpen = true;
        this.actor.visible = true;
        this._getTopMenu()._setOpenedSubMenu(this);
        this.emit('open-state-changed', true);
        return true;
    }

    close() {
        if (!this.isOpen)
            return false;
        this.isOpen = false;
        this.actor.visible = false;
        if (this._getTopMenu()._openedSubMenu === this)
            this._getTopMenu()._setOpenedSubMenu(null);
        this.emit('open-state-changed', false);
        return true;
    }
}

class HeadlessSubMenuMenuItem extends HeadlessBaseMenuItem {
    constructor(title, wantIcon = false) {
        super({ reactive: true, can_focus: true });
        this.icon = wantIcon ? new HeadlessIcon({ style_class: 'popup-menu-icon' }) : null;
        this.label = new HeadlessLabel({ text: title });
        this.menu = new HeadlessSubMenu(this);
    }

    _setParent(parent) {
        this._parent = parent;
        this.menu._setParent(parent);
    }

    setSubmenuShown(open) {
        if (open)
            this.menu.open();
        else
            this.menu.close();
    }

    destroy() {
        this.menu.destroy();
        super.destroy();
    }
}

// ---------------------------------------------------------------------------
// Shared SystemMetricsIndicator behavior (used in both GNOME Shell & Headless)
// ---------------------------------------------------------------------------

class BaseSystemMetricsIndicatorLogic {
    _initMetricsIndicator(globalMenuOrOptions = null, maybeOptions = {}) {
        const { globalMenu, options } = parseConstructorArgs(globalMenuOrOptions, maybeOptions);
        this._globalMenu = globalMenu;
        this._options = options;
        this._destroyed = false;
        this._panelView = 'menu';
        this._placement = normalizePlacement(options.placement);
        this._maxSensors = clampMaxSensors(options.maxSensors, MAX_SELECTED_SENSORS);
        this._selectedSensorIds = normalizeIdList(options.selectedSensorIds);
        this._selectedSet = new Set(this._selectedSensorIds);

        this._onPopoverOpenChanged = typeof options.onPopoverOpenChanged === 'function' ? options.onPopoverOpenChanged : null;
        this._onTogglePin = typeof options.onTogglePin === 'function' ? options.onTogglePin : null;
        this._onRefresh = typeof options.onRefresh === 'function' ? options.onRefresh : null;
        this._onOpenPreferences = typeof options.onOpenPreferences === 'function' ? options.onOpenPreferences : null;
        this._appSystem = options.appSystem ?? null;

        this._segments = [];
        this._segmentSlots = [];
        this._lastReadings = [];
        this._catalogDescriptors = [];
        this._catalogReadings = [];
        this._lastGroups = [];
        this._hasCatalogData = false;
        this._catalogSignature = null;
        this._isPopoverOpen = false;
        this._expandedCategories = new Set();
        this._categoryEntries = [];
        this._rowById = new Map();
        this._feedbackTimeoutId = 0;
        this._feedbackText = '';
        this._emptyLabelText = '';
        this._menuOpenSignalId = 0;
        this._scrollSignalId = 0;
        this._destroySignalId = 0;
        this._footerSignalIds = [];

        this.add_style_class_name('fuhgawz-panel-button');
        this.add_style_class_name('fuhgawz-system-metrics-indicator');

        this._buildPill();
        this._buildMenuSkeleton();
        this._bindSignals();

        this.accessible_name = '';
        this._syncVisibility();
    }

    _uiCreateBox(props) {
        if (hasShellUI) {
            return new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                ...props,
            });
        }
        return new HeadlessActor(props);
    }

    _uiCreateLabel(props) {
        return hasShellUI ? new St.Label(props) : new HeadlessLabel(props);
    }

    _uiCreateIcon(props) {
        return hasShellUI ? new St.Icon(props) : new HeadlessIcon(props);
    }

    _uiCreateWidget(props) {
        return hasShellUI ? new St.Widget(props) : new HeadlessActor(props);
    }

    _uiCreateButton(props) {
        return hasShellUI ? new St.Button(props) : new HeadlessButton(props);
    }

    _uiCreateMenuSection() {
        return hasShellUI ? new PopupMenu.PopupMenuSection() : new HeadlessMenuSection();
    }

    _uiCreateBaseMenuItem(props) {
        return hasShellUI ? new PopupMenu.PopupBaseMenuItem(props) : new HeadlessBaseMenuItem(props);
    }

    _uiCreateSeparatorMenuItem() {
        return hasShellUI ? new PopupMenu.PopupSeparatorMenuItem() : new HeadlessSeparatorMenuItem();
    }

    _uiCreateSubMenuItem(title) {
        return hasShellUI
            ? new PopupMenu.PopupSubMenuMenuItem(title, true)
            : new HeadlessSubMenuMenuItem(title, true);
    }

    _alignCenter() {
        return Clutter?.ActorAlign?.CENTER ?? 2;
    }

    _alignEnd() {
        return Clutter?.ActorAlign?.END ?? 3;
    }

    _buildPill() {
        const center = this._alignCenter();
        this._box = this._uiCreateBox({
            style_class: 'panel-status-menu-box fuhgawz-menu-box',
            y_align: center,
        });

        this._pill = this._uiCreateBox({
            style_class: 'fuhgawz-metrics-pill',
            reactive: false,
            y_align: center,
        });

        for (let i = 0; i < MAX_CONFIGURABLE_SENSORS; i++) {
            let divider = null;
            if (i > 0) {
                divider = this._uiCreateWidget({
                    style_class: 'fuhgawz-metrics-divider',
                    reactive: false,
                    y_align: center,
                });
                divider.hide();
                divider.visible = false;
                this._pill.add_child(divider);
            }

            const segmentBox = this._uiCreateBox({
                style_class: 'fuhgawz-metrics-segment',
                reactive: false,
                y_align: center,
            });
            const labelWidget = this._uiCreateLabel({
                text: '',
                style_class: 'fuhgawz-metrics-label',
                reactive: false,
                y_align: center,
            });
            if (labelWidget.clutter_text && Pango?.EllipsizeMode?.END !== undefined)
                labelWidget.clutter_text.ellipsize = Pango.EllipsizeMode.END;

            const valueWidget = this._uiCreateLabel({
                text: '',
                style_class: 'fuhgawz-metrics-value',
                reactive: false,
                y_align: center,
            });

            segmentBox.add_child(labelWidget);
            segmentBox.add_child(valueWidget);
            segmentBox.hide();
            segmentBox.visible = false;
            this._pill.add_child(segmentBox);

            this._segmentSlots.push({
                box: segmentBox,
                label: labelWidget,
                value: valueWidget,
                divider,
            });
        }

        this._box.add_child(this._pill);
        this.add_child(this._box);
    }

    _buildMenuSkeleton() {
        if (!this.menu)
            return;

        if (this.menu.actor?.add_style_class_name)
            this.menu.actor.add_style_class_name('fuhgawz-metrics-popover');
        if ('_arrowAlignment' in this.menu)
            this.menu._arrowAlignment = this._placement === PLACEMENT_RIGHT_DOCK ? 0.5 : 0.0;

        const center = this._alignCenter();

        this._categoriesSection = this._uiCreateMenuSection();
        this.menu.addMenuItem(this._categoriesSection);
        this._renderEmptyPlaceholder('Reading sensors…');

        // Feedback toast row (hidden until min/max pin limit reached)
        this._feedbackItem = this._uiCreateBaseMenuItem({
            reactive: false,
            activate: false,
            can_focus: false,
            style_class: 'fuhgawz-metrics-feedback-item',
        });
        const feedbackBox = this._uiCreateBox({
            style_class: 'fuhgawz-metrics-feedback-box',
            x_expand: true,
            y_align: center,
        });
        const feedbackIcon = this._uiCreateIcon({
            icon_name: 'dialog-information-symbolic',
            style_class: 'fuhgawz-metrics-feedback-icon',
            y_align: center,
        });
        this._feedbackLabel = this._uiCreateLabel({
            text: '',
            style_class: 'fuhgawz-metrics-feedback-label',
            x_expand: true,
            y_align: center,
        });
        if (this._feedbackLabel.clutter_text) {
            this._feedbackLabel.clutter_text.line_wrap = true;
            if (Pango?.WrapMode?.WORD_CHAR !== undefined)
                this._feedbackLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        }
        feedbackBox.add_child(feedbackIcon);
        feedbackBox.add_child(this._feedbackLabel);
        this._feedbackItem.add_child(feedbackBox);
        this._feedbackItem.visible = false;
        this._feedbackItem.hide?.();
        this.menu.addMenuItem(this._feedbackItem);

        this.menu.addMenuItem(this._uiCreateSeparatorMenuItem());

        // Circular Quick Settings-style footer bar
        this._footerItem = this._uiCreateBaseMenuItem({
            reactive: false,
            activate: false,
            can_focus: false,
            style_class: 'fuhgawz-metrics-footer-item',
        });
        const footerBox = this._uiCreateBox({
            style_class: 'fuhgawz-metrics-footer',
            x_expand: true,
            x_align: center,
            y_align: center,
        });

        this._refreshButton = this._createCircleFooterButton(
            'view-refresh-symbolic',
            'Refresh sensors',
            () => this._handleRefreshClicked()
        );
        this._monitorButton = this._createCircleFooterButton(
            SYSTEM_MONITOR_ICON_NAME,
            'Open System Monitor',
            () => this._handleSystemMonitorClicked(),
            SYSTEM_MONITOR_FALLBACK_ICONS
        );
        this._prefsButton = this._createCircleFooterButton(
            'preferences-system-symbolic',
            'System Metrics Preferences',
            () => this._handlePreferencesClicked()
        );

        footerBox.add_child(this._refreshButton);
        footerBox.add_child(this._monitorButton);
        footerBox.add_child(this._prefsButton);
        this._footerItem.add_child(footerBox);
        this.menu.addMenuItem(this._footerItem);

        this._syncSystemMonitorButton();
    }

    _createCircleFooterButton(iconName, accessibleName, onClick, fallbackIconNames = []) {
        const gicon = createSymbolicGIcon(iconName, fallbackIconNames);
        const iconProps = gicon
            ? { gicon, style_class: 'fuhgawz-metrics-circle-icon' }
            : { icon_name: iconName, style_class: 'fuhgawz-metrics-circle-icon' };
        const icon = this._uiCreateIcon(iconProps);
        const btn = this._uiCreateButton({
            style_class: 'fuhgawz-metrics-circle-btn',
            child: icon,
            reactive: true,
            can_focus: true,
            track_hover: true,
            accessible_name: accessibleName,
            y_align: this._alignCenter(),
        });
        const sigId = btn.connect('clicked', () => {
            if (!this._destroyed)
                onClick();
        });
        this._footerSignalIds.push({ actor: btn, id: sigId });
        return btn;
    }

    _bindSignals() {
        if (this.menu && typeof this.menu.connect === 'function') {
            this._menuOpenSignalId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
                if (this._destroyed)
                    return;
                const open = Boolean(isOpen);
                this._isPopoverOpen = open;
                if (open) {
                    this._syncSystemMonitorButton();
                    this._syncPopoverContent(this._lastGroups);
                } else {
                    this._clearFeedback();
                }
                this._onPopoverOpenChanged?.(open);
            });
        }

        this._scrollSignalId = this.connect('scroll-event', (_actor, event) => {
            return this._handleScrollEvent(event);
        });

        this._destroySignalId = this.connect('destroy', () => {
            this._cleanup();
        });
    }

    _handleScrollEvent(event) {
        if (this._destroyed || this._placement !== PLACEMENT_LEFT_MODE)
            return Clutter ? Clutter.EVENT_PROPAGATE : false;
        return this._globalMenu?.handlePanelScroll?.(event) ?? (Clutter ? Clutter.EVENT_PROPAGATE : false);
    }

    setReadings(readings) {
        if (this._destroyed)
            return;
        const list = Array.isArray(readings) ? readings.slice() : [];
        if (this._placement === PLACEMENT_LEFT_MODE && this._panelView !== 'metrics') {
            this._lastReadings = [];
            this._applySegments([]);
            return;
        }
        this._lastReadings = list;
        this._applySegments(buildMetricPillSegments(list, this._maxSensors));
    }

    setCatalogReadings(descriptors, allReadings) {
        if (this._destroyed)
            return;
        this._catalogDescriptors = Array.isArray(descriptors) ? descriptors.slice() : [];
        this._catalogReadings = Array.isArray(allReadings) ? allReadings.slice() : [];
        this._hasCatalogData = true;
        this._lastGroups = groupSensorsByCategory(this._catalogDescriptors, this._catalogReadings);
        if (this._isPopoverOpen || this.menu?.isOpen)
            this._syncPopoverContent(this._lastGroups);
    }

    setPanelView(view) {
        if (this._destroyed)
            return;
        this._panelView = view;
        if (this._placement === PLACEMENT_LEFT_MODE && view !== 'metrics') {
            this.closePopover();
            this._lastReadings = [];
            this._applySegments([]);
            return;
        }
        this._syncVisibility();
    }

    setPlacement(placement) {
        if (this._destroyed)
            return;
        const next = normalizePlacement(placement);
        if (this._placement === next)
            return;
        this._placement = next;
        if (this.menu && '_arrowAlignment' in this.menu)
            this.menu._arrowAlignment = next === PLACEMENT_RIGHT_DOCK ? 0.5 : 0.0;
        if (next === PLACEMENT_LEFT_MODE && this._panelView !== 'metrics') {
            this.closePopover();
            this._lastReadings = [];
            this._applySegments([]);
            return;
        }
        this._syncVisibility();
    }

    setMaxSensors(max) {
        if (this._destroyed)
            return;
        this._maxSensors = clampMaxSensors(max, MAX_SELECTED_SENSORS);
        if (this._placement === PLACEMENT_RIGHT_DOCK || this._panelView === 'metrics')
            this._applySegments(buildMetricPillSegments(this._lastReadings, this._maxSensors));
    }

    setSelectedSensorIds(ids) {
        if (this._destroyed)
            return;
        this._selectedSensorIds = normalizeIdList(ids);
        this._selectedSet = new Set(this._selectedSensorIds);
        this._syncPinStates();
    }

    getSelectedSensorIds() {
        return this._selectedSensorIds.slice();
    }

    getMaxSensors() {
        return this._maxSensors;
    }

    getPlacement() {
        return this._placement;
    }

    getCatalogGroups() {
        return this._lastGroups.slice();
    }

    getCategoryItems() {
        return this._categoryEntries.slice();
    }

    closePopover() {
        if (this.menu?.isOpen) {
            try {
                this.menu.close();
            } catch (e) {}
        }
    }

    _applySegments(segments) {
        this._segments = segments;

        for (let i = 0; i < this._segmentSlots.length; i++) {
            const slot = this._segmentSlots[i];
            const seg = segments[i] || null;
            const nextLabel = seg ? seg.label : '';
            const nextValue = seg ? seg.valueText : '';

            if ((slot.label.get_text?.() ?? slot.label.text) !== nextLabel)
                slot.label.set_text(nextLabel);
            if ((slot.value.get_text?.() ?? slot.value.text) !== nextValue)
                slot.value.set_text(nextValue);

            const slotVisible = Boolean(seg);
            slot.box.visible = slotVisible;
            if (slotVisible)
                slot.box.show?.();
            else
                slot.box.hide?.();

            if (slot.divider) {
                slot.divider.visible = slotVisible;
                if (slotVisible)
                    slot.divider.show?.();
                else
                    slot.divider.hide?.();
            }
        }

        const summary = segments.map(s => s.text).join(' · ');
        this.accessible_name = summary;
        this._pill.accessible_name = summary;
        this._syncVisibility();
    }

    _syncVisibility() {
        const isModeActive = this._placement === PLACEMENT_RIGHT_DOCK || this._panelView === 'metrics';
        const shouldShow = isModeActive && this._segments.length > 0;

        this._pill.visible = shouldShow;
        if (shouldShow)
            this._pill.show?.();
        else
            this._pill.hide?.();

        if (this.container && this.container !== this) {
            this.container.visible = shouldShow;
            if (shouldShow)
                this.container.show?.();
            else
                this.container.hide?.();
        }

        this.visible = shouldShow;
        if (shouldShow)
            this.show?.();
        else
            this.hide?.();
    }

    _clearCategoriesSection() {
        for (const entry of this._categoryEntries) {
            if (entry.openStateSignalId && entry.menu) {
                try { entry.menu.disconnect(entry.openStateSignalId); } catch (e) {}
                entry.openStateSignalId = 0;
            }
            if (entry.menu?.isOpen) {
                try { entry.menu.close({ animate: false }); } catch (e) {}
            }
            for (const row of entry.rows) {
                if (row.pinSignalId && row.pinButton) {
                    try { row.pinButton.disconnect(row.pinSignalId); } catch (e) {}
                    row.pinSignalId = 0;
                }
            }
        }
        this._categoryEntries = [];
        this._rowById.clear();
        this._categoriesSection?.removeAll?.();
    }

    _renderEmptyPlaceholder(message) {
        this._clearCategoriesSection();
        this._emptyLabelText = message;
        const placeholder = this._uiCreateBaseMenuItem({
            reactive: false,
            activate: false,
            can_focus: false,
            style_class: 'fuhgawz-metrics-empty-row',
        });
        const label = this._uiCreateLabel({
            text: message,
            style_class: 'fuhgawz-metrics-empty-label',
            x_expand: true,
            y_align: this._alignCenter(),
        });
        placeholder.add_child(label);
        this._categoriesSection?.addMenuItem(placeholder);
    }

    _computeCatalogSignature(groups) {
        if (!groups || groups.length === 0)
            return this._hasCatalogData ? '__empty__' : '__loading__';
        return groups.map(g => `${g.id}:${g.items.map(item => item.id).join(',')}`).join('|');
    }

    _syncPopoverContent(groups) {
        if (!this._categoriesSection)
            return;

        if (!groups || groups.length === 0) {
            const sig = this._hasCatalogData ? '__empty__' : '__loading__';
            if (this._catalogSignature !== sig) {
                this._catalogSignature = sig;
                this._renderEmptyPlaceholder(
                    this._hasCatalogData ? 'No readable system sensors found' : 'Reading sensors…'
                );
            }
            return;
        }

        const nextSignature = this._computeCatalogSignature(groups);
        if (nextSignature === this._catalogSignature && this._categoryEntries.length === groups.length) {
            this._updateCategoriesInPlace(groups);
            return;
        }

        this._catalogSignature = nextSignature;
        this._rebuildCategories(groups);
    }

    _rebuildCategories(groups) {
        this._clearCategoriesSection();
        this._emptyLabelText = '';

        const center = this._alignCenter();
        const end = this._alignEnd();

        for (const group of groups) {
            const subItem = this._uiCreateSubMenuItem(group.title);
            subItem.add_style_class_name?.('fuhgawz-metrics-popover-cat');
            if (subItem.icon) {
                const gicon = createSymbolicGIcon(group.iconName, group.fallbackIconNames);
                if (gicon)
                    subItem.icon.gicon = gicon;
                else
                    subItem.icon.icon_name = group.iconName;
            }

            const summaryLabel = this._uiCreateLabel({
                text: group.summaryText,
                style_class: 'fuhgawz-metrics-value fuhgawz-metrics-cat-summary',
                y_align: center,
                x_align: end,
            });
            if (hasShellUI) {
                if (subItem._triangleBin && typeof subItem.insert_child_below === 'function')
                    subItem.insert_child_below(summaryLabel, subItem._triangleBin);
                else
                    subItem.add_child(summaryLabel);
            } else {
                subItem.add_child(summaryLabel);
            }

            const rows = [];
            for (const item of group.items) {
                const rowItem = this._uiCreateBaseMenuItem({
                    reactive: false,
                    activate: false,
                    can_focus: false,
                    style_class: 'fuhgawz-metrics-sensor-row',
                });
                const labelWidget = this._uiCreateLabel({
                    text: item.label,
                    style_class: 'fuhgawz-metrics-row-label',
                    x_expand: true,
                    y_align: center,
                });
                if (labelWidget.clutter_text && Pango?.EllipsizeMode?.END !== undefined)
                    labelWidget.clutter_text.ellipsize = Pango.EllipsizeMode.END;

                const valueLabel = this._uiCreateLabel({
                    text: item.valueText,
                    style_class: 'fuhgawz-metrics-value fuhgawz-metrics-row-value',
                    y_align: center,
                    x_align: end,
                });

                const pinIcon = this._uiCreateIcon({
                    icon_name: 'view-pin-symbolic',
                    style_class: 'fuhgawz-metrics-pin-icon',
                });
                const pinButton = this._uiCreateButton({
                    style_class: 'fuhgawz-metrics-pin-btn',
                    child: pinIcon,
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                    y_align: center,
                });
                const pinSignalId = pinButton.connect('clicked', () => {
                    if (!this._destroyed)
                        this._handlePinClicked(item.id);
                });

                rowItem.add_child(labelWidget);
                rowItem.add_child(valueLabel);
                rowItem.add_child(pinButton);
                subItem.menu.addMenuItem(rowItem);

                const rowEntry = {
                    id: item.id,
                    label: item.label,
                    rowItem,
                    labelWidget,
                    valueLabel,
                    pinButton,
                    pinSignalId,
                };
                rows.push(rowEntry);
                this._rowById.set(item.id, rowEntry);
            }

            const openStateSignalId = subItem.menu.connect('open-state-changed', (_menu, isOpen) => {
                if (this._destroyed)
                    return;
                if (isOpen)
                    this._expandedCategories.add(group.id);
                else
                    this._expandedCategories.delete(group.id);
            });

            this._categoriesSection.addMenuItem(subItem);

            const entry = {
                id: group.id,
                subItem,
                menu: subItem.menu,
                summaryLabel,
                rows,
                openStateSignalId,
            };
            this._categoryEntries.push(entry);

            if (this._expandedCategories.has(group.id)) {
                try {
                    subItem.menu.open({ animate: false });
                } catch (e) {}
            }
        }

        this._syncPinStates();
    }

    _updateCategoriesInPlace(groups) {
        for (let i = 0; i < groups.length; i++) {
            const group = groups[i];
            const entry = this._categoryEntries[i];
            if (!entry || entry.id !== group.id) {
                this._rebuildCategories(groups);
                return;
            }

            if ((entry.summaryLabel.get_text?.() ?? entry.summaryLabel.text) !== group.summaryText)
                entry.summaryLabel.set_text(group.summaryText);

            for (let j = 0; j < group.items.length; j++) {
                const item = group.items[j];
                const row = entry.rows[j];
                if (!row || row.id !== item.id) {
                    this._rebuildCategories(groups);
                    return;
                }
                if ((row.labelWidget.get_text?.() ?? row.labelWidget.text) !== item.label)
                    row.labelWidget.set_text(item.label);
                if ((row.valueLabel.get_text?.() ?? row.valueLabel.text) !== item.valueText)
                    row.valueLabel.set_text(item.valueText);
            }
        }
        this._syncPinStates();
    }

    _syncPinStates() {
        for (const row of this._rowById.values()) {
            const isPinned = this._selectedSet.has(row.id);
            if (isPinned) {
                row.pinButton.add_style_class_name?.('pinned');
                row.pinButton.accessible_name = `Unpin ${row.label}`;
            } else {
                row.pinButton.remove_style_class_name?.('pinned');
                row.pinButton.accessible_name = `Pin ${row.label}`;
            }
        }
    }

    _handlePinClicked(sensorId) {
        let result = null;
        if (this._onTogglePin) {
            result = this._onTogglePin(sensorId);
        } else {
            result = togglePinnedSensor(this._selectedSensorIds, sensorId, this._maxSensors);
            if (result.changed)
                this.setSelectedSensorIds(result.ids);
        }

        if (!result || typeof result !== 'object')
            return;

        if (result.changed && Array.isArray(result.ids)) {
            this.setSelectedSensorIds(result.ids);
            this._clearFeedback();
            return;
        }

        if (result.changed === false) {
            if (result.reason === 'max-reached')
                this._showFeedback(`Maximum ${this._maxSensors} pinned sensors reached`);
            else if (result.reason === 'min-reached')
                this._showFeedback('At least 1 sensor must remain pinned');
        }
    }

    _showFeedback(message) {
        if (this._destroyed || !message)
            return;
        if (this._feedbackTimeoutId) {
            GLib.source_remove(this._feedbackTimeoutId);
            this._feedbackTimeoutId = 0;
        }
        this._feedbackText = String(message);
        this._feedbackLabel?.set_text?.(this._feedbackText);
        if (this._feedbackItem) {
            this._feedbackItem.visible = true;
            this._feedbackItem.show?.();
        }
        this._feedbackTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FEEDBACK_TIMEOUT_MS, () => {
            this._feedbackTimeoutId = 0;
            if (!this._destroyed)
                this._clearFeedback();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearFeedback() {
        if (this._feedbackTimeoutId) {
            GLib.source_remove(this._feedbackTimeoutId);
            this._feedbackTimeoutId = 0;
        }
        this._feedbackText = '';
        this._feedbackLabel?.set_text?.('');
        if (this._feedbackItem) {
            this._feedbackItem.visible = false;
            this._feedbackItem.hide?.();
        }
    }

    _getAppSystem() {
        return this._appSystem ?? Shell?.AppSystem?.get_default?.() ?? null;
    }

    _syncSystemMonitorButton() {
        if (!this._monitorButton)
            return;
        const app = resolveSystemMonitorApp(this._getAppSystem());
        if (app) {
            this._monitorButton.reactive = true;
            this._monitorButton.can_focus = true;
            this._monitorButton.opacity = 255;
            this._monitorButton.remove_style_class_name?.('disabled');
            const appName = typeof app.get_name === 'function' ? app.get_name() : null;
            this._monitorButton.accessible_name = appName ? `Open ${appName}` : 'Open System Monitor';
        } else {
            this._monitorButton.reactive = false;
            this._monitorButton.can_focus = false;
            this._monitorButton.opacity = 110;
            this._monitorButton.add_style_class_name?.('disabled');
            this._monitorButton.accessible_name = 'System Monitor not installed';
        }
    }

    _handleRefreshClicked() {
        this._onRefresh?.();
    }

    _handleSystemMonitorClicked() {
        const app = resolveSystemMonitorApp(this._getAppSystem());
        if (!app) {
            this._syncSystemMonitorButton();
            return;
        }
        this.closePopover();
        try {
            app.activate();
        } catch (e) {}
    }

    _handlePreferencesClicked() {
        this.closePopover();
        this._onOpenPreferences?.();
    }

    _cleanup() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        if (this._feedbackTimeoutId) {
            GLib.source_remove(this._feedbackTimeoutId);
            this._feedbackTimeoutId = 0;
        }

        const wasOpen = this._isPopoverOpen;
        this._isPopoverOpen = false;
        const onOpenChanged = this._onPopoverOpenChanged;

        if (this._menuOpenSignalId && this.menu) {
            try { this.menu.disconnect(this._menuOpenSignalId); } catch (e) {}
            this._menuOpenSignalId = 0;
        }

        if (this._scrollSignalId) {
            try { this.disconnect(this._scrollSignalId); } catch (e) {}
            this._scrollSignalId = 0;
        }

        if (this._destroySignalId) {
            try { this.disconnect(this._destroySignalId); } catch (e) {}
            this._destroySignalId = 0;
        }

        for (const sig of this._footerSignalIds) {
            if (sig.id && sig.actor) {
                try { sig.actor.disconnect(sig.id); } catch (e) {}
            }
        }
        this._footerSignalIds = [];

        this._clearCategoriesSection();

        this._onPopoverOpenChanged = null;
        this._onTogglePin = null;
        this._onRefresh = null;
        this._onOpenPreferences = null;
        this._globalMenu = null;
        this._appSystem = null;
        this._lastReadings = [];
        this._catalogDescriptors = [];
        this._catalogReadings = [];
        this._lastGroups = [];
        this._segmentSlots = [];
        this._segments = [];
        this._expandedCategories.clear();

        if (wasOpen && typeof onOpenChanged === 'function') {
            try { onOpenChanged(false); } catch (e) {}
        }
    }
}

let SystemMetricsIndicatorClass;

if (hasShellUI) {
    SystemMetricsIndicatorClass = GObject.registerClass(
        { GTypeName: 'FUHGlobeSystemMetricsIndicator' },
        class SystemMetricsIndicator extends PanelMenu.Button {
            _init(globalMenuOrOptions = null, maybeOptions = {}) {
                const { options } = parseConstructorArgs(globalMenuOrOptions, maybeOptions);
                const alignment = normalizePlacement(options.placement) === PLACEMENT_RIGHT_DOCK ? 0.5 : 0.0;
                super._init(alignment, 'FUHGlobeSystemMetricsIndicator', false);
                this._initMetricsIndicator(globalMenuOrOptions, maybeOptions);
            }

            destroy() {
                if (this._destroyed)
                    return;
                this._cleanup();
                super.destroy();
            }
        }
    );
} else {
    SystemMetricsIndicatorClass = class SystemMetricsIndicator extends HeadlessActor {
        constructor(globalMenuOrOptions = null, maybeOptions = {}) {
            super({
                style_class: 'panel-button',
                reactive: true,
                can_focus: true,
                track_hover: true,
            });
            this.container = new HeadlessActor({ style_class: 'panel-button-container' });
            this.menu = new HeadlessMenuBase();
            this._initMetricsIndicator(globalMenuOrOptions, maybeOptions);
        }

        emitScrollEvent(event) {
            return this.emit('scroll-event', event);
        }

        destroy() {
            if (this._destroyed)
                return;
            this._cleanup();
            if (this.menu) {
                try { this.menu.destroy(); } catch (e) {}
            }
            super.destroy();
        }
    };
}

const protoDescriptors = Object.getOwnPropertyDescriptors(BaseSystemMetricsIndicatorLogic.prototype);
for (const [name, descriptor] of Object.entries(protoDescriptors)) {
    if (name !== 'constructor')
        Object.defineProperty(SystemMetricsIndicatorClass.prototype, name, descriptor);
}

export const SystemMetricsIndicator = SystemMetricsIndicatorClass;
