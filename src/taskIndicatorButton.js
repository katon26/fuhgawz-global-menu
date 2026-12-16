// SPDX-License-Identifier: GPL-3.0-or-later
// src/taskIndicatorButton.js - Panel UI Controller & Dropdown for FUHGAWZ Global Menu Live Task Indicator

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import { TaskProgressBar } from './taskProgressBar.js';
import { MediaFloatingCard } from './mediaFloatingCard.js';
import { playerTitle } from './mediaManager.js';
import { PANEL_MODES } from './panelModes.js';

export const MARQUEE_MAX_CHARS = 28;
export const MARQUEE_STEP_MS = 250;
export const MARQUEE_PAUSE_MS = 2000;
export const MARQUEE_DELIMITER = '   •   ';
/** CSS max-width of the media label (stylesheet.css: .fuhgawz-media-indicator-label). */
const MEDIA_LABEL_MAX_WIDTH = 300;

export const CARD_DWELL_MS = 350;
export const LEAVE_GRACE_MS = 120;
export const DEFAULT_REVEAL_MS = 180;
export const ITEM_STAGGER_MS = 24;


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

let PopupMenu = null;
try {
    PopupMenu = await import('resource:///org/gnome/shell/ui/popupMenu.js');
} catch (e) {
    PopupMenu = null;
}

let Main = null;
try {
    Main = await import('resource:///org/gnome/shell/ui/main.js');
} catch (e) {
    Main = null;
}

let PanelMenu = null;
try {
    PanelMenu = await import('resource:///org/gnome/shell/ui/panelMenu.js');
} catch (e) {
    PanelMenu = null;
}

let Shell = null;
try {
    const mod = await import('gi://Shell');
    Shell = mod.default ?? mod;
} catch (e) {
    Shell = null;
}

const hasClutterContext = typeof global !== 'undefined' && Boolean(global.stage);
const hasStWidget = Boolean(St?.Widget && hasClutterContext);

let cairo = null;
try {
    const mod = await import('gi://cairo');
    cairo = mod.default ?? mod;
} catch (e) {
    cairo = null;
}

export function formatTrackTime(ms) {
    if (!ms || isNaN(ms) || ms < 0) return '0:00';
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function roundedPill(cr, x, y, width, height, radius) {
    if (width <= 0 || height <= 0)
        return;
    const r = Math.min(radius, width / 2, height / 2);
    cr.newSubPath();
    cr.arc(x + width - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + width - r, y + height - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + height - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
    cr.closePath();
}

let MiniWaveWidget = null;
if (St?.DrawingArea && hasClutterContext) {
    MiniWaveWidget = GObject.registerClass(
        class MiniWaveWidget extends St.DrawingArea {
            _init() {
                super._init({
                    style_class: 'fuhgawz-media-wave',
                    width: 46,
                    height: 12,
                    reactive: false,
                });
                this._phase = 0;
                this._animTimerId = 0;
                this._playing = false;
                this.connect('repaint', () => this._paint());
            }

            setPlaying(playing) {
                const next = Boolean(playing);
                if (this._playing === next && (this._animTimerId || !next))
                    return;
                this._playing = next;
                if (this._playing) {
                    if (!this._animTimerId) {
                        this._animTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
                            if (!this._playing || !this.visible) {
                                this._animTimerId = 0;
                                return GLib.SOURCE_REMOVE;
                            }
                            this._phase += 0.15;
                            this.queue_repaint();
                            return GLib.SOURCE_CONTINUE;
                        });
                    }
                } else {
                    if (this._animTimerId) {
                        GLib.source_remove(this._animTimerId);
                        this._animTimerId = 0;
                    }
                    this.queue_repaint();
                }
            }

            _paint() {
                if (!cairo) return;
                const cr = this.get_context();
                try {
                    const [w, h] = this.get_surface_size();
                    if (w <= 0 || h <= 0) return;
                    cr.save();
                    cr.setOperator(cairo.Operator.CLEAR);
                    cr.paint();
                    cr.restore();

                    const scale = Math.max(1, h / 12);
                    const baseHeights = [12, 7, 10, 5, 9, 4].map(val => val * scale);
                    const barWidth = 3 * scale;
                    const gap = 3 * scale;
                    const radius = 1.5 * scale;

                    let r = 98 / 255, g = 160 / 255, b = 234 / 255;
                    if (typeof this.get_theme_node === 'function') {
                        try {
                            const color = this.get_theme_node()?.get_foreground_color?.();
                            if (color) {
                                r = (color.red ?? 98) / 255;
                                g = (color.green ?? 160) / 255;
                                b = (color.blue ?? 234) / 255;
                            }
                        } catch (e) {}
                    }
                    cr.setSourceRGBA(r, g, b, 0.95);

                    for (let i = 0; i < 6; i++) {
                        const x = i * (barWidth + gap);
                        let barH = baseHeights[i];
                        if (this._playing) {
                            const pulse = 0.65 + 0.35 * Math.sin(this._phase + i * 0.73);
                            barH = Math.max(3 * scale, Math.min(12 * scale, barH * pulse));
                        }
                        const y = (h - barH) / 2;
                        roundedPill(cr, x, y, barWidth, barH, radius);
                        cr.fill();
                    }
                } finally {
                    cr.$dispose();
                }
            }

            destroy() {
                if (this._animTimerId) {
                    GLib.source_remove(this._animTimerId);
                    this._animTimerId = 0;
                }
                super.destroy();
            }
        }
    );
} else {
    MiniWaveWidget = class MiniWaveWidget {
        constructor() {
            this.width = 46;
            this.height = 12;
            this.visible = true;
            this.playing = false;
        }
        show() { this.visible = true; }
        hide() { this.visible = false; }
        setPlaying(p) { this.playing = Boolean(p); }
        destroy() {}
    };
}

/**
 * Formats a timestamp into human-readable relative time (e.g. '2m ago').
 *
 * @param {number} timestamp
 * @returns {string}
 */
export function formatRelativeTime(timestamp) {
    if (!timestamp) return '';
    const now = Date.now();
    const timeMs = timestamp < 1e11 ? timestamp * 1000 : timestamp;
    const diffSec = Math.max(0, Math.floor((now - timeMs) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays}d ago`;
}

/**
 * Fallback lightweight PopupMenu structure for headless testing.
 */
class FallbackPopupMenu {
    constructor() {
        this.items = [];
        this.isOpen = false;
        this._handlers = new Map();
        this._actorHandlers = new Map();
        this._nextId = 1;
        this.actor = {
            show: () => {
                this.isOpen = true;
                this.actor.visible = true;
                this._emit('open-state-changed', true);
            },
            hide: () => {
                this.isOpen = false;
                this.actor.visible = false;
                this._emit('open-state-changed', false);
            },
            connect: (sig, handler) => {
                if (!this._actorHandlers.has(sig)) this._actorHandlers.set(sig, []);
                const id = this._nextId++;
                this._actorHandlers.get(sig).push({ id, handler });
                return id;
            },
            disconnect: (id) => {
                for (const list of this._actorHandlers.values()) {
                    const idx = list.findIndex(h => h.id === id);
                    if (idx >= 0) {
                        list.splice(idx, 1);
                        return;
                    }
                }
            },
            emit: (sig, ...args) => {
                const list = (this._actorHandlers.get(sig) || []).slice();
                for (const { handler } of list) {
                    try { handler(this.actor, ...args); } catch (e) {}
                }
            },
            visible: false,
            opacity: 255,
            ease: (params) => {
                if (params && params.opacity !== undefined) {
                    this.actor.opacity = params.opacity;
                }
                if (typeof params?.onComplete === 'function') {
                    params.onComplete();
                }
            },
        };
    }

    connect(sig, handler) {
        if (!this._handlers.has(sig)) this._handlers.set(sig, []);
        const id = this._nextId++;
        this._handlers.get(sig).push({ id, handler });
        return id;
    }

    disconnect(id) {
        for (const list of this._handlers.values()) {
            const idx = list.findIndex(h => h.id === id);
            if (idx >= 0) {
                list.splice(idx, 1);
                return;
            }
        }
    }

    _emit(sig, ...args) {
        const list = (this._handlers.get(sig) || []).slice();
        for (const { handler } of list) {
            try { handler(this, ...args); } catch (e) {}
        }
    }

    emit(sig, ...args) {
        this._emit(sig, ...args);
    }

    addMenuItem(item) {
        this.items.push(item);
    }

    removeAll() {
        this.items = [];
    }

    isEmpty() {
        return this.items.length === 0;
    }

    open() {
        this.isOpen = true;
        this.actor.visible = true;
        this._emit('open-state-changed', true);
    }

    close() {
        this.isOpen = false;
        this.actor.visible = false;
        this._emit('open-state-changed', false);
    }

    toggle() {
        if (this.isOpen) {
            this.close();
        } else {
            this.open();
        }
    }

    destroy() {
        this.removeAll();
        this.isOpen = false;
        this._handlers.clear();
    }
}

/**
 * Core business logic implementation for TaskIndicatorButton.
 */
class BaseIndicatorLogic {
    _initIndicator(settings = null, taskManager = null, options = {}) {
        this._settings = settings;
        this._taskManager = taskManager;
        this._options = options;
        this._mediaChipUsesButton ??= Boolean(
            this._mediaChip &&
            typeof this._mediaChip.set_child === 'function' &&
            typeof this._mediaChip.connect === 'function'
        );

        this._mode = 'compact';
        this._placement = 'unified';
        this._configuredPlacement = 'unified';
        this._placementApplied = false;
        this._enabled = true;
        this._activeTask = null;
        this._isExpanded = false;
        this._isCompleted = false;
        this._isDropdownOpen = false;
        this._labelText = '';
        this._expandedText = '';
        this._appLabel = this._options?.appLabel || '';
        this._lastCopiedPath = null;
        this._autoHideTimerId = 0;
        this._cardDwellTimerId = 0;
        this._leaveGraceTimerId = 0;
        this._activityDotTimerId = 0;
        this._activityDotDimmed = false;
        this._staggerTimerIds = [];
        this._isPinned = false;
        this._hideNaturalWidth = 0;
        this._menuKeyId = 0;
        this._interfaceSettings = options.interfaceSettings ?? null;
        this._interfaceSettingsSignalId = 0;
        this._bindInterfaceSettings();
        this._cardDwellMs = options.cardDwellMs ?? CARD_DWELL_MS;
        this._leaveGraceMs = (options.leaveGraceMs !== undefined) ? options.leaveGraceMs : (this._settings ? LEAVE_GRACE_MS : 0);
        this._destroyed = false;
        this._mediaManager = options.mediaManager ?? null;
        this._mediaCard = options.mediaCard ?? null;
        this._mediaTrack = this._mediaManager?.getActiveTrack?.() ?? null;
        this._mediaPlaybackStatus = this._mediaManager?.getPlaybackStatus?.() ?? 'Stopped';
        this._isMediaDisplay = false;
        this._suppressMediaFocusCard = false;
        this._mediaSignalIds = [];
        this._marqueeTimerId = 0;
        this._marqueeIndex = 0;
        this._marqueeFullText = '';
        this._marqueeActiveText = null;
        this._marqueeMaxChars = options.marqueeMaxChars ?? MARQUEE_MAX_CHARS;
        this._marqueeWidthPinned = false;
        this._customMenuIdleHide = undefined;
        this._isPointerInZone = false;
        this._menuZoneBounds = null;
        this._menuZoneMotionSignalId = 0;
        this._panelView = 'menu';
        this._panelViewManaged = false;
        this._panelModeBehavior = 'strict';
        this._isEmptyModePlaceholder = false;
        this._openIdlePopoverMode = null;
        this._registeredStatusAreaPanel = null;
        this._menuZonePresentation = 'full';
        this._isHidden = false;
        this._isCompressed = false;
        this._chipWidthPinned = false;
        this._floatingCardActor = options.floatingCardActor ?? null;
        this._customChipActor = null;
        this._customHideEnabled = undefined;
        this._customHideReturn = undefined;
        this._menuActionInProgress = false;
        this.clip_to_allocation = true;
        if (this._box) this._box.clip_to_allocation = true;

        this._tmSignalIds = [];
        this._tmRecentClearedSignalId = 0;
        this._settingsSignalIds = [];
        this._menuOpenStateId = 0;
        this._appMenuSignalIds = [];
        this._mediaRecentSignalId = 0;
        this._origMenuToggle = null;
        this._origAppMenuToggle = null;
        this._childClickInProgress = false;

        // Progress bar child
        this._progressBar = new TaskProgressBar();

        // Dropdown menu setup
        if (!this.menu) {
            if (PopupMenu?.PopupMenu && Main?.uiGroup) {
                try {
                    const sourceActor = this._actionButton || this;
                    this.menu = new PopupMenu.PopupMenu(sourceActor, 0.0, St?.Side?.TOP ?? 0);
                    if (typeof Main.uiGroup.add_child === 'function') {
                        Main.uiGroup.add_child(this.menu.actor);
                    } else if (typeof Main.uiGroup.add_actor === 'function') {
                        Main.uiGroup.add_actor(this.menu.actor);
                    }
                    this.menu.actor.hide();
                } catch (e) {
                    this.menu = new FallbackPopupMenu();
                }
            } else {
                this.menu = new FallbackPopupMenu();
            }
        }

        if (this.menu && !this._menuOpenStateId && typeof this.menu.connect === 'function') {
            this._menuOpenStateId = this.menu.connect('open-state-changed', (m, isOpen) => {
                this._isDropdownOpen = isOpen;
                if (!isOpen) {
                    this._openIdlePopoverMode = null;
                    this._isPinned = false;
                    this._clearStaggerTimers();
                    if (this._menuKeyId && this.menu?.actor && typeof this.menu.actor.disconnect === 'function') {
                        try { this.menu.actor.disconnect(this._menuKeyId); } catch (e) {}
                        this._menuKeyId = 0;
                    }
                    if (this._mode === 'hover' && !this._isPointerOverIndicator()) {
                        this._setChipCompressed(false);
                        this._pinChipWidth(false);
                        this.setExpanded(false);
                    }
                    if (!this.menu?.actor?.visible) {
                        this.menu?.removeAll?.();
                    }
                }
                this._updateUiComponents();
                if (typeof this.emit === 'function') {
                    this.emit('dropdown-toggled', isOpen);
                }
            });
        }

        if (this.menu && !this._origMenuToggle && typeof this.menu.toggle === 'function') {
            this._origMenuToggle = this.menu.toggle;
            this.menu.toggle = () => {
                this._handleMenuToggle();
            };
        }

        // Initialize settings
        if (this._settings) {
            try {
                this._enabled = this._settings.get_boolean('enable-task-indicator');
            } catch (e) {
                this._enabled = true;
            }

            try {
                const settingMode = this._settings.get_string('task-indicator-mode');
                if (settingMode && ['compact', 'hover', 'slider'].includes(settingMode)) {
                    this._mode = settingMode;
                }
            } catch (e) {}

            try {
                const schema = this._settings.settings_schema;
                if (!schema || typeof schema.has_key !== 'function' || schema.has_key('panel-mode-behavior')) {
                    const settingBehavior = this._settings.get_string('panel-mode-behavior');
                    if (settingBehavior && ['strict', 'hybrid'].includes(settingBehavior)) {
                        this._panelModeBehavior = settingBehavior;
                    }
                }
            } catch (e) {}

            try {
                const settingPlacement = this._settings.get_string('task-indicator-placement');
                if (settingPlacement && ['unified', 'standalone'].includes(settingPlacement)) {
                    this._placement = settingPlacement;
                    this._configuredPlacement = settingPlacement;
                }
            } catch (e) {}

            try {
                const sModeId = this._settings.connect('changed::task-indicator-mode', () => {
                    if (this._destroyed) return;
                    const newMode = this._settings.get_string('task-indicator-mode');
                    this.setMode(newMode);
                });
                const sPlacementId = this._settings.connect('changed::task-indicator-placement', () => {
                    if (this._destroyed) return;
                    const newPlacement = this._settings.get_string('task-indicator-placement');
                    this.setPlacement(newPlacement);
                });
                const sEnableId = this._settings.connect('changed::enable-task-indicator', () => {
                    if (this._destroyed) return;
                    this._enabled = this._settings.get_boolean('enable-task-indicator');
                    this._refreshMediaIndicator();
                });
                this._settingsSignalIds.push(sModeId, sPlacementId, sEnableId);
                try {
                    const schema = this._settings.settings_schema;
                    if (!schema || typeof schema.has_key !== 'function' || schema.has_key('panel-mode-behavior')) {
                        const sBehaviorId = this._settings.connect('changed::panel-mode-behavior', () => {
                            if (this._destroyed) return;
                            const nextBehavior = this._settings.get_string('panel-mode-behavior');
                            this.setPanelModeBehavior(nextBehavior);
                        });
                        this._settingsSignalIds.push(sBehaviorId);
                    }
                } catch (e) {}
            } catch (e) {}

            for (const key of ['enable-media-indicator', 'media-persistent-idle', 'media-hover-popover', 'media-chip-appearance']) {
                try {
                    const id = this._settings.connect(`changed::${key}`, () => {
                        if (this._destroyed)
                            return;
                        if (key === 'media-hover-popover' && !this._readMediaSetting(key, true))
                            this._hideMediaCard();
                        else
                            this._refreshMediaIndicator();
                    });
                    this._settingsSignalIds.push(id);
                } catch (e) {}
            }

            for (const key of ['task-indicator-reveal', 'task-indicator-reveal-ms', 'task-indicator-reduced-motion', 'menu-hide-when-idle', 'indicator-hide-on-hover', 'indicator-hide-return']) {
                try {
                    const id = this._settings.connect(`changed::${key}`, () => {
                        if (this._destroyed)
                            return;
                        if (key === 'indicator-hide-on-hover') {
                            if (this._isPointerInZone && this.hasLiveIndicator() &&
                                this._menuZonePresentation !== 'full') {
                                this._menuZonePresentation = this._hideEnabled ? 'hidden' : 'compact';
                                this._applyMenuZonePresentation();
                            } else if (!this._hideEnabled && this._isHidden) {
                                this.hideChipIn();
                            }
                        }
                        if (key === 'menu-hide-when-idle') {
                            // Turning idle hide off must show the menu now, not on
                            // the next hover: the user asked to see it.
                            this._syncMenuZone();
                        }
                        this._updateUiComponents();
                    });
                    this._settingsSignalIds.push(id);
                } catch (e) {}
            }
        }

        this._initMediaIntegration();

        // Connect to TaskManager
        if (this._taskManager) {
            try {
                const aId = this._taskManager.connect('task-added', (tm, task) => {
                    if (this._destroyed) return;
                    this._onTaskAdded(task);
                });
                const uId = this._taskManager.connect('task-updated', (tm, task) => {
                    if (this._destroyed) return;
                    this._onTaskUpdated(task);
                });
                const cId = this._taskManager.connect('task-completed', (tm, task) => {
                    if (this._destroyed) return;
                    this._onTaskCompleted(task);
                });
                const rId = this._taskManager.connect('task-removed', (tm, taskId) => {
                    if (this._destroyed) return;
                    this._onTaskRemoved(taskId);
                });

                this._tmSignalIds.push(aId, uId, cId, rId);

                try {
                    const rtClearedId = this._taskManager.connect('recent-tasks-cleared', () => {
                        if (this._destroyed) return;
                        if (this._isDropdownOpen && this._openIdlePopoverMode === 'tasks' && this.getIdlePopoverMode() === 'tasks') {
                            this._buildDropdownMenu();
                        }
                    });
                    if (rtClearedId) this._tmRecentClearedSignalId = rtClearedId;
                } catch (e) {}

                // Ingest active task if already present
                const initialTasks = this._taskManager.getAllActiveTasks?.() ?? [];
                if (initialTasks.length > 0) {
                    this.updateTask(initialTasks[0]);
                } else if (typeof this.hide === 'function') {
                    this.hide();
                }
            } catch (e) {}
        } else if (typeof this.hide === 'function') {
            this.hide();
        }

        this._updateUiComponents();
        this._syncVisibility();
    }

    _readMediaSetting(key, fallback = true) {
        try {
            return this._settings?.get_boolean(key) ?? fallback;
        } catch (error) {
            return fallback;
        }
    }

    _initMediaIntegration() {
        const manager = this._mediaManager;
        if (!manager)
            return;

        try {
            this._mediaSignalIds.push(manager.connect('track-changed', (_manager, track) => {
                if (this._destroyed) return;
                const isSeeking = manager.isSeeking?.() || this._mediaCard?._waveArea?._dragging || this._mediaCard?.isOpen?.();
                if (isSeeking && !track && (this._mediaTrack || this._mediaCard?._trackInfo)) {
                    // Retain track while seek/drag or open card is in flight
                } else {
                    this._mediaTrack = track ?? manager.getActiveTrack?.() ?? null;
                }
                this._mediaPlaybackStatus = manager.getPlaybackStatus?.() ?? this._mediaPlaybackStatus;
                this._mediaCard?.updateState?.(this._mediaTrack, this._mediaPlaybackStatus);
                if (this._isHidden) {
                    this.hideChipIn();
                }
                this._refreshMediaIndicator();
            }));
            this._mediaSignalIds.push(manager.connect('status-changed', (_manager, status) => {
                if (this._destroyed) return;
                const isSeeking = manager.isSeeking?.() || this._mediaCard?._waveArea?._dragging || this._mediaCard?.isOpen?.();
                if (isSeeking && status === 'Stopped' && this._mediaPlaybackStatus && this._mediaPlaybackStatus !== 'Stopped') {
                    // Retain active status while seek/drag or open card is in flight
                } else {
                    this._mediaPlaybackStatus = status || manager.getPlaybackStatus?.() || 'Stopped';
                }
                this._mediaTrack = manager.getActiveTrack?.() ?? this._mediaTrack;
                this._mediaCard?.updateState?.(this._mediaTrack, this._mediaPlaybackStatus);
                if (this._isHidden) {
                    this.hideChipIn();
                }
                this._refreshMediaIndicator();
            }));
        } catch (error) {
            this._mediaSignalIds = [];
        }

        try {
            const recentMediaId = manager.connect('recent-updated', () => {
                if (this._destroyed) return;
                if (this._isDropdownOpen && this._openIdlePopoverMode === 'mpris' && this.getIdlePopoverMode() === 'mpris') {
                    this._buildDropdownMenu();
                }
            });
            if (recentMediaId)
                this._mediaRecentSignalId = recentMediaId;
        } catch (error) {}

        if (!this._mediaCard) {
            try {
                this._mediaCard = new MediaFloatingCard(manager, {
                    settings: this._settings,
                    uiGroup: this._options?.mediaUiGroup,
                    ...(this._options?.mediaCardOptions ?? {}),
                });
            } catch (error) {
                console.error(`FUHGlobe: Failed to create media hover card: ${error} (${error?.message ?? 'no message'})\n${error?.stack ?? ''}`);
                this._mediaCard = null;
            }
        }
    }

    _hasDisplayableMedia() {
        if (!this._readMediaSetting('enable-media-indicator', true))
            return false;
        if (this._mediaCard?.isOpen?.() || this._mediaCard?._waveArea?._dragging || this._mediaManager?.isSeeking?.())
            return Boolean(this._mediaTrack || this._mediaCard?._trackInfo);
        if (!this._mediaTrack)
            return false;
        if (this._mediaPlaybackStatus === 'Playing')
            return true;
        return this._mediaPlaybackStatus === 'Paused' && this._readMediaSetting('media-persistent-idle', true);
    }

    _syncIndicatorDisplay() {
        const allowTasks = this._allowsTasksInCurrentView();
        const allowMedia = this._allowsMediaInCurrentView();

        const taskHasPriority = allowTasks && this._enabled && Boolean(this._activeTask || this._isCompleted);
        if (taskHasPriority) {
            this._isMediaDisplay = false;
            this._labelText = this.formatCompactLabel(this._activeTask, this.getAppLabel());
            this._expandedText = this.formatExpandedTelemetry(this._activeTask, this.getAppLabel());
            this._hideMediaCard();
            return;
        }

        if (!allowMedia) {
            if (this._isMediaDisplay || this._activeTask || this._isCompleted) {
                this._labelText = '';
                this._expandedText = '';
            }
            this._isMediaDisplay = false;
            this._hideMediaCard();
            return;
        }

        const activeTrack = this._mediaTrack || (this._hasDisplayableMedia() ? this._mediaCard?._trackInfo : null);
        const track = this._hasDisplayableMedia() ? activeTrack : null;
        if (!track) {
            if (this._mediaCard?.isOpen?.() || this._mediaCard?._waveArea?._dragging || this._mediaManager?.isSeeking?.()) {
                return;
            }
            if (this._isMediaDisplay || this._activeTask || this._isCompleted) {
                this._labelText = '';
                this._expandedText = '';
            }
            this._isMediaDisplay = false;
            this._hideMediaCard();
            return;
        }

        let player = track.playerTitle;
        if (!player || /(^|\b|_|-|:)instance[\d\-_() ]*($|\b|_|-|:)/i.test(player)) {
            player = playerTitle(track.playerName || track.player || '', track.identity, track.desktopEntry);
        }
        const state = this._mediaPlaybackStatus === 'Playing' ? '▶' : '⏸';
        const hasTrackTitle = Boolean(track.title && track.title !== 'Unknown Title');
        const title = String(hasTrackTitle ? track.title : player || 'Media Player');
        const artist = String(track.artist || '');
        this._labelText = hasTrackTitle
            ? `${player} • ${state} ${title}${artist ? ` - ${artist}` : ''}`
            : `${player} • ${state}`;
        this._expandedText = '';
        this._isMediaDisplay = true;
        if (!this._isHidden)
            this._pinChipWidth(false);
    }

    _refreshMediaIndicator() {
        if (this._destroyed)
            return;
        this._syncIndicatorDisplay();
        this._updateUiComponents();
        this._syncVisibility();
    }

    _invokeMediaCommand(method) {
        try {
            const result = this._mediaManager?.[method]?.();
            result?.catch?.(() => {});
        } catch (error) {
            // The media player can disappear between a panel click and its D-Bus call.
        }
    }

    _handleIndicatorButtonPress(event) {
        if (this._isEmptyModePlaceholder) {
            let button = 1;
            try { button = event?.get_button?.() ?? event?.button ?? 1; } catch (e) {}
            const primaryButton = Clutter?.BUTTON_PRIMARY ?? 1;
            if (this.getIdlePopoverMode() !== null && button === primaryButton) {
                this.handleHideReturnClick();
                this.toggleDropdown();
            }
            return Clutter ? Clutter.EVENT_STOP : true;
        }
        this.handleHideReturnClick();
        const source = event?.get_source ? event.get_source() : (event?.target || null);
        if (this.isDescendantOf(source, this._sliderToggleWidget) || this.isDescendantOf(source, this._actionButton))
            return Clutter ? Clutter.EVENT_STOP : true;

        // In the GNOME UI the media chip is a real St.Button. Let its native
        // clicked signal own primary-button activation; handling it here too
        // would open on press and close again on release.
        if (this._mediaChipUsesButton && this.isDescendantOf(source, this._mediaChip))
            return Clutter ? Clutter.EVENT_PROPAGATE : false;
        if (this._mediaChipUsesButton && this._mediaChip?.pressed)
            return Clutter ? Clutter.EVENT_PROPAGATE : false;

        if (this._isMediaDisplay) {
            let button = 1;
            try { button = event?.get_button?.() ?? event?.button ?? 1; } catch (error) {}
            if (source === this._compactLabelWidget) {
                if (button === 1) {
                    this._invokeMediaCommand('raise');
                    return Clutter ? Clutter.EVENT_STOP : true;
                }
                if (button === 2) {
                    this._invokeMediaCommand('playPause');
                    return Clutter ? Clutter.EVENT_STOP : true;
                }
                return Clutter ? Clutter.EVENT_PROPAGATE : false;
            }
            if (button === 2) {
                this._invokeMediaCommand('playPause');
                return Clutter ? Clutter.EVENT_STOP : true;
            }
            if (button === 3) {
                return Clutter ? Clutter.EVENT_PROPAGATE : false;
            }
            // Button 1 (Left click) and any default pointer click on media chip/box/button toggles the media card
            this.toggleMediaCard();
            return Clutter ? Clutter.EVENT_STOP : true;
        }

        // The whole chip is the details target — in every placement. The
        // ⋮ button stays as the visual affordance, but it is a small target
        // at the moving end of the chip; demanding a precise hit on it is
        // what made the details feel unreachable (2026-10-25 screencasts).
        if (this._allowsTasksInCurrentView() &&
            (this._activeTask || this._isCompleted || this._hasActiveTask())) {
            this.toggleDropdown();
            return Clutter ? Clutter.EVENT_STOP : true;
        }
        return Clutter ? Clutter.EVENT_PROPAGATE : false;
    }

    _handleIndicatorTouchEvent(event) {
        if (this._isEmptyModePlaceholder) {
            const eventType = typeof event?.type === 'function' ? event.type() : event?.type;
            if (eventType === Clutter?.EventType?.TOUCH_END || eventType === 11) {
                if (this.getIdlePopoverMode() !== null) {
                    this.handleHideReturnClick();
                    this.toggleDropdown();
                }
            }
            return Clutter ? Clutter.EVENT_STOP : true;
        }
        const eventType = typeof event?.type === 'function' ? event.type() : event?.type;
        const source = event?.get_source ? event.get_source() : (event?.target || null);
        if (this._mediaChipUsesButton && this.isDescendantOf(source, this._mediaChip))
            return Clutter ? Clutter.EVENT_PROPAGATE : false;
        if (this._mediaChipUsesButton && this._mediaChip?.pressed)
            return Clutter ? Clutter.EVENT_PROPAGATE : false;
        if (eventType === Clutter?.EventType?.TOUCH_BEGIN || eventType === 9) {
            return Clutter ? Clutter.EVENT_STOP : true;
        }
        if (eventType === Clutter?.EventType?.TOUCH_END || eventType === 11) {
            this.handleHideReturnClick();
            if (this._isMediaDisplay) {
                this.toggleMediaCard();
                return Clutter ? Clutter.EVENT_STOP : true;
            }
            if (this._allowsTasksInCurrentView() &&
                (this._activeTask || this._isCompleted || this._hasActiveTask())) {
                this.toggleDropdown();
                return Clutter ? Clutter.EVENT_STOP : true;
            }
        }
        return Clutter ? Clutter.EVENT_PROPAGATE : false;
    }

    // ---------------------------------------------------------------------
    // Task Event Handlers
    // ---------------------------------------------------------------------

    _onTaskAdded(task) {
        if (this._destroyed || !task) return;
        if (this._isHidden) {
            this.hideChipIn();
        }
        this.updateTask(task);
    }

    _onTaskUpdated(task) {
        if (this._destroyed || !task) return;
        this.updateTask(task);
    }

    _onTaskCompleted(task) {
        if (this._destroyed) return;
        if (this._activeTask && task?.id && this._activeTask.id !== task.id) {
            const activeIsStillRunning = Boolean(this._taskManager?.getActiveTask?.(this._activeTask.id));
            if (activeIsStillRunning) {
                return;
            }
        }
        this.setCompleted(task);
    }

    _onTaskRemoved(taskId) {
        if (this._destroyed || !taskId) return;
        if (this._activeTask?.id === taskId) {
            const remaining = (this._taskManager?.getAllActiveTasks?.() ?? []).filter(t => t.id !== taskId);
            if (remaining.length > 0) {
                this.updateTask(remaining[0]);
            } else if (!this._isCompleted) {
                this._activeTask = null;
                this._labelText = '';
                this._expandedText = '';
                this.setExpanded(false);
                if (this.isDropdownOpen?.() || this.menu?.isOpen) {
                    this.closeDropdown?.({ immediate: true });
                }
                if (this._progressBar) {
                    this._progressBar.setProgress(0.0);
                    if (typeof this._progressBar.setCompleted === 'function') {
                        this._progressBar.setCompleted(false);
                    }
                }
                this._updateUiComponents();
                this._syncVisibility();
            }
        }
    }

    _getMain() {
        return this._options?.main || (typeof globalThis !== 'undefined' && globalThis.Main) || Main;
    }

    getPlacement() {
        return this._placement || 'unified';
    }

    getPanelModeBehavior() {
        let behavior = this._panelModeBehavior || 'strict';
        try {
            const schema = this._settings?.settings_schema;
            if (!schema || typeof schema.has_key !== 'function' || schema.has_key('panel-mode-behavior')) {
                const configured = this._settings?.get_string?.('panel-mode-behavior');
                if (configured === 'strict' || configured === 'hybrid')
                    behavior = configured;
            }
        } catch (e) {}
        return behavior;
    }

    setPanelModeBehavior(behavior) {
        if (this._destroyed) return;
        if (behavior !== 'strict' && behavior !== 'hybrid') return;
        this._panelModeBehavior = behavior;

        if (!this._usesMenuZoneSharing()) {
            this._menuZonePresentation = 'full';
            this._isPointerInZone = false;
            this._stopMenuZoneTracking();
            this._cancelLeaveGraceTimer();
            if (this._isHidden)
                this.hideChipIn();
            this._setChipCompressed(false);
            this._pinChipWidth(false);
            if (!this._allowsMediaInCurrentView())
                this._hideMediaCard();
            if (!this._allowsTasksInCurrentView()) {
                this._cancelCardDwellTimer();
                if (this._mode === 'hover')
                    this.setExpanded(false);
                this.closeDropdown?.();
            }
        }

        this._applyPanelViewPlacement();
        this._updateUiComponents();
        this._syncVisibility();
        this._syncMenuZone();
        this._appMenuButton?._syncPanelHostVisibility?.();
    }

    isHybridMenuActive() {
        return Boolean(
            this._panelViewManaged &&
            this._panelView === 'menu' &&
            this.getPanelModeBehavior() === 'hybrid'
        );
    }

    _usesMenuZoneSharing() {
        return !this._panelViewManaged || this.isHybridMenuActive();
    }

    _allowsTasksInCurrentView() {
        return !this._panelViewManaged || this._panelView === 'tasks' || this.isHybridMenuActive();
    }

    _allowsMediaInCurrentView() {
        return !this._panelViewManaged || this._panelView === 'mpris' || this.isHybridMenuActive();
    }

    _getEmptyStateInfo() {
        if (!this._panelViewManaged)
            return null;
        if (this._panelView === 'mpris' && !this._isMediaDisplay) {
            const mediaEnabled = this._readMediaSetting('enable-media-indicator', true);
            return {
                mode: 'mpris',
                iconName: 'audio-x-generic-symbolic',
                text: mediaEnabled ? 'No media activity' : 'Media disabled',
            };
        }
        if (this._panelView === 'tasks' && !(this._enabled && Boolean(this._activeTask || this._isCompleted))) {
            return {
                mode: 'tasks',
                iconName: 'system-run-symbolic',
                text: this._enabled ? 'No active tasks' : 'Tasks disabled',
            };
        }
        return null;
    }

    /**
     * Returns which idle history popover should open for the current empty pill,
     * or `null` when active content is shown or the underlying feature is disabled.
     *
     * @returns {'tasks'|'mpris'|null}
     */
    getIdlePopoverMode() {
        if (this._destroyed || !this._isEmptyModePlaceholder)
            return null;
        if (this._panelView === 'tasks' && this._enabled)
            return 'tasks';
        if (this._panelView === 'mpris' && this._readMediaSetting('enable-media-indicator', true))
            return 'mpris';
        return null;
    }

    setPlacement(placement) {
        if (this._destroyed) return;
        if (!['unified', 'standalone'].includes(placement)) return;
        this._configuredPlacement = placement;
        this._applyPanelViewPlacement();
    }

    _applyPanelViewPlacement() {
        const placement = (this._panelViewManaged && !this.isHybridMenuActive())
            ? 'standalone'
            : this._configuredPlacement;
        if (this._placement === placement && this._placementApplied)
            return;

        const oldPlacement = this._placement;
        this._placement = placement;
        this._applyPlacement(oldPlacement);

        if (typeof this.emit === 'function')
            this.emit('placement-changed', placement);
    }

    _syncVisibility() {
        this._syncIndicatorDisplay();
        const hasTaskContent = Boolean(this._activeTask || this._isCompleted);
        const allowTasks = this._allowsTasksInCurrentView();
        const allowMedia = this._allowsMediaInCurrentView();
        const emptyState = this._getEmptyStateInfo();
        const shouldShow = Boolean(
            (allowTasks && this._enabled && hasTaskContent) ||
            (allowMedia && this._isMediaDisplay) ||
            emptyState
        );

        if (this._placement === 'standalone') {
            if (shouldShow) {
                if (this.container && this.container !== this && typeof this.container.show === 'function') {
                    this.container.show();
                    this.container.visible = true;
                }
                if (!this._isHidden) {
                    if (typeof this.show === 'function') this.show();
                    this.visible = true;
                    this.opacity = 255;
                }
            } else {
                this._hideIndicator();
            }
        } else {
            // Unified placement
            if (shouldShow) {
                if (!this._isHidden) {
                    if (typeof this.show === 'function') this.show();
                    this.visible = true;
                    this.opacity = 255;
                }
                if (this._appMenuButton && typeof this._appMenuButton.show === 'function') {
                    this._appMenuButton.show();
                }
            } else {
                this._hideIndicator();
            }
        }

        this._syncMenuZone();
        this._appMenuButton?._syncPanelHostVisibility?.();
    }

    _showIndicator() {
        this._syncVisibility();
    }

    _hideIndicator() {
        this._menuZonePresentation = 'full';
        if (this._isHidden)
            this.hideChipIn();
        this._setChipCompressed(false);
        this._pinChipWidth(false);
        if (typeof this.hide === 'function') this.hide();
        this.visible = false;
        if (this._placement === 'standalone') {
            if (this.container && typeof this.container.hide === 'function') {
                this.container.hide();
                this.container.visible = false;
            }
        }
        this._appMenuButton?._syncPanelHostVisibility?.();
    }

    _applyPlacement(oldPlacement = null) {
        if (this._destroyed) return;
        const main = this._getMain();

        if (this._placement === 'standalone') {
            // 1. Unparent from AppMenuButton._box if currently parented there
            if (this._appMenuButton) {
                const targetBox = this._appMenuButton._box || this._appMenuButton;
                const curParent = (typeof this.get_parent === 'function') ? this.get_parent() : this._parent;
                if (curParent === targetBox) {
                    try { targetBox.remove_child(this); } catch (e) {}
                }
                if (this._parent === targetBox) {
                    this._parent = null;
                }
            }

            // 2. Unparent progress bar from AppMenuButton
            if (this._progressBar && this._appMenuButton) {
                const curPbParent = (typeof this._progressBar.get_parent === 'function')
                    ? this._progressBar.get_parent()
                    : this._progressBar._parent;
                if (curPbParent === this._appMenuButton) {
                    try { this._appMenuButton.remove_child(this._progressBar); } catch (e) {}
                }
                if (this._progressBar._parent === this._appMenuButton) {
                    this._progressBar._parent = null;
                }
                this._appMenuButton._progressBar = null;
            }

            // 3. Configure Style B capsule progress backdrop in standalone mode
            if (this._progressBar) {
                this._progressBar.setVariant?.('capsule');
                const desiredParent = (hasStWidget && this._taskCapsule && typeof this._taskCapsule.insert_child_at_index === 'function')
                    ? this._taskCapsule
                    : this;
                const curPbParent = (typeof this._progressBar.get_parent === 'function')
                    ? this._progressBar.get_parent()
                    : this._progressBar._parent;
                if (curPbParent !== desiredParent) {
                    if (curPbParent && typeof curPbParent.remove_child === 'function') {
                        try { curPbParent.remove_child(this._progressBar); } catch (e) {}
                    }
                    if (desiredParent === this._taskCapsule) {
                        this._taskCapsule.insert_child_at_index(this._progressBar, 0);
                    } else {
                        const myChildren = (typeof this.get_children === 'function')
                            ? this.get_children()
                            : (this.children || []);
                        if (!myChildren.includes(this._progressBar) && typeof this.add_child === 'function') {
                            this.add_child(this._progressBar);
                        }
                    }
                    this._progressBar._parent = desiredParent;
                }
            }

            // 4. Ensure this is inside this.container if container exists (GNOME Shell PanelMenu.Button)
            if (this.container) {
                const curChild = (typeof this.container.get_child === 'function')
                    ? this.container.get_child()
                    : (this.container.child || null);
                if (curChild !== this) {
                    if (typeof this.container.set_child === 'function') {
                        try { this.container.set_child(this); } catch (e) {}
                    }
                    if (this.container.child !== this) {
                        try { this.container.child = this; } catch (e) {}
                    }
                }
            }

            // 5. Register in Main.panel (role: 'fuhgawz-task-indicator', pos = 2, 'left')
            if (main?.panel) {
                const targetChild = this.container || this;
                const attachToLeftBox = () => {
                    if (main.panel._leftBox) {
                        const boxChildren = main.panel._leftBox.get_children ? main.panel._leftBox.get_children() : (main.panel._leftBox.children || []);
                        if (!boxChildren.includes(targetChild)) {
                            const insertPos = Math.min(2, boxChildren.length);
                            if (typeof main.panel._leftBox.insert_child_at_index === 'function') {
                                main.panel._leftBox.insert_child_at_index(targetChild, insertPos);
                            } else {
                                main.panel._leftBox.add_child(targetChild);
                            }
                            if (targetChild === this)
                                this._parent = main.panel._leftBox;
                        }
                    }
                    if (main.panel.statusArea) {
                        main.panel.statusArea['fuhgawz-task-indicator'] = this;
                    }
                    this._rolePosition = 2;
                };

                if (typeof main.panel.addToStatusArea === 'function' &&
                    this._registeredStatusAreaPanel !== main.panel) {
                    if (main.panel.statusArea?.['fuhgawz-task-indicator'] !== this) {
                        if (main.panel.statusArea?.['fuhgawz-task-indicator']) {
                            delete main.panel.statusArea['fuhgawz-task-indicator'];
                        }
                        try {
                            main.panel.addToStatusArea('fuhgawz-task-indicator', this, 2, 'left');
                            this._registeredStatusAreaPanel = main.panel;
                        } catch (e) {
                            console.error(`FUHGlobe: Failed to register TaskIndicator in statusArea: ${e}`);
                            attachToLeftBox();
                        }
                    } else {
                        this._registeredStatusAreaPanel = main.panel;
                    }
                } else if (main.panel._leftBox && typeof main.panel._leftBox.add_child === 'function') {
                    attachToLeftBox();
                } else if (typeof main.panel.addToStatusArea === 'function' &&
                    main.panel.statusArea?.['fuhgawz-task-indicator'] !== this) {
                    try {
                        main.panel.addToStatusArea('fuhgawz-task-indicator', this, 2, 'left');
                    } catch (e) {}
                }

                // Consistently ensure indicator actor is at index 2 in Main.panel._leftBox
                if (main.panel._leftBox && typeof main.panel._leftBox.set_child_at_index === 'function') {
                    const boxChildren = main.panel._leftBox.get_children ? main.panel._leftBox.get_children() : (main.panel._leftBox.children || []);
                    const curIdx = boxChildren.indexOf(targetChild);
                    if (curIdx !== -1 && curIdx !== 2 && boxChildren.length > 2) {
                        try {
                            main.panel._leftBox.set_child_at_index(targetChild, 2);
                        } catch (e) {}
                    }
                }
            }

            // 6. Update style classes for standalone panel button
            if (typeof this.remove_style_class_name === 'function') {
                this.remove_style_class_name('fuhgawz-task-indicator-unified');
            }
            if (typeof this.add_style_class_name === 'function') {
                this.add_style_class_name('panel-button');
                this.add_style_class_name('fuhgawz-task-indicator-standalone');
            }

            // 7. Auto-hide behavior synchronized across indicator and its container
            this._syncVisibility();

        } else {
            // Placement: 'unified'
            // 1. Remove from Main.panel / statusArea if registered
            if (main?.panel) {
                if (main.panel.statusArea && main.panel.statusArea['fuhgawz-task-indicator']) {
                    delete main.panel.statusArea['fuhgawz-task-indicator'];
                }
                const targetChild = this.container || this;
                const targetChildParent = typeof targetChild.get_parent === 'function'
                    ? targetChild.get_parent()
                    : targetChild._parent;
                if (targetChildParent === main.panel._leftBox) {
                    try { main.panel._leftBox.remove_child(targetChild); } catch (e) {}
                }
                if (this.container && typeof this.container.get_parent === 'function' && this.container.get_parent()) {
                    try { this.container.get_parent().remove_child(this.container); } catch (e) {}
                }
                const curParent = (typeof this.get_parent === 'function') ? this.get_parent() : this._parent;
                if (curParent === main.panel._leftBox) {
                    this._parent = null;
                }
            }

            // 2. Unparent progress bar from capsule or indicator and restore hairline variant
            if (this._progressBar) {
                this._progressBar.setVariant?.('hairline');
                const curPbParent = (typeof this._progressBar.get_parent === 'function')
                    ? this._progressBar.get_parent()
                    : this._progressBar._parent;
                if ((curPbParent === this || (this._taskCapsule && curPbParent === this._taskCapsule)) &&
                    typeof curPbParent.remove_child === 'function') {
                    try { curPbParent.remove_child(this._progressBar); } catch (e) {}
                    this._progressBar._parent = null;
                }
            }

            // 3. Remove this from this.container if parented there
            if (this.container) {
                const curChild = (typeof this.container.get_child === 'function')
                    ? this.container.get_child()
                    : (this.container.child || null);
                if (curChild === this) {
                    if (typeof this.container.set_child === 'function') {
                        try { this.container.set_child(null); } catch (e) {}
                    }
                    if (this.container.child === this) {
                        try { this.container.child = null; } catch (e) {}
                    }
                }
            }

            // 4. Attach inside AppMenuButton._box ALWAYS AT THE END (after app name label)
            if (this._appMenuButton) {
                const targetBox = this._appMenuButton._box || this._appMenuButton;
                const curParent = (typeof this.get_parent === 'function') ? this.get_parent() : this._parent;
                if (curParent && curParent !== targetBox && typeof curParent.remove_child === 'function') {
                    try { curParent.remove_child(this); } catch (e) {}
                }
                const existingChildren = targetBox.get_children ? targetBox.get_children() : (targetBox.children || []);
                if (!existingChildren.includes(this)) {
                    if (typeof targetBox.add_child === 'function') {
                        targetBox.add_child(this);
                    } else if (typeof targetBox.insert_child_at_index === 'function') {
                        targetBox.insert_child_at_index(this, existingChildren.length);
                    }
                    this._parent = targetBox;
                } else {
                    const lastIdx = existingChildren.length - 1;
                    const curIdx = existingChildren.indexOf(this);
                    if (curIdx !== -1 && curIdx !== lastIdx && lastIdx > 0) {
                        if (typeof targetBox.set_child_at_index === 'function') {
                            targetBox.set_child_at_index(this, lastIdx);
                        } else if (typeof targetBox.insert_child_at_index === 'function') {
                            targetBox.insert_child_at_index(this, lastIdx);
                        }
                    }
                }

                // Attach progress bar to AppMenuButton
                if (this._progressBar && typeof this._appMenuButton.add_child === 'function') {
                    const curPbParent = (typeof this._progressBar.get_parent === 'function')
                        ? this._progressBar.get_parent()
                        : this._progressBar._parent;
                    if (curPbParent !== this._appMenuButton) {
                        if (curPbParent && typeof curPbParent.remove_child === 'function') {
                            try { curPbParent.remove_child(this._progressBar); } catch (e) {}
                        }
                        const pbChildren = this._appMenuButton.get_children ? this._appMenuButton.get_children() : (this._appMenuButton.children || []);
                        if (!pbChildren.includes(this._progressBar)) {
                            this._appMenuButton.add_child(this._progressBar);
                        }
                        this._progressBar._parent = this._appMenuButton;
                    }
                    this._appMenuButton._progressBar = this._progressBar;
                }
            }

            // 5. Remove standalone style classes, add unified class
            if (typeof this.remove_style_class_name === 'function') {
                this.remove_style_class_name('panel-button');
                this.remove_style_class_name('fuhgawz-task-indicator-standalone');
            }
            if (typeof this.add_style_class_name === 'function') {
                this.add_style_class_name('fuhgawz-task-indicator-unified');
            }

            // 6. Auto-hide behavior synchronized across indicator and its container
            this._syncVisibility();
        }

        this._placementApplied = true;
        this._updateUiComponents();
    }

    getMode() {
        return this._mode;
    }

    setMode(mode) {
        if (this._destroyed) return;
        if (!['compact', 'hover', 'slider'].includes(mode)) return;
        if (this._mode === mode) return;

        this._mode = mode;
        if (mode !== 'slider') {
            this.setExpanded(false);
        }

        this._updateUiComponents();
        if (typeof this.emit === 'function') {
            this.emit('mode-changed', mode);
        }
    }

    getActiveTask() {
        return this._activeTask;
    }

    getLabelText() {
        return this._labelText;
    }

    getExpandedText() {
        return this._expandedText;
    }

    getAppLabel() {
        if (this._appLabel) return this._appLabel;
        if (this._options?.appLabel) return this._options.appLabel;
        if (this._appMenuButton) {
            if (typeof this._appMenuButton._label?.get_text === 'function') {
                return this._appMenuButton._label.get_text() || '';
            }
            if (this._appMenuButton._label?.text) {
                return this._appMenuButton._label.text;
            }
        }
        return '';
    }

    setAppLabel(label) {
        this._appLabel = label || '';
        if (this._activeTask) {
            const effectiveAppLabel = this.getAppLabel();
            this._labelText = this.formatCompactLabel(this._activeTask, effectiveAppLabel);
            this._expandedText = this.formatExpandedTelemetry(this._activeTask, effectiveAppLabel);
            this._updateUiComponents();
        }
    }

    getDisplayedTelemetryText() {
        if (!this._isExpanded || !this._expandedText) return '';
        const availableSpace = this.calculateAvailableSpace();
        return this.truncateTelemetry(this._expandedText, null, availableSpace);
    }

    isExpanded() {
        return this._isExpanded;
    }

    isCompleted() {
        return this._isCompleted;
    }

    isDropdownOpen() {
        return this._isDropdownOpen;
    }

    getSliderToggleIconName() {
        return this._isExpanded ? 'go-previous-symbolic' : 'go-next-symbolic';
    }

    getLastCopiedPath() {
        return this._lastCopiedPath;
    }

    // ---------------------------------------------------------------------
    // Telemetry Formatting & Task Updates
    // ---------------------------------------------------------------------

    /**
     * Sanitizes and deduplicates labels against the application title.
     * Prevents issues like "Files | ⏳ Deleting Files Files" or "Files | ✓ Done ✓ Files".
     *
     * @param {string} appLabel
     * @param {string} taskTitle
     * @param {string} summary
     * @returns {string}
     */
    _sanitizeLabel(appLabel, taskTitle, summary) {
        let text = '';
        if (taskTitle && taskTitle.trim() && taskTitle.trim().toLowerCase() !== appLabel?.trim()?.toLowerCase()) {
            text = taskTitle.trim();
        } else if (summary && summary.trim()) {
            text = summary.trim();
        } else {
            text = (taskTitle || '').trim();
        }
        if (!text) return '';
        if (!appLabel || typeof appLabel !== 'string' || !appLabel.trim()) {
            return text;
        }

        const cleanApp = appLabel.trim();
        if (text.toLowerCase() === cleanApp.toLowerCase()) {
            return '';
        }

        const escapedApp = cleanApp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

        // Check if text ends with appLabel (e.g., "Deleting Files", "Deleting Files...", "Copying to Files")
        const endPattern = new RegExp(`(?:\\s+(?:to|from|in|into))?\\s+${escapedApp}(?:\\.{3}|…)?$`, 'i');
        if (endPattern.test(text)) {
            let cleaned = text;
            while (endPattern.test(cleaned)) {
                cleaned = cleaned.replace(endPattern, '').trim();
            }
            // No trailing "..." is appended on purpose: three ASCII dots in a
            // panel label render exactly like a kebab-menu affordance and sat
            // 17px from the real ⋮ button, reading as a second, dead set of
            // dots (2026-10-25 "useless duplicated dots" screencast). The
            // spinner already communicates that the operation is ongoing.
            return cleaned;
        }

        // Check if text contains appLabel as a whole word
        const wordPattern = new RegExp(`\\b${escapedApp}\\b`, 'gi');
        if (wordPattern.test(text)) {
            let cleaned = text.replace(wordPattern, '').replace(/\s{2,}/g, ' ').trim();
            // Clean up dangling prepositions like "to", "from", "in" at the end
            cleaned = cleaned.replace(/\s+(?:to|from|in|into)$/i, '').trim();
            return cleaned;
        }

        return text;
    }

    /**
     * Formats compact status label e.g. '⏳ 42% 1m'.
     *
     * @param {object} task
     * @param {string} [appLabel]
     * @returns {string}
     */
    formatCompactLabel(task, appLabel = null) {
        if (!task) return '';
        if (this._isCompleted || task.state === 'completed') {
            return 'Done';
        }

        const effectiveAppLabel = appLabel || task.appLabel || this.getAppLabel?.() || '';

        if (task.source === 'terminal' && task.title) {
            return String(task.title);
        }

        if (task.indeterminate) {
            if (task.fileName) {
                return task.fileName;
            }
            const sanitizedText = this._sanitizeLabel(effectiveAppLabel, task.title, task.summary);
            return sanitizedText || 'In progress';
        }

        const rawVal = Number(task.progress);
        const progressVal = Number.isFinite(rawVal) ? Math.max(0, rawVal) : 0;
        const percent = Math.min(100, Math.round((progressVal > 1.0 ? progressVal : progressVal * 100)));
        const percentStr = `${percent}%`;

        let cleanEta = '';
        if (task.etaText && typeof task.etaText === 'string') {
            cleanEta = task.etaText.replace(/\s*left$/i, '').trim();
        }

        if (cleanEta) {
            return `${percentStr} · ${cleanEta}`;
        }
        return `${percentStr}`;
    }

    /**
     * Formats the concise label shown inside the standalone Style B task capsule.
     *
     * @param {object} task
     * @param {string} [appLabel]
     * @returns {string}
     */
    _formatStandaloneLabel(task, appLabel = null) {
        if (!task)
            return this._isCompleted ? 'Done' : '';
        if (this._isCompleted || task.state === 'completed')
            return 'Done';

        if (task.source === 'terminal' && task.title)
            return String(task.title).trim();

        if (task.fileName && String(task.fileName).trim())
            return String(task.fileName).trim();

        const effectiveAppLabel = appLabel || task.appLabel || this.getAppLabel?.() || '';
        if (task.indeterminate) {
            const sanitizedText = this._sanitizeLabel(effectiveAppLabel, task.title, task.summary);
            return sanitizedText || String(task.title || task.summary || 'In progress').trim();
        }

        const rawTitle = String(task.title || '').trim();
        const rawSummary = String(task.summary || '').trim();
        const appName = String(effectiveAppLabel || '').trim().toLowerCase();
        if (rawTitle) {
            if (rawSummary && appName && rawTitle.toLowerCase() === appName)
                return rawSummary;
            return rawTitle;
        }
        if (rawSummary)
            return rawSummary;
        return 'Task';
    }

    /**
     * Formats the tabular percentage label shown for determinate tasks in Style B capsule mode.
     *
     * @param {object} task
     * @returns {string}
     */
    _formatStandalonePercent(task) {
        if (!task || this._isCompleted || task.state === 'completed' || task.indeterminate)
            return '';
        const rawVal = Number(task.progress);
        const progressVal = Number.isFinite(rawVal) ? Math.max(0, rawVal) : 0;
        const percent = Math.min(100, Math.round(progressVal > 1.0 ? progressVal : progressVal * 100));
        return `${percent}%`;
    }

    /**
     * Resolves a standard Adwaita monochrome symbolic icon for standalone capsule mode.
     * Never returns 'content-loading-symbolic' (••• dots).
     *
     * @returns {string}
     */
    _resolveStandaloneIconName() {
        if (this._isCompleted)
            return 'object-select-symbolic';
        const op = this._activeTask?.opType;
        if (op === 'delete')
            return 'user-trash-symbolic';
        if (op === 'copy')
            return 'edit-copy-symbolic';
        if (op === 'move' || op === 'transfer')
            return 'folder-download-symbolic';
        if (op === 'compress' || op === 'extract')
            return 'package-x-generic-symbolic';
        return 'system-run-symbolic';
    }

    _startActivityDotPulse() {
        if (this._destroyed || !this._activityDot || this._shouldReduceMotion()) {
            this._stopActivityDotPulse();
            return;
        }
        if (this._activityDotTimerId)
            return;
        this._activityDotDimmed = false;
        this._activityDot.opacity = 255;
        this._activityDotTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 950, () => {
            if (this._destroyed || !this._activityDot || !this._activityDot.visible || this._shouldReduceMotion()) {
                this._activityDotTimerId = 0;
                if (this._activityDot) {
                    this._activityDot.remove_all_transitions?.();
                    this._activityDot.opacity = 255;
                }
                return GLib.SOURCE_REMOVE;
            }
            this._activityDotDimmed = !this._activityDotDimmed;
            const targetOpacity = this._activityDotDimmed ? 115 : 255;
            if (typeof this._activityDot.ease === 'function') {
                try {
                    this._activityDot.ease({
                        opacity: targetOpacity,
                        duration: 850,
                        mode: Clutter?.AnimationMode?.EASE_IN_OUT_SINE ?? 18,
                    });
                } catch (e) {
                    this._activityDot.opacity = targetOpacity;
                }
            } else {
                this._activityDot.opacity = targetOpacity;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopActivityDotPulse() {
        if (this._activityDotTimerId) {
            GLib.source_remove(this._activityDotTimerId);
            this._activityDotTimerId = 0;
        }
        this._activityDotDimmed = false;
        if (this._activityDot) {
            this._activityDot.remove_all_transitions?.();
            this._activityDot.opacity = 255;
        }
    }

    /**
     * Formats full expanded telemetry string e.g. '1.1 GB / 3.6 GB • 25.0 MB/s • the.bombin...'.
     *
     * @param {object} task
     * @param {string} [appLabel]
     * @returns {string}
     */
    formatExpandedTelemetry(task, appLabel = null) {
        if (!task) return '';
        if (this._isCompleted || task.state === 'completed') {
            return 'Completed';
        }

        const rawAppLabel = appLabel || task.appLabel || this.getAppLabel?.() || '';
        const effectiveAppLabel = rawAppLabel.trim().toLowerCase();

        const isRedundant = (str) => {
            if (!str || typeof str !== 'string') return true;
            if (!effectiveAppLabel) return false;
            return str.trim().toLowerCase() === effectiveAppLabel;
        };

        const parts = [];
        if (task.bytesText && !isRedundant(task.bytesText)) {
            parts.push(task.bytesText);
        }
        if (task.speedText && !isRedundant(task.speedText)) {
            parts.push(task.speedText);
        }

        let addedNameOrAction = false;
        if (task.fileName && !isRedundant(task.fileName)) {
            parts.push(task.fileName);
            addedNameOrAction = true;
        } else if (task.title && !isRedundant(task.title)) {
            parts.push(task.title);
            addedNameOrAction = true;
        }

        if (!addedNameOrAction && task.summary) {
            const sanitized = this._sanitizeLabel(rawAppLabel, task.title, task.summary);
            if (sanitized) {
                parts.push(sanitized);
            }
        }

        if (parts.length === 0 && task.etaText) {
            parts.push(task.etaText);
        }

        return parts.join(' · ');
    }

    /**
     * Updates indicator with a task object.
     * @param {object} taskObj
     * @param {string} [appLabel]
     */
    updateTask(taskObj, appLabel = null) {
        if (this._destroyed || !taskObj) return;

        if (appLabel) {
            this._appLabel = appLabel;
        }
        const effectiveAppLabel = appLabel || taskObj.appLabel || this.getAppLabel();

        // Cancel any pending auto-hide timer if new task arrives
        if (this._autoHideTimerId) {
            GLib.source_remove(this._autoHideTimerId);
            this._autoHideTimerId = 0;
        }
        this._isCompleted = false;

        this._activeTask = { ...taskObj };
        this._labelText = this.formatCompactLabel(this._activeTask, effectiveAppLabel);
        this._expandedText = this.formatExpandedTelemetry(this._activeTask, effectiveAppLabel);

        // Update progress bar
        if (this._progressBar) {
            if (typeof this._progressBar.setCompleted === 'function') {
                this._progressBar.setCompleted(false);
            }
            const allowTasks = this._allowsTasksInCurrentView();
            if (this._activeTask.indeterminate && allowTasks) {
                this._progressBar.setIndeterminate(true);
            } else {
                this._progressBar.setIndeterminate(false);
                const p = Number(this._activeTask.progress ?? 0);
                const safeP = Number.isFinite(p) ? Math.max(0, p) : 0;
                this._progressBar.setProgress(safeP > 1.0 ? safeP / 100 : safeP);
            }
        }

        this._updateUiComponents();
        this._syncVisibility();

        if (typeof this.emit === 'function') {
            this.emit('task-updated', this._activeTask);
        }
    }

    /**
     * Flashes completion badge '[ ✓ Done ]' and starts auto-hide timer.
     * @param {object} [taskObj]
     * @param {string} [appLabel]
     */
    setCompleted(taskObj = null, appLabel = null) {
        if (this._destroyed) return;

        if (appLabel) {
            this._appLabel = appLabel;
        }
        const effectiveAppLabel = appLabel || taskObj?.appLabel || this.getAppLabel();

        if (taskObj) {
            this._activeTask = { ...taskObj, state: 'completed' };
        } else if (this._activeTask) {
            this._activeTask.state = 'completed';
        }

        this._isCompleted = true;
        if (this._isHidden) {
            // The chip is hidden (indicator-hide-on-hover): a "Done" flash
            // would be invisible and only hold the menu out of the slot for
            // the auto-hide delay. Collapse straight away instead.
            this._autoCollapseCompletion();
            return;
        }
        this._labelText = this.formatCompactLabel(this._activeTask, effectiveAppLabel);
        this._expandedText = this.formatExpandedTelemetry(this._activeTask, effectiveAppLabel);

        if (this._progressBar) {
            this._progressBar.setIndeterminate(false);
            this._progressBar.setProgress(1.0);
            if (typeof this._progressBar.setCompleted === 'function') {
                this._progressBar.setCompleted(true);
            }
        }

        this._updateUiComponents();
        this._syncVisibility();

        if (typeof this.emit === 'function') {
            this.emit('completion-state-changed', true);
        }

        // Cancel previous timer
        if (this._autoHideTimerId) {
            GLib.source_remove(this._autoHideTimerId);
            this._autoHideTimerId = 0;
        }

        const autoHideSec = Number(
            this._options?.autoHideSeconds ??
            this._settings?.get_int('task-auto-hide-seconds') ??
            4
        );
        const delayMs = Math.max(50, Math.floor(autoHideSec * 1000));

        this._autoHideTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._autoHideTimerId = 0;
            this._autoCollapseCompletion();
            return GLib.SOURCE_REMOVE;
        });
    }

    _autoCollapseCompletion() {
        if (this._destroyed) return;

        this._isCompleted = false;

        const remaining = this._taskManager?.getAllActiveTasks?.() ?? [];
        if (remaining.length > 0) {
            this.updateTask(remaining[0]);
            if (typeof this.emit === 'function') {
                this.emit('completion-state-changed', false);
            }
            return;
        }

        this._activeTask = null;
        this._labelText = '';
        this._expandedText = '';
        this.setExpanded(false);
        this._pinChipWidth(false);

        if (this._progressBar) {
            this._progressBar.setProgress(0.0);
            this._progressBar.setIndeterminate(false);
            if (typeof this._progressBar.setCompleted === 'function') {
                this._progressBar.setCompleted(false);
            }
        }

        this._updateUiComponents();
        this._syncVisibility();

        if (typeof this.emit === 'function') {
            this.emit('completion-state-changed', false);
        }
    }

    // ---------------------------------------------------------------------
    // Mode Interaction & Pointer Handlers
    // ---------------------------------------------------------------------

    onPointerEnter(sourceActor = null) {
        if (this._destroyed) return;
        const directMediaChipEnter = this.isDescendantOf(sourceActor, this._mediaChip);
        if (this._isMediaDisplay && directMediaChipEnter)
            this._menuZonePresentation = 'full';
        this._cancelLeaveGraceTimer();
        if (this._isHidden) {
            this.hideChipIn();
        }
        this._syncIndicatorDisplay();

        if (!this._isMediaDisplay && this._usesMenuZoneSharing() && this._hasActiveTaskOrCompleted()) {
            // While the pointer is anywhere in the zone the menu is revealed
            // beside the chip, so the chip stays COMPRESSED and its width
            // pinned: one element (spinner + status + ⋮), one stable target,
            // and the once-a-second telemetry updates cannot re-layout it.
            // Full numbers live in the dropdown, one click away.
            this._setChipCompressed(true);
            this._pinChipWidth(true);
        } else {
            this._setChipCompressed(false);
            this._pinChipWidth(false);
        }

        if (this._isMediaDisplay && this._allowsMediaInCurrentView() &&
            this._readMediaSetting('media-hover-popover', true) &&
            (directMediaChipEnter || this._isPointerOverMediaChip())) {
            this._mediaCard?.showForActor?.(this, this._mediaTrack, this._mediaPlaybackStatus);
        }
        if (this._mode === 'hover' && !this._isMediaDisplay && this._allowsTasksInCurrentView() && this._hasActiveTaskOrCompleted()) {
            this.setExpanded(true);
        }

        this._cancelCardDwellTimer();
        const dwellMs = this._cardDwellMs;
        if (dwellMs <= 0) {
            this._handleCardDwellTrigger();
        } else {
            this._cardDwellTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, dwellMs, () => {
                this._cardDwellTimerId = 0;
                if (this._destroyed) return GLib.SOURCE_REMOVE;
                this._handleCardDwellTrigger();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _hasActiveTaskOrCompleted() {
        return Boolean(this._enabled && (this._activeTask || this._isCompleted || this._hasActiveTask()));
    }

    _handleCardDwellTrigger() {
        if (this._destroyed) return;
        if (!this._isMediaDisplay && this._allowsTasksInCurrentView() && this._activeTask) {
            if (this._settings?.get_boolean('task-indicator-details') ?? true) {
                this.openDropdown();
            }
        }
    }

    onPointerLeave(options = {}) {
        if (this._destroyed || this._isPinned) return;
        this._cancelCardDwellTimer();

        const graceMs = options.graceMs ?? this._leaveGraceMs;
        if (options.immediate || graceMs <= 0) {
            this._cancelLeaveGraceTimer();
            this._handleLeaveGraceTrigger();
            return;
        }

        this._cancelLeaveGraceTimer();
        this._leaveGraceTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, graceMs, () => {
            this._leaveGraceTimerId = 0;
            if (this._destroyed) return GLib.SOURCE_REMOVE;
            this._handleLeaveGraceTrigger();
            return GLib.SOURCE_REMOVE;
        });
    }

    _isPointerOverCard() {
        if (!this._mediaCard) return false;
        if (typeof this._mediaCard.isPointerOver === 'function')
            return this._mediaCard.isPointerOver();
        if (typeof this._mediaCard._isPointerOver === 'function')
            return this._mediaCard._isPointerOver(this._mediaCard);
        return false;
    }

    _isPointerOverMediaChip(px = null, py = null) {
        const chip = this._mediaChip;
        if (!chip || chip.visible === false || this._isHidden)
            return false;
        if (px === null && py === null) {
            if (chip.hover)
                return true;
            if (chip.get_children?.().some(child => child.hover))
                return true;
        }
        try {
            let x = px;
            let y = py;
            if (x === null || y === null || x < 0 || y < 0) {
                [x, y] = (typeof global !== 'undefined' && global.get_pointer) ? global.get_pointer() : [-1, -1];
            }
            if (x >= 0 && y >= 0 && typeof chip.get_transformed_position === 'function') {
                const [ax, ay] = chip.get_transformed_position();
                let width = 0;
                let height = 0;
                if (typeof chip.get_transformed_size === 'function') {
                    try { [width, height] = chip.get_transformed_size(); } catch (e) {}
                }
                if (width <= 0) width = chip.get_width?.() ?? chip.width ?? 0;
                if (height <= 0) height = chip.get_height?.() ?? chip.height ?? 0;
                return width > 0 && height > 0 && x >= ax && x <= ax + width && y >= ay && y <= ay + height;
            }
        } catch (e) {}
        return false;
    }

    _isPointerOverIndicator(px = null, py = null) {
        if (!this.visible || this._isHidden) return false;
        const isPointQuery = (px !== null && py !== null);
        if (!isPointQuery && this._isPointerOverCard()) return true;
        if (!isPointQuery) {
            if (this._mediaChip?.hover || this._compactLabelWidget?.hover || this._statusIconWidget?.hover || this._box?.hover || this.hover) return true;
            if (this._mediaChip?.get_children?.().some(c => c.hover)) return true;
            if (this._placement === 'unified' && (this._appMenuButton?.hover || this._appMenuButton?._box?.hover)) return true;
        }
        if (typeof global !== 'undefined' || isPointQuery) {
            try {
                let x = px, y = py;
                if (x === null || y === null || x < 0 || y < 0) {
                    [x, y] = (typeof global !== 'undefined' && global.get_pointer) ? global.get_pointer() : [-1, -1];
                }
                if (x >= 0 && y >= 0) {
                    const targets = [this._mediaChip, this._box, this, this._customChipActor];
                    if (this._mediaChip?.get_children) {
                        try { targets.push(...this._mediaChip.get_children()); } catch (e) {}
                    }
                    if (!isPointQuery && this._placement === 'unified' && this._appMenuButton && this._appMenuButton.visible) {
                        targets.push(this._appMenuButton);
                        if (this._appMenuButton._box) targets.push(this._appMenuButton._box);
                    }
                    for (const target of targets.filter(t => t && t.visible !== false)) {
                        if (typeof target.get_transformed_position === 'function') {
                            const [ax, ay] = target.get_transformed_position();
                            let aw = 0, ah = 0;
                            if (typeof target.get_transformed_size === 'function') {
                                try { [aw, ah] = target.get_transformed_size(); } catch (e) {}
                            }
                            if (aw <= 0) aw = target.get_width?.() ?? target.width ?? 0;
                            if (ah <= 0) ah = target.get_height?.() ?? target.height ?? 0;
                            if (aw > 0 && ah > 0 && x >= ax - 6 && x <= ax + aw + 6 && y >= ay - 6 && y <= ay + ah + 10) return true;
                        }
                    }
                }
            } catch (e) {}
        }
        return false;
    }

    _handleLeaveGraceTrigger() {
        if (this._destroyed || this._isPinned) return;

        // 1. Media card / dropdown lifecycle:
        // When pointer leaves the indicator and card, close the media card / dropdown
        const pointerOverCard = this._isPointerOverCard() || this._mediaCard?.isPointerOver?.();
        const pointerOverIndicator = this._isPointerOverIndicator();
        const pointerOverMediaChip = this._isPointerOverMediaChip();
        const isDraggingOrSeeking = Boolean(this._mediaCard?._waveArea?._dragging || this._mediaManager?.isSeeking?.());

        if (this._isMediaDisplay) {
            if (!pointerOverCard && !pointerOverMediaChip && !isDraggingOrSeeking) {
                if (this._mediaCard?._openTimerId) {
                    GLib.source_remove(this._mediaCard._openTimerId);
                    this._mediaCard._openTimerId = 0;
                }
                this._mediaCard?.hideCard?.();
            }
        } else if (this.isDropdownOpen()) {
            if (this._openIdlePopoverMode === null && !this._isPointerOverDropdown() && !pointerOverIndicator) {
                this.closeDropdown();
            }
        }

        // 2. If pointer is still in menu zone, over indicator, over card, or dragging/seeking, do not collapse
        if (this._isPointerInZone || pointerOverIndicator || pointerOverCard || this._isPointerOverDropdown() || isDraggingOrSeeking) return;
        if (this._panelView === 'menu' && this._appMenuButton && typeof this._appMenuButton.isAnyMenuOpen === 'function' && this._appMenuButton.isAnyMenuOpen()) return;

        this._setChipCompressed(false);
        this._pinChipWidth(false);
        this._menuZonePresentation = 'full';
        if (this._mode === 'hover') {
            this.setExpanded(false);
        }

        // A selected status view stays visible after the pointer leaves; only
        // its hover cards, dropdowns, and hover expansion follow pointer state.
        if (this._panelView !== 'menu')
            return;

        if (this._isHidden && this.getHideReturnTrigger() === 'zone-leave') {
            this.hideChipIn();
        }
        this._syncMenuZone();
    }

    /**
     * Whether the pointer currently sits over the open task dropdown. Moving
     * from the chip to the panel must not close it mid-transit.
     *
     * @returns {boolean}
     */
    _isPointerOverDropdown() {
        if (!this._isDropdownOpen || !this.menu?.actor)
            return false;
        if (this.menu.actor.hover)
            return true;
        try {
            if (typeof global !== 'undefined' && global.get_pointer &&
                typeof this.menu.actor.get_transformed_position === 'function') {
                const [x, y] = global.get_pointer();
                const [ax, ay] = this.menu.actor.get_transformed_position();
                let aw = 0, ah = 0;
                try { [aw, ah] = this.menu.actor.get_transformed_size(); } catch (e) {}
                if (x >= ax && x <= ax + aw && y >= ay && y <= ay + ah)
                    return true;
            }
        } catch (e) {}
        return false;
    }

    _cancelCardDwellTimer() {
        if (this._cardDwellTimerId) {
            GLib.source_remove(this._cardDwellTimerId);
            this._cardDwellTimerId = 0;
        }
    }

    _cancelLeaveGraceTimer() {
        if (this._leaveGraceTimerId) {
            GLib.source_remove(this._leaveGraceTimerId);
            this._leaveGraceTimerId = 0;
        }
    }

    _clearStaggerTimers() {
        for (const id of this._staggerTimerIds) {
            try { GLib.source_remove(id); } catch (e) {}
        }
        this._staggerTimerIds = [];
    }

    onFocusEnter() {
        if (this._destroyed)
            return;
        if (this._suppressMediaFocusCard) {
            this._suppressMediaFocusCard = false;
            return;
        }
        this._syncIndicatorDisplay();
        if (this._isMediaDisplay && this._allowsMediaInCurrentView() &&
            this._readMediaSetting('media-hover-popover', true))
            this._mediaCard?.showForKeyboardActor?.(this, this._mediaTrack, this._mediaPlaybackStatus);
    }

    onFocusLeave() {
        if (!this._destroyed)
            this._mediaCard?.scheduleKeyboardFocusClose?.();
    }

    suppressNextKeyboardCardOpen() {
        this._suppressMediaFocusCard = true;
    }

    isDescendantOf(child, parent) {
        if (!child || !parent) return false;
        let current = child;
        while (current) {
            if (current === parent) return true;
            if (typeof current.get_parent === 'function') {
                current = current.get_parent();
            } else if (current._parent !== undefined) {
                current = current._parent;
            } else {
                break;
            }
        }
        return false;
    }

    _isChildButton(actor) {
        if (!actor) return false;
        return actor === this ||
               actor === this._box ||
               actor === this._mediaChip ||
               this.isDescendantOf(actor, this._box) ||
               this.isDescendantOf(actor, this._mediaChip) ||
               this.isDescendantOf(actor, this);
    }

    _handleSliderToggleClicked() {
        this._childClickInProgress = true;
        try {
            this.toggleSlider();
        } finally {
            this._childClickInProgress = false;
        }
    }

    _handleActionButtonClicked() {
        this._childClickInProgress = true;
        try {
            this.toggleDropdown();
        } finally {
            this._childClickInProgress = false;
        }
    }

    toggleSlider() {
        if (this._destroyed) return;
        this.setExpanded(!this._isExpanded);
    }

    setExpanded(expanded) {
        if (this._destroyed) return;
        const flag = Boolean(expanded);
        if (this._isExpanded === flag) return;

        this._isExpanded = flag;
        if (this._isExpanded && this._activeTask) {
            this._expandedText = this.formatExpandedTelemetry(this._activeTask, this.getAppLabel());
        }

        this._updateUiComponents();
    }

    // ---------------------------------------------------------------------
    // Center Clock Collision Guard & Width Clamping
    // ---------------------------------------------------------------------

    calculateAvailableSpace() {
        let centerBoxX = null;
        if (this._options?.centerBoxX !== undefined) {
            centerBoxX = this._options.centerBoxX;
        } else if (Main?.panel?._centerBox) {
            try {
                if (typeof Main.panel._centerBox.get_transformed_position === 'function') {
                    const [x] = Main.panel._centerBox.get_transformed_position();
                    centerBoxX = x;
                } else if (Main.panel._centerBox.x !== undefined) {
                    centerBoxX = Main.panel._centerBox.x;
                }
            } catch (e) {}
        }

        let indicatorX = 0;
        let indicatorWidth = 0;
        try {
            if (typeof this.get_transformed_position === 'function') {
                const [x] = this.get_transformed_position();
                indicatorX = x;
            } else if (this.x !== undefined) {
                indicatorX = this.x;
            }
            if (typeof this.get_width === 'function') {
                indicatorWidth = this.get_width();
            } else if (this.width !== undefined) {
                indicatorWidth = this.width;
            }
        } catch (e) {}

        if (centerBoxX !== null && Number.isFinite(centerBoxX)) {
            const MARGIN = 16;
            let telemetryWidth = 0;
            if (this._isExpanded && this._telemetryLabelWidget) {
                if (typeof this._telemetryLabelWidget.get_width === 'function') {
                    telemetryWidth = this._telemetryLabelWidget.get_width();
                } else if (this._telemetryLabelWidget.width !== undefined) {
                    telemetryWidth = this._telemetryLabelWidget.width;
                }
            }
            const baseWidth = Math.max(0, indicatorWidth - telemetryWidth);
            const available = Math.max(0, centerBoxX - (indicatorX + baseWidth) - MARGIN);
            return available;
        }
        return 300;
    }

    clampTelemetryWidth(targetWidth, maxAvailable = null) {
        const avail = maxAvailable !== null ? maxAvailable : this.calculateAvailableSpace();
        const width = Number(targetWidth) || 0;
        return Math.max(0, Math.min(width, Math.max(0, avail)));
    }

    truncateTelemetry(text, maxChars = null, maxWidth = null, charWidth = 8) {
        if (!text || typeof text !== 'string') return '';
        const limit = maxChars !== null
            ? maxChars
            : (maxWidth !== null ? Math.floor(maxWidth / charWidth) : text.length);
        // A label that is nothing but "..." renders as three bare dots in the
        // panel — indistinguishable from a kebab-menu affordance next to the
        // real ⋮ button (the 2026-10-25/26 "useless duplicated dots"
        // reports). No budget or a budget smaller than the ellipsis means
        // there is no room for telemetry at all: show nothing.
        if (limit <= 0) return '';
        if (text.length <= limit) return text;
        const keep = limit - 3;
        if (keep <= 0) return '';
        return text.substring(0, keep) + '…';
    }

    // ---------------------------------------------------------------------
    // Dropdown Menu Generation & Action Handlers
    // ---------------------------------------------------------------------

    /**
     * Click and keyboard path for the media card.
     *
     * Hover and key focus already open the floating card (onPointerEnter /
     * onFocusEnter), but with 'media-hover-popover' disabled there was no way
     * to reach the card's controls at all: the label used to swallow every
     * click. Clicking now toggles it, so no action in the card is hover-only.
     *
     * @returns {void}
     */
    toggleMediaCard() {
        if (this._destroyed || !this._isMediaDisplay)
            return;
        if (this._mediaCard?.isOpen?.()) {
            this._hideMediaCard();
        } else {
            // A panel click opens a transient card. It remains interactive
            // while the pointer is on the chip/card, then leaves with the
            // pointer; keyboard pinning remains an explicit F10 action.
            this._isPinned = false;
            this._mediaCard?.showForActor?.(this, this._mediaTrack, this._mediaPlaybackStatus, { immediate: true });
        }
    }

    /**
     * Dismisses the media card and releases the pin that kept it alive.
     *
     * Every path that closes the card goes through here, otherwise a pin taken
     * by a click outlives the card it pinned and the indicator can never be
     * pinned or unpinned by F10 again.
     *
     * @returns {void}
     */
    _hideMediaCard() {
        // Only an actually open card owns the pin. A display refresh that finds
        // no media must not clear a pin held by the dropdown or the task card.
        const cardWasOpen = Boolean(this._mediaCard?.isOpen?.());
        this._mediaCard?.hideCard?.();
        if (cardWasOpen)
            this._isPinned = false;
    }

    /**
     * Builds the screen-reader name for the panel indicator.
     *
     * A visible label of "42% · 4m" tells a screen-reader user nothing, so the
     * accessible name spells out the task, the percentage and the estimate.
     *
     * @returns {void}
     */
    _updateAccessibleName() {
        if (this._destroyed)
            return;

        if (this._isMediaDisplay) {
            const track = this._mediaTrack;
            const title = track?.title || this._labelText?.trim() || '';
            const artist = track?.artist ? ` by ${track.artist}` : '';
            const status = this._mediaPlaybackStatus === 'Playing' ? 'Playing' : this._mediaPlaybackStatus === 'Paused' ? 'Paused' : '';
            this.accessible_name = [title + artist, status].filter(Boolean).join(', ');
            return;
        }

        const emptyState = this._getEmptyStateInfo();
        if (emptyState) {
            const idleMode = this.getIdlePopoverMode();
            if (idleMode === 'tasks')
                this.accessible_name = 'No active tasks, show recent tasks';
            else if (idleMode === 'mpris')
                this.accessible_name = 'No media activity, show recently played';
            else
                this.accessible_name = emptyState.text;
            return;
        }

        const task = this._activeTask;
        if (!task) {
            this.accessible_name = this._isCompleted ? 'Task completed' : '';
            return;
        }

        const appLabel = this.getAppLabel?.() || task.appLabel || '';
        const name = [appLabel, task.title || task.summary].filter(Boolean).join(' ');
        if (this._isCompleted || task.state === 'completed') {
            this.accessible_name = `${name || 'Task'} completed`;
            return;
        }

        const parts = [name || 'Task in progress'];
        const raw = Number(task.progress);
        if (task.indeterminate || !Number.isFinite(raw)) {
            parts.push('progress unknown');
        } else {
            const value = Math.max(0, raw);
            parts.push(`${Math.min(100, Math.round(value > 1.0 ? value : value * 100))} percent`);
        }
        if (task.etaText)
            parts.push(`about ${String(task.etaText).replace(/\s*left$/i, '').trim()} left`);
        this.accessible_name = parts.join(', ');
    }

    getRevealDurationMs() {
        if (this._shouldReduceMotion()) return 0;
        try {
            const val = this._settings?.get_int('task-indicator-reveal-ms');
            return (val !== null && val !== undefined) ? val : DEFAULT_REVEAL_MS;
        } catch (e) {
            return DEFAULT_REVEAL_MS;
        }
    }

    getRevealStyle() {
        try {
            return this._settings?.get_string('task-indicator-reveal') || 'slide-fade';
        } catch (e) {
            return 'slide-fade';
        }
    }

    _bindInterfaceSettings() {
        if (this._destroyed || this._interfaceSettingsSignalId || !this._interfaceSettings ||
            typeof this._interfaceSettings.connect !== 'function') {
            return;
        }
        try {
            this._interfaceSettingsSignalId = this._interfaceSettings.connect('changed::enable-animations', () => {
                if (this._destroyed)
                    return;
                this._updateUiComponents();
            });
        } catch (e) {
            this._interfaceSettingsSignalId = 0;
        }
    }

    _shouldReduceMotion() {
        const respectReducedMotion = this._settings?.get_boolean('task-indicator-reduced-motion') ?? true;
        if (!respectReducedMotion) {
            return false;
        }

        if (this._interfaceSettings) {
            try {
                if (typeof this._interfaceSettings.get_boolean === 'function') {
                    return !this._interfaceSettings.get_boolean('enable-animations');
                }
            } catch (e) {}
        }

        try {
            if (Clutter?.Settings?.get_default) {
                const cs = Clutter.Settings.get_default();
                if (cs && 'enable_animations' in cs) {
                    return !cs.enable_animations;
                }
            }
        } catch (e) {}

        try {
            if (!this._interfaceSettings && Gio?.Settings) {
                this._interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
                this._bindInterfaceSettings();
                return !this._interfaceSettings.get_boolean('enable-animations');
            }
        } catch (e) {}

        return false;
    }

    _revealWithMotion(actor, options = {}) {
        if (!actor) return;
        const duration = options.duration ?? this.getRevealDurationMs();
        const style = options.style ?? this.getRevealStyle();

        if (this._shouldReduceMotion() || duration <= 0 || style === 'none') {
            actor.opacity = 255;
            if (typeof actor.show === 'function') actor.show();
            actor.visible = true;
            options.onComplete?.();
            return;
        }

        actor.opacity = 0;
        if (typeof actor.show === 'function') actor.show();
        actor.visible = true;

        const easeParams = {
            opacity: 255,
            duration,
            mode: Clutter?.AnimationMode?.EASE_OUT_CUBIC ?? 32,
        };
        if (options.onComplete) {
            easeParams.onComplete = options.onComplete;
        }

        if (typeof actor.ease === 'function') {
            actor.ease(easeParams);
        } else {
            actor.opacity = 255;
            options.onComplete?.();
        }
    }

    _dismissWithMotion(actor, options = {}) {
        if (!actor) return;
        const duration = options.duration ?? (this._shouldReduceMotion() ? 0 : this.getRevealDurationMs());

        if (this._shouldReduceMotion() || duration <= 0) {
            actor.opacity = 0;
            if (typeof actor.hide === 'function') actor.hide();
            actor.visible = false;
            options.onComplete?.();
            return;
        }

        const easeParams = {
            opacity: 0,
            duration,
            mode: Clutter?.AnimationMode?.EASE_OUT_CUBIC ?? 32,
            onComplete: () => {
                if (typeof actor.hide === 'function') actor.hide();
                actor.visible = false;
                options.onComplete?.();
            },
        };

        if (typeof actor.ease === 'function') {
            actor.ease(easeParams);
        } else {
            actor.opacity = 0;
            if (typeof actor.hide === 'function') actor.hide();
            actor.visible = false;
            options.onComplete?.();
        }
    }

    _revealMenuWithMotion(menuActor, durationMs = null) {
        if (!menuActor) return;
        const duration = durationMs ?? this.getRevealDurationMs();
        if (this._shouldReduceMotion() || duration <= 0) {
            menuActor.opacity = 255;
            return;
        }
        menuActor.opacity = 0;
        if (typeof menuActor.ease === 'function') {
            menuActor.ease({
                opacity: 255,
                duration,
                mode: Clutter?.AnimationMode?.EASE_OUT_CUBIC ?? 32,
            });
        } else {
            menuActor.opacity = 255;
        }
    }

    _staggerMenuItems(items, stepMs = ITEM_STAGGER_MS) {
        if (!Array.isArray(items) || items.length === 0) return;
        this._clearStaggerTimers();

        if (this._shouldReduceMotion()) {
            for (const item of items) {
                const actor = item.actor || item;
                if (actor) {
                    actor.opacity = 255;
                    if (typeof actor.show === 'function') actor.show();
                    actor.visible = true;
                }
            }
            return;
        }

        const totalDuration = this.getRevealDurationMs();
        items.forEach((item, index) => {
            const actor = item.actor || item;
            if (!actor) return;
            actor.opacity = 0;
            const delay = index * stepMs;
            if (delay === 0) {
                this._revealWithMotion(actor, { duration: Math.max(60, totalDuration) });
            } else {
                const timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                    const idx = this._staggerTimerIds.indexOf(timerId);
                    if (idx !== -1) this._staggerTimerIds.splice(idx, 1);
                    if (this._destroyed) return GLib.SOURCE_REMOVE;
                    this._revealWithMotion(actor, { duration: Math.max(60, totalDuration - delay) });
                    return GLib.SOURCE_REMOVE;
                });
                this._staggerTimerIds.push(timerId);
            }
        });
    }

    // ---------------------------------------------------------------------
    // Hide Indicator Motion & Contention Arbitration
    // ---------------------------------------------------------------------

    get isHidden() {
        return Boolean(this._isHidden);
    }

    get isCompressed() {
        return Boolean(this._isCompressed);
    }

    get isMenuActionInProgress() {
        return Boolean(this._menuActionInProgress);
    }

    set isMenuActionInProgress(val) {
        this._menuActionInProgress = Boolean(val);
    }

    // Backward compatibility aliases for yank
    get isYanked() {
        return this.isHidden;
    }

    set isYanked(val) {
        this._isHidden = Boolean(val);
    }

    yankChipOut() {
        return this.hideChipOut();
    }

    yankChipIn() {
        return this.hideChipIn();
    }

    handleYankReturnClick() {
        return this.handleHideReturnClick();
    }

    isYankEnabled() {
        return this.isHideEnabled();
    }

    getYankReturnTrigger() {
        return this.getHideReturnTrigger();
    }

    get _chipActor() {
        return this._customChipActor || this._box || this;
    }

    set _chipActor(actor) {
        this._customChipActor = actor;
    }

    get _hideEnabled() {
        if (this._customHideEnabled !== undefined)
            return this._customHideEnabled;
        if (this._settings) {
            try {
                return this._settings.get_boolean('indicator-hide-on-hover');
            } catch (e) {}
        }
        return false;
    }

    set _hideEnabled(val) {
        this._customHideEnabled = Boolean(val);
        if (!this._customHideEnabled && this._isHidden) {
            this.hideChipIn();
        }
    }

    isHideEnabled() {
        return this._hideEnabled;
    }

    getHideReturnTrigger() {
        if (this._customHideReturn !== undefined)
            return this._customHideReturn;
        if (this._settings) {
            try {
                return this._settings.get_string('indicator-hide-return') || 'zone-leave';
            } catch (e) {}
        }
        return 'zone-leave';
    }

    get _hideReturnTrigger() {
        return this.getHideReturnTrigger();
    }

    set _hideReturnTrigger(val) {
        this._customHideReturn = val;
    }

    _hasActiveTask() {
        if (this._activeTask) return true;
        if (this._activeTaskId) return true;
        if (this._isCompleted) return true;
        if (this._taskManager) {
            try {
                const tasks = this._taskManager.getAllActiveTasks?.() ?? [];
                if (tasks.length > 0) return true;
            } catch (e) {}
        }
        return false;
    }

    isCardOpen() {
        if (this._mediaCard) {
            if (typeof this._mediaCard.isOpen === 'function' && this._mediaCard.isOpen())
                return true;
            if (this._mediaCard.visible)
                return true;
        }
        if (this._floatingCardActor) {
            if (typeof this._floatingCardActor.isOpen === 'function' && this._floatingCardActor.isOpen())
                return true;
            if (this._floatingCardActor.visible)
                return true;
        }
        if (typeof this.isDropdownOpen === 'function' && this.isDropdownOpen())
            return true;
        return false;
    }

    hideChipOut() {
        if (this._destroyed || this._isHidden)
            return;
        if (!this._hideEnabled || this.isCardOpen() || this._mediaCard?._openTimerId || this._isPointerOverCard() || this._isPointerOverIndicator())
            return;
        if (this._menuActionInProgress)
            return;
        if (this._mediaManager) {
            try {
                if (typeof this._mediaManager.isSeeking === 'function' && this._mediaManager.isSeeking())
                    return;
            } catch (e) {}
        }
        // Clear any compressed state first: the natural width below must be the
        // uncompressed width, or the chip restores narrower than it started.
        this._setChipCompressed(false);
        this._pinChipWidth(false);
        this._chipActor.remove_all_transitions?.();
        let currentPrefWidth = 120;
        if (this._isMediaDisplay && this._mediaChip) {
            currentPrefWidth = typeof this._mediaChip.get_preferred_width === 'function'
                ? this._mediaChip.get_preferred_width(-1)[1]
                : (this._mediaChip.width || 120);
        } else {
            currentPrefWidth = typeof this._chipActor.get_preferred_width === 'function'
                ? this._chipActor.get_preferred_width(-1)[1]
                : (this._chipActor._naturalWidth ?? this._chipActor.width ?? 120);
        }
        if (currentPrefWidth > 0) {
            this._hideNaturalWidth = currentPrefWidth;
        }

        this._isHidden = true;
        this._syncMenuZone();
        this._chipActor.add_style_class_name?.('fuhgawz-chip-hidden');
        this.add_style_class_name?.('fuhgawz-chip-hidden');
        if (this._shouldReduceMotion()) {
            this._chipActor.opacity = 0;
            this._chipActor.width = 0;
            this.visible = false;
            if (this !== this._chipActor) {
                this.opacity = 0;
                if (typeof this.set_width === 'function') this.set_width(0); else this.width = 0;
            }
            return;
        }
        this._chipActor.ease({
            width: 0,
            opacity: 0,
            duration: 160,
            mode: Clutter?.AnimationMode?.EASE_OUT_CUBIC ?? 32,
            onComplete: () => {
                if (this._isHidden) {
                    this.visible = false;
                    if (this !== this._chipActor) {
                        this.opacity = 0;
                        if (typeof this.set_width === 'function') this.set_width(0); else this.width = 0;
                    }
                }
            },
        });
    }

    hideChipIn() {
        if (!this._isHidden)
            return;
        this._isHidden = false;
        this._chipActor.remove_style_class_name?.('fuhgawz-chip-hidden');
        this.remove_style_class_name?.('fuhgawz-chip-hidden');
        if (this.hasLiveIndicator()) {
            this.visible = true;
            this.show?.();
            if (this !== this._chipActor) {
                this.opacity = 255;
                if (typeof this.set_width === 'function') this.set_width(-1); else this.width = -1;
            }
        }
        this._syncMenuZone();
        this._chipActor.remove_all_transitions?.();
        const naturalWidth = this._hideNaturalWidth || (typeof this._chipActor.get_preferred_width === 'function'
            ? this._chipActor.get_preferred_width(-1)[1]
            : (this._chipActor._naturalWidth ?? this._chipActor.width ?? 120));
        if (this._shouldReduceMotion() || !this.hasLiveIndicator()) {
            this._chipActor.width = naturalWidth;
            this._chipActor.opacity = 255;
            if (typeof this._chipActor.set_width === 'function') {
                this._chipActor.set_width(-1);
            } else {
                this._chipActor.width = -1;
            }
            if (this !== this._chipActor) {
                this.opacity = 255;
                if (typeof this.set_width === 'function') this.set_width(-1); else this.width = -1;
            }
            if (this.hasLiveIndicator() && this._isPointerOverIndicator()) {
                this.onPointerEnter();
            }
            return;
        }
        this._chipActor.ease({
            width: naturalWidth,
            opacity: 255,
            duration: 200,
            mode: Clutter?.AnimationMode?.EASE_IN_CUBIC ?? 31,
            onComplete: () => {
                if (typeof this._chipActor.set_width === 'function') {
                    this._chipActor.set_width(-1);
                } else {
                    this._chipActor.width = -1;
                }
                if (this !== this._chipActor) {
                    this.opacity = 255;
                    if (typeof this.set_width === 'function') this.set_width(-1); else this.width = -1;
                }
                if (this.hasLiveIndicator() && this._isPointerOverIndicator()) {
                    this.onPointerEnter();
                }
            },
        });
    }

    /**
     * Whether a live indicator (active file task or displayable media) is currently running.
     *
     * @returns {boolean}
     */
    hasLiveIndicator() {
        if (this._destroyed) return false;
        const hasTask = Boolean(this._enabled && (this._hasActiveTask() || this._isCompleted));
        const hasMedia = this._hasDisplayableMedia();
        if (this._panelViewManaged) {
            if (this.isHybridMenuActive())
                return hasTask || hasMedia;
            if (this._panelView === 'mpris')
                return hasMedia;
            if (this._panelView === 'tasks')
                return hasTask;
            return false;
        }
        return hasTask || hasMedia;
    }

    /**
     * The pointer entered the app menu zone.
     *
     * The live indicator stays on screen: the menu is the thing that gets out of
     * the way, never the indicator. The chip only compresses so the menu has
     * room, and the media card opens as before.
     *
     * @returns {void}
     */
    onMenuZoneEnter() {
        if (this._destroyed) return;
        if (!this._usesMenuZoneSharing()) {
            this._stopMenuZoneTracking();
            this._isPointerInZone = false;
            if (this._panelView === 'menu')
                this._syncMenuZone();
            return;
        }
        this._beginMenuZoneTracking();
        this._isPointerInZone = true;
        this._cancelLeaveGraceTimer();
        if (this._panelView !== 'menu')
            return;
        this._syncMenuZone();
        if (!this.hasLiveIndicator())
            return;

        const pointerOverTrigger = this._isMediaDisplay
            ? this._isPointerOverMediaChip()
            : this._isPointerOverIndicator();
        if (pointerOverTrigger) {
            // A direct chip hover is stronger than the sibling menu state.
            this._menuZonePresentation = 'full';
            this.onPointerEnter();
            return;
        }

        this._menuZonePresentation = this._hideEnabled ? 'hidden' : 'compact';
        this._applyMenuZonePresentation();
    }

    /**
     * The pointer entered the AppMenuButton (which hosts the application title
     * and live indicator).
     *
     * Entering AppMenuButton reveals the global menu zone beside it, but NEVER
     * triggers chip hide-out: the indicator is embedded inside AppMenuButton,
     * so entering AppMenuButton means the user is viewing or hovering the
     * indicator.
     *
     * @returns {void}
     */
    onAppMenuEnter() {
        if (this._destroyed) return;
        if (!this._usesMenuZoneSharing()) {
            this._stopMenuZoneTracking();
            this._isPointerInZone = false;
            if (this._panelView === 'menu')
                this._syncMenuZone();
            return;
        }
        this._beginMenuZoneTracking();
        this._isPointerInZone = true;
        this._cancelLeaveGraceTimer();
        if (this._panelView !== 'menu')
            return;
        this._syncMenuZone();
        const directMediaChipEnter = this._isMediaDisplay && this._isPointerOverMediaChip();
        if (directMediaChipEnter) {
            this._menuZonePresentation = 'full';
            this.onPointerEnter();
            return;
        }
        // Preserve the pre-Task-3 task-chip contract: hovering its unified
        // AppMenuButton host is equivalent to entering the task chip itself.
        // Media title-only hover deliberately does not use this branch.
        if (!this._isMediaDisplay && this._isPointerOverIndicator()) {
            this.onPointerEnter();
            return;
        }
        // AppMenuButton is a sibling of the global-menu items. Preserve the
        // presentation those items selected; only a fresh entry (which is
        // still 'full') should show the complete media chip here.
        this._applyMenuZonePresentation();
    }

    /**
     * Applies the presentation chosen for the combined AppMenu/global-menu
     * hover zone. Keeping this in one place prevents sibling enter events from
     * hide/reveal or compress/expand oscillations.
     *
     * @returns {void}
     */
    _applyMenuZonePresentation() {
        if (this._destroyed || !this.hasLiveIndicator())
            return;

        if (this._menuZonePresentation === 'hidden') {
            if (this._mediaCard?._openTimerId) {
                GLib.source_remove(this._mediaCard._openTimerId);
                this._mediaCard._openTimerId = 0;
            }
            if (!this._isHidden)
                this.hideChipOut();
            return;
        }

        if (this._menuZonePresentation === 'compact') {
            if (this._isHidden)
                this.hideChipIn();
            if (!this._isCompressed)
                this._setChipCompressed(true);
            const shouldPin = !this._isMediaDisplay;
            if (this._chipWidthPinned !== shouldPin)
                this._pinChipWidth(shouldPin);
            return;
        }

        if (this._isHidden)
            this.hideChipIn();
        if (this._isCompressed)
            this._setChipCompressed(false);
        if (this._chipWidthPinned)
            this._pinChipWidth(false);
    }

    /**
     * Brings the global menu back into the panel slot.
     *
     * While the pointer is away the menu is collapsed, not removed: the slot
     * keeps its width, so the live indicator next to it never moves.
     *
     * @returns {void}
     */
    _revealMenuZone() {
        const button = this._appMenuButton;
        if (!button || typeof button.setIdleRevealed !== 'function')
            return;
        button.setIdleRevealed(true);
    }

    /**
     * The single decision point for whether the global menu is visible.
     *
     * The menu collapses only while the live indicator actually owns the
     * slot: a live indicator exists AND the pointer is away AND the chip is
     * on screen. Any other combination — no indicator, pointer in the zone,
     * a pinned/dropdown state, or a chip hidden by indicator-hide-on-hover —
     * reveals the menu. Before this existed, reveal/collapse calls were
     * scattered across hover handlers, hide animations and completion
     * timers, which raced and left the slot showing nothing but the app
     * icon (see the 2026-10-25 screencast).
     *
     * @returns {void}
     */
    _syncMenuZone() {
        if (this._destroyed) return;
        if (this._panelView !== 'menu') {
            this._collapseMenuZone();
            return;
        }
        if (!this._usesMenuZoneSharing()) {
            this._revealMenuZone();
            return;
        }
        const chipOwnsSlot = this._menuIdleHideEnabled &&
            this.hasLiveIndicator() &&
            !this._isPointerInZone &&
            !this._isPinned &&
            !this.isCardOpen() &&
            !this._isHidden &&
            this._chipDisplayed();
        if (chipOwnsSlot)
            this._collapseMenuZone();
        else
            this._revealMenuZone();
    }

    setPanelView(view) {
        if (!PANEL_MODES.includes(view))
            return;
        const wasManaged = this._panelViewManaged;
        this._panelViewManaged = true;
        if (wasManaged && this._panelView === view) {
            this._applyPanelViewPlacement();
            this._updateUiComponents();
            this._syncVisibility();
            return;
        }
        this._panelView = view;
        this._applyPanelViewPlacement();

        this._menuZonePresentation = 'full';
        this._isPointerInZone = false;
        this._stopMenuZoneTracking();
        this._cancelLeaveGraceTimer();
        if (this._isHidden)
            this.hideChipIn();
        this._setChipCompressed(false);
        this._pinChipWidth(false);

        if (!this._allowsMediaInCurrentView())
            this._hideMediaCard();
        if (this.isDropdownOpen?.() || this.menu?.isOpen) {
            this._openIdlePopoverMode = null;
            this.closeDropdown?.({ immediate: true });
        }
        this.menu?.removeAll?.();
        if (!this._allowsTasksInCurrentView()) {
            this._cancelCardDwellTimer();
            if (this._mode === 'hover')
                this.setExpanded(false);
        }

        this._updateUiComponents();
        this._syncVisibility();
        this._syncMenuZone();
    }

    _beginMenuZoneTracking() {
        const currentBounds = this._captureMenuZoneBounds();
        if (currentBounds) {
            if (!this._menuZoneBounds) {
                this._menuZoneBounds = currentBounds;
            } else {
                this._menuZoneBounds = {
                    left: Math.min(this._menuZoneBounds.left, currentBounds.left),
                    top: Math.min(this._menuZoneBounds.top, currentBounds.top),
                    right: Math.max(this._menuZoneBounds.right, currentBounds.right),
                    bottom: Math.max(this._menuZoneBounds.bottom, currentBounds.bottom),
                };
            }
        }
        if (!this._menuZoneBounds || this._menuZoneMotionSignalId || typeof global === 'undefined' || !global.stage?.connect)
            return;
        try {
            this._menuZoneMotionSignalId = global.stage.connect('motion-event', (_stage, event) => {
                let x = -1;
                let y = -1;
                try {
                    const coords = event?.get_coords?.();
                    x = coords?.[0] ?? -1;
                    y = coords?.[1] ?? -1;
                } catch (e) {}
                if (x < 0 || y < 0) {
                    try { [x, y] = global.get_pointer(); } catch (e) {}
                }
                if (!this._pointInsideMenuZoneBounds(x, y)) {
                    this._isPointerInZone = false;
                    this._stopMenuZoneTracking();
                    this.onPointerLeave();
                }
                return Clutter?.EVENT_PROPAGATE ?? false;
            });
        } catch (e) {
            this._menuZoneMotionSignalId = 0;
        }
    }

    _captureMenuZoneBounds() {
        const globalMenu = this._appMenuButton?._globalMenu;
        const activeCount = globalMenu?._activeSlotIndex ?? 0;
        const actors = [this._appMenuButton];
        for (const slot of (globalMenu?._buttonPool || []).slice(0, activeCount))
            actors.push(slot);
        actors.push(...(globalMenu?._overflowButtons || []));

        let left = Infinity;
        let top = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        for (const actor of actors.filter(Boolean)) {
            try {
                const [x, y] = actor.get_transformed_position();
                const [width, height] = actor.get_transformed_size();
                if (width <= 0 || height <= 0)
                    continue;
                left = Math.min(left, x);
                top = Math.min(top, y);
                right = Math.max(right, x + width);
                bottom = Math.max(bottom, y + height);
            } catch (e) {}
        }
        if (!Number.isFinite(left))
            return null;
        const padding = 12;
        return { left: left - padding, top: top - padding, right: right + padding, bottom: bottom + padding };
    }

    _pointInsideMenuZoneBounds(px = null, py = null) {
        if (!this._menuZoneBounds)
            return false;
        let x = px;
        let y = py;
        if (x === null || y === null || x < 0 || y < 0) {
            if (typeof global === 'undefined' || !global.get_pointer)
                return false;
            try { [x, y] = global.get_pointer(); } catch (e) { return false; }
        }
        const bounds = this._menuZoneBounds;
        return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    }

    _stopMenuZoneTracking() {
        if (this._menuZoneMotionSignalId && typeof global !== 'undefined' && global.stage) {
            try { global.stage.disconnect(this._menuZoneMotionSignalId); } catch (e) {}
            this._menuZoneMotionSignalId = 0;
        }
        this._menuZoneBounds = null;
    }

    /**
     * Whether the chip is actually presented to the user right now, as
     * opposed to existing but hidden.
     *
     * @returns {boolean}
     */
    _chipDisplayed() {
        if (this._placement === 'standalone')
            return true;
        const hasTaskContent = Boolean(this._activeTask || this._isCompleted);
        return Boolean((this._enabled && hasTaskContent) || this._isMediaDisplay);
    }

    _collapseMenuZone() {
        if (!this.hasLiveIndicator())
            return;
        const button = this._appMenuButton;
        if (!button || typeof button.setIdleRevealed !== 'function')
            return;
        if (this._menuIdleHideEnabled)
            button.setIdleRevealed(false);
    }

    get _menuIdleHideEnabled() {
        if (this._customMenuIdleHide !== undefined)
            return Boolean(this._customMenuIdleHide);
        if (this._destroyed)
            return false;
        if (!this._settings)
            return false;
        return Boolean(this._settings.get_boolean('menu-hide-when-idle'));
    }

    setMenuIdleHidden(hidden = true) {
        if (this._destroyed)
            return;
        const button = this._appMenuButton;
        if (button && typeof button.setIdleRevealDuration === 'function')
            button.setIdleRevealDuration(this.getRevealDurationMs());
        this._collapseMenuZone();
    }

    onMenuZoneLeave(options = {}) {
        if (this._destroyed || this._isPinned) return;
        if (!this._usesMenuZoneSharing()) {
            this._isPointerInZone = false;
            this._stopMenuZoneTracking();
            if (this._panelView === 'menu') {
                this._menuZonePresentation = 'full';
                this._setChipCompressed(false);
                this._pinChipWidth(false);
                this._syncMenuZone();
            }
            return;
        }

        // A width transition can move sibling panel buttons away from a
        // stationary pointer. Treat that as one continuous hover zone until
        // the pointer actually leaves the area captured on entry.
        if (this._pointInsideMenuZoneBounds()) {
            this._isPointerInZone = true;
            this._cancelLeaveGraceTimer();
            return;
        }

        this._isPointerInZone = false;
        this._stopMenuZoneTracking();
        if (this._panelView !== 'menu') {
            this._cancelLeaveGraceTimer();
            return;
        }
        if (this.hasLiveIndicator()) {
            // A leave can be immediately followed by the other sibling's
            // enter-event. Let the grace handler prove the combined zone was
            // actually left before restoring the full presentation.
            this.onPointerLeave(options);
        } else {
            this._cancelLeaveGraceTimer();
            this._menuZonePresentation = 'full';
            if (this._isHidden)
                this.hideChipIn();
            this._setChipCompressed(false);
            this._pinChipWidth(false);
            this._syncMenuZone();
        }
    }

    /**
     * Compresses the chip to glyph and elapsed time while the reserved menu zone
     * is entered and hide is off. The class is the whole point of the flag:
     * without it the state is invisible and the chip never compresses.
     *
     * @param {boolean} compressed - whether the chip is in the compressed state
     * @returns {void}
     */
    _setChipCompressed(compressed) {
        const next = Boolean(compressed);
        if (this._isCompressed === next)
            return;
        this._isCompressed = next;
        if (this._isCompressed)
            this.add_style_class_name?.('fuhgawz-chip-compressed');
        else
            this.remove_style_class_name?.('fuhgawz-chip-compressed');
        this._updateUiComponents();
    }

    /**
     * Freezes the chip's width while the pointer is over it.
     *
     * Live telemetry rewrites the labels once a second, and every rewrite
     * re-measures the chip, so the ⋮ button at its end drifted a few pixels
     * each second — right when someone is trying to click it. While hovered
     * the chip keeps the width it had on entry (overflow ellipsized) and
     * returns to natural sizing when the pointer leaves the zone.
     *
     * @param {boolean} pinned
     * @returns {void}
     */
    _pinChipWidth(pinned) {
        if (this._isMediaDisplay) {
            this._chipWidthPinned = false;
            if (this._chipActor) {
                if (typeof this._chipActor.set_width === 'function') {
                    this._chipActor.set_width(-1);
                } else {
                    this._chipActor.width = -1;
                }
            }
            if (this !== this._chipActor) {
                if (typeof this.set_width === 'function') {
                    this.set_width(-1);
                } else {
                    this.width = -1;
                }
            }
            return;
        }
        const chip = this._chipActor;
        if (!chip)
            return;
        if (pinned) {
            if (this._chipWidthPinned)
                return;
            let natural = 0;
            if (typeof chip.get_preferred_width === 'function') {
                try {
                    [, natural] = chip.get_preferred_width(-1);
                } catch (e) {}
            }
            if (!Number.isFinite(natural) || natural <= 0)
                natural = typeof chip.get_width === 'function' ? chip.get_width() : (chip.width ?? 0);
            if (!Number.isFinite(natural) || natural <= 0)
                return;
            this._chipWidthPinned = true;
            if (typeof chip.set_width === 'function') {
                chip.set_width(natural);
            } else {
                chip.width = natural;
            }
            try { chip.clip_to_allocation = true; } catch (e) {}
        } else {
            this._chipWidthPinned = false;
            if (typeof chip.set_width === 'function') {
                chip.set_width(-1);
            } else {
                chip.width = -1;
            }
            if (this !== chip) {
                if (typeof this.set_width === 'function') {
                    this.set_width(-1);
                } else {
                    this.width = -1;
                }
            }
            try { chip.clip_to_allocation = false; } catch (e) {}
        }
    }

    handleHideReturnClick() {
        if (this._isHidden && this.getHideReturnTrigger() === 'click') {
            this.hideChipIn();
        }
    }

    // ---------------------------------------------------------------------
    // Keyboard Pinning (F10 / Esc) & Pinning State Machine
    // ---------------------------------------------------------------------

    get isPinned() {
        return Boolean(this._isPinned);
    }

    set isPinned(val) {
        this._isPinned = Boolean(val);
    }

    pin() {
        this._isPinned = true;
        if (!this.isCardOpen()) {
            if (this._isMediaDisplay && this._allowsMediaInCurrentView()) {
                if (typeof this._mediaCard?.showForKeyboardActor === 'function') {
                    this._mediaCard.showForKeyboardActor(this, this._mediaTrack, this._mediaPlaybackStatus);
                } else if (typeof this._mediaCard?.showForActor === 'function') {
                    this._mediaCard.showForActor(this, this._mediaTrack, this._mediaPlaybackStatus);
                }
            } else if (this.getIdlePopoverMode() !== null ||
                       (!this._isMediaDisplay && this._allowsTasksInCurrentView() &&
                        (this._activeTask || this._isCompleted || this._hasActiveTask()))) {
                this.openDropdown();
            }
        }
    }

    unpin() {
        this._isPinned = false;
    }

    togglePinned() {
        if (this._isPinned) {
            this.unpin();
            this.closeCard();
        } else {
            this.pin();
        }
        return this._isPinned;
    }

    closeCard(options = {}) {
        if (this._isMediaDisplay) {
            this._hideMediaCard();
        }
        if (this._floatingCardActor) {
            if (typeof this._floatingCardActor.hideCard === 'function')
                this._floatingCardActor.hideCard();
            else if (typeof this._floatingCardActor.hide === 'function')
                this._floatingCardActor.hide();
        }
        if (this.isDropdownOpen()) {
            this.closeDropdown(options);
        }
    }

    handleKeyPress(event) {
        if (this._destroyed || !event) return Clutter?.EVENT_PROPAGATE ?? false;

        const symbol = (typeof event.get_key_symbol === 'function')
            ? event.get_key_symbol()
            : (event.keyval ?? event.symbol ?? event.key);
        const state = (typeof event.get_state === 'function')
            ? event.get_state()
            : (event.state ?? event.modifier ?? event.modifiers ?? 0);

        const keyF10 = Clutter?.KEY_F10 ?? 0xffc7;
        const keyEscape = Clutter?.KEY_Escape ?? 0xff1b;
        const mod1Mask = Clutter?.ModifierType?.MOD1_MASK ?? 8;
        const ctrlMask = Clutter?.ModifierType?.CONTROL_MASK ?? 4;
        const shiftMask = Clutter?.ModifierType?.SHIFT_MASK ?? 1;

        const isF10 = symbol === keyF10 || symbol === 'F10';
        const isPlainF10 = isF10 && !(state & (mod1Mask | ctrlMask | shiftMask));
        const isEscape = symbol === keyEscape || symbol === 'Escape' || event?.keyName === 'Escape';

        if (isPlainF10) {
            if (this._isEmptyModePlaceholder && this.getIdlePopoverMode() === null)
                return Clutter?.EVENT_PROPAGATE ?? false;
            this.togglePinned();
            return Clutter?.EVENT_STOP ?? true;
        }

        if (isEscape) {
            if (this._isPinned) {
                this.unpin();
                this.closeCard();
                return Clutter?.EVENT_STOP ?? true;
            } else if (this.isCardOpen()) {
                this.closeCard();
                return Clutter?.EVENT_STOP ?? true;
            }
        }

        return Clutter?.EVENT_PROPAGATE ?? false;
    }


    _canOpenDropdown() {
        if (this._destroyed)
            return false;
        if (this._isMediaDisplay)
            return false;
        if (this.getIdlePopoverMode() !== null)
            return true;
        if (this._isEmptyModePlaceholder)
            return false;
        return Boolean(
            this._enabled &&
            this._allowsTasksInCurrentView() &&
            (this._activeTask || this._isCompleted || this._hasActiveTask())
        );
    }

    _handleMenuToggle() {
        if (this._destroyed)
            return;
        if (this.isDropdownOpen()) {
            this.closeDropdown();
            return;
        }
        if (this._isMediaDisplay && this._allowsMediaInCurrentView()) {
            if (this.menu?.isOpen && typeof this.menu.close === 'function') {
                this.menu.close();
            }
            this.toggleMediaCard();
            return;
        }
        if (this._canOpenDropdown()) {
            this.toggleDropdown();
            return;
        }
        if (this.menu?.isOpen && typeof this.menu.close === 'function') {
            this.menu.close();
        }
    }

    toggleDropdown() {
        if (this._destroyed) return;
        if (this.isDropdownOpen()) {
            this.closeDropdown();
        } else {
            this.openDropdown();
        }
    }

    openDropdown() {
        if (!this._canOpenDropdown()) return;
        const idleMode = this.getIdlePopoverMode();
        this._openIdlePopoverMode = idleMode;
        this._buildDropdownMenu();

        if (this.menu) {
            if (this._placement === 'unified') {
                this.menu.sourceActor = this._actionButton || this;
            } else {
                this.menu.sourceActor = this;
            }
        }

        const main = this._getMain();
        if (main?.panel?.menuManager && this.menu) {
            try {
                main.panel.menuManager.addMenu(this.menu);
            } catch (e) {}
        }

        this._isDropdownOpen = true;

        if (typeof this.menu?.open === 'function') {
            this.menu.open();
        }

        if (this.menu?.actor) {
            if (!this._menuKeyId && typeof this.menu.actor.connect === 'function') {
                this._menuKeyId = this.menu.actor.connect('key-press-event', (_actor, event) => {
                    return this.handleKeyPress(event);
                });
            }
            this._revealMenuWithMotion(this.menu.actor);
        }

        if (this.menu?.items?.length > 0) {
            this._staggerMenuItems(this.menu.items);
        }

        this._updateUiComponents();

        if (typeof this.emit === 'function') {
            this.emit('dropdown-toggled', true);
        }
    }

    closeDropdown(options = {}) {
        if (this._destroyed) return;
        this._openIdlePopoverMode = null;
        this._isPinned = false;
        this._clearStaggerTimers();
        if (this._menuKeyId && this.menu?.actor && typeof this.menu.actor.disconnect === 'function') {
            try { this.menu.actor.disconnect(this._menuKeyId); } catch (e) {}
            this._menuKeyId = 0;
        }
        this._isDropdownOpen = false;

        const finalizeClose = () => {
            if (typeof this.menu?.close === 'function') {
                this.menu.close();
            }
            this.menu?.removeAll?.();
            this._updateUiComponents();
            if (typeof this.emit === 'function') {
                this.emit('dropdown-toggled', false);
            }
        };

        if (options.immediate || this._shouldReduceMotion() || !this.menu?.actor || typeof this.menu.actor.ease !== 'function') {
            finalizeClose();
        } else {
            this._dismissWithMotion(this.menu.actor, {
                onComplete: finalizeClose,
            });
        }
    }

    getDropdownData() {
        const recentTasks = (this._taskManager?.getRecentTasks?.() || []).slice(0, 10).map(t => ({
            id: t.id,
            title: t.title,
            uri: t.uri,
            completedAt: t.completedAt,
            relativeTime: formatRelativeTime(t.completedAt),
            actions: ['showInFiles', 'openFile', 'copyPath'],
        }));

        let activeCard = null;
        if (this._activeTask) {
            activeCard = {
                id: this._activeTask.id,
                title: this._activeTask.title,
                appId: this._activeTask.appId || '',
                opType: this._activeTask.opType,
                state: this._activeTask.state || 'running',
                canCancel: this._activeTask.canCancel ?? true,
                progress: this._activeTask.progress,
                indeterminate: Boolean(this._activeTask.indeterminate),
                summary: this._activeTask.summary || '',
                fileName: this._activeTask.fileName || '',
                bytesText: this._activeTask.bytesText || '',
                speedText: this._activeTask.speedText || '',
                etaText: this._activeTask.etaText || '',
                uri: this._activeTask.uri || null,
                paused: Boolean(this._activeTask.paused),
            };
        }

        return {
            activeCard,
            recentItems: recentTasks,
        };
    }

    /**
     * Formats up to 10 recently played tracks for the idle media history popover.
     *
     * @returns {{ items: Array<{ title: string, artist: string, playerTitle: string, desktopEntry: string, relativeTime: string }>, empty: boolean }}
     */
    getRecentMediaDropdownData() {
        const tracks = (this._mediaManager?.getRecentTracks?.() || []).filter(Boolean).slice(0, 10);
        const items = tracks.map(track => {
            let resolvedPlayer = track.playerTitle;
            if (!resolvedPlayer || /(^|\b|_|-|:)instance[\d\-_() ]*($|\b|_|-|:)/i.test(resolvedPlayer)) {
                resolvedPlayer = playerTitle(track.playerName || track.player || '', track.identity, track.desktopEntry);
            }
            return {
                title: String(track.title || resolvedPlayer || 'Unknown Title'),
                artist: String(track.artist || ''),
                playerTitle: String(resolvedPlayer || 'Media Player'),
                desktopEntry: String(track.desktopEntry || '').trim(),
                relativeTime: formatRelativeTime(track.playedAt ?? track.timestamp),
            };
        });
        return {
            items,
            empty: items.length === 0,
        };
    }

    _getAppSystem() {
        if (this._options?.appSystem)
            return this._options.appSystem;
        const globalShell = typeof globalThis !== 'undefined' ? globalThis.Shell : null;
        if (globalShell?.AppSystem?.get_default)
            return globalShell.AppSystem.get_default();
        return Shell?.AppSystem?.get_default?.() ?? null;
    }

    _activateRecentMediaApp(desktopEntry) {
        const raw = String(desktopEntry ?? '').trim();
        if (!raw || this._destroyed)
            return false;
        const appSys = this._getAppSystem();
        if (!appSys || typeof appSys.lookup_app !== 'function')
            return false;
        const candidates = raw.endsWith('.desktop')
            ? [raw, raw.slice(0, -'.desktop'.length)]
            : [raw, `${raw}.desktop`];
        let app = null;
        for (const candidate of candidates) {
            if (!candidate)
                continue;
            try {
                app = appSys.lookup_app(candidate);
            } catch (e) {
                app = null;
            }
            if (app)
                break;
        }
        if (!app || typeof app.activate !== 'function')
            return false;
        try {
            app.activate();
            return true;
        } catch (e) {
            return false;
        }
    }

    _clearRecentMedia() {
        if (this._destroyed)
            return;
        this._mediaManager?.clearRecentTracks?.();
        if (this.isDropdownOpen())
            this._buildDropdownMenu();
    }

    _clearRecentTasks() {
        if (this._destroyed)
            return;
        this._taskManager?.clearRecentTasks?.();
        if (this.isDropdownOpen())
            this._buildDropdownMenu();
    }

    _ellipsizeLabel(label) {
        if (label?.clutter_text && Pango?.EllipsizeMode)
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    }

    _buildDropdownMenu() {
        if (!this.menu) return;

        if (typeof this.menu.removeAll === 'function') {
            this.menu.removeAll();
        }

        const idleMode = this.getIdlePopoverMode?.() ?? null;

        if (idleMode === 'mpris') {
            const mediaData = this.getRecentMediaDropdownData?.() ?? { items: [], empty: true };
            if (PopupMenu?.PopupBaseMenuItem) {
                const cardMenuItem = new PopupMenu.PopupBaseMenuItem({
                    reactive: false,
                    can_focus: false,
                    style_class: 'fuhgawz-popover-card-item',
                });
                const cardBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.VERTICAL,
                    style_class: 'fuhgawz-popover-card',
                });

                const headerRow = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style_class: 'fuhgawz-popover-header-row',
                    x_expand: true,
                });
                const headerLabel = new St.Label({
                    text: 'Recently played',
                    style_class: 'fuhgawz-popover-recent-title',
                    x_expand: true,
                    y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                });
                const clearBtn = new St.Button({
                    style_class: `fuhgawz-popover-clear-btn${mediaData.empty ? ' disabled' : ''}`,
                    reactive: !mediaData.empty,
                    can_focus: !mediaData.empty,
                    track_hover: true,
                    y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                });
                clearBtn.set_child(new St.Label({ text: 'Clear' }));
                clearBtn.connect('clicked', () => {
                    this._clearRecentMedia?.();
                });
                headerRow.add_child(headerLabel);
                headerRow.add_child(clearBtn);
                cardBox.add_child(headerRow);

                if (!mediaData.empty) {
                    for (const item of mediaData.items) {
                        const trackBtn = new St.Button({
                            style_class: 'fuhgawz-popover-recent-item fuhgawz-popover-media-item',
                            reactive: true,
                            can_focus: true,
                            track_hover: true,
                            x_expand: true,
                        });
                        const rowBox = new St.BoxLayout({
                            orientation: Clutter.Orientation.HORIZONTAL,
                            x_expand: true,
                        });
                        const rowIcon = new St.Icon({
                            icon_name: 'audio-x-generic-symbolic',
                            style_class: 'fuhgawz-popover-media-icon',
                            y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                        });
                        const textCol = new St.BoxLayout({
                            orientation: Clutter.Orientation.VERTICAL,
                            style_class: 'fuhgawz-popover-media-text',
                            x_expand: true,
                            y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                        });
                        const titleLabel = new St.Label({
                            text: item.title,
                            style_class: 'fuhgawz-popover-media-title',
                            x_align: Clutter?.ActorAlign?.START ?? 0,
                        });
                        this._ellipsizeLabel?.(titleLabel);
                        const subtitleText = [item.artist, item.playerTitle].filter(Boolean).join(' · ');
                        const subtitleLabel = new St.Label({
                            text: subtitleText,
                            style_class: 'fuhgawz-popover-media-subtitle',
                            x_align: Clutter?.ActorAlign?.START ?? 0,
                        });
                        this._ellipsizeLabel?.(subtitleLabel);
                        textCol.add_child(titleLabel);
                        textCol.add_child(subtitleLabel);

                        const timeLabel = new St.Label({
                            text: item.relativeTime,
                            style_class: 'fuhgawz-popover-recent-time',
                            y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                        });
                        rowBox.add_child(rowIcon);
                        rowBox.add_child(textCol);
                        rowBox.add_child(timeLabel);
                        trackBtn.set_child(rowBox);
                        trackBtn.connect('clicked', () => {
                            this.closeDropdown?.({ immediate: true });
                            this._activateRecentMediaApp?.(item.desktopEntry);
                        });
                        cardBox.add_child(trackBtn);
                    }
                } else {
                    const emptyLabel = new St.Label({
                        text: 'No recently played media',
                        style_class: 'fuhgawz-popover-empty-label fuhgawz-popover-stat-time',
                    });
                    cardBox.add_child(emptyLabel);
                }

                cardMenuItem.add_child(cardBox);
                this.menu.addMenuItem(cardMenuItem);
            } else {
                this.menu.addMenuItem({
                    type: 'recent_media_header',
                    label: 'Recently played',
                    actions: {
                        clear: () => this._clearRecentMedia?.(),
                    },
                });
                if (!mediaData.empty) {
                    for (const item of mediaData.items) {
                        this.menu.addMenuItem({
                            type: 'recent_media_item',
                            ...item,
                            subtitle: [item.artist, item.playerTitle].filter(Boolean).join(' · '),
                            actions: {
                                activate: () => {
                                    this.closeDropdown?.({ immediate: true });
                                    return this._activateRecentMediaApp?.(item.desktopEntry);
                                },
                            },
                        });
                    }
                } else {
                    this.menu.addMenuItem({ type: 'empty', label: 'No recently played media' });
                }
            }
            return;
        }

        const data = this.getDropdownData();

        if (PopupMenu?.PopupBaseMenuItem) {
            const cardMenuItem = new PopupMenu.PopupBaseMenuItem({
                reactive: false,
                can_focus: false,
                style_class: 'fuhgawz-popover-card-item',
            });

            const cardBox = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                style_class: 'fuhgawz-popover-card',
            });

            const appendRecentTaskRows = () => {
                for (const item of data.recentItems) {
                    const recentBtn = new St.Button({
                        style_class: 'fuhgawz-popover-recent-item',
                        reactive: true,
                        can_focus: true,
                        track_hover: true,
                        x_expand: true,
                    });
                    const itemBox = new St.BoxLayout({
                        orientation: Clutter.Orientation.HORIZONTAL,
                        x_expand: true,
                    });
                    const checkIcon = new St.Icon({
                        icon_name: 'object-select-symbolic',
                        style_class: 'fuhgawz-popover-recent-icon',
                        y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                    });
                    const itemLabel = new St.Label({
                        text: item.title,
                        style_class: 'fuhgawz-popover-recent-label',
                        x_expand: true,
                        y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                    });
                    this._ellipsizeLabel?.(itemLabel);
                    const timeLabel = new St.Label({
                        text: item.relativeTime,
                        style_class: 'fuhgawz-popover-recent-time',
                        y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                    });
                    itemBox.add_child(checkIcon);
                    itemBox.add_child(itemLabel);
                    itemBox.add_child(timeLabel);
                    recentBtn.set_child(itemBox);
                    recentBtn.connect('clicked', () => {
                        if (item.uri) this.showInFiles(item.uri);
                        this.closeDropdown();
                    });
                    cardBox.add_child(recentBtn);
                }
            };

            if (idleMode === 'tasks') {
                const hasItems = data.recentItems.length > 0;
                const headerRow = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style_class: 'fuhgawz-popover-header-row',
                    x_expand: true,
                });
                const recentTitle = new St.Label({
                    text: 'Recent tasks',
                    style_class: 'fuhgawz-popover-recent-title',
                    x_expand: true,
                    y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                });
                const clearBtn = new St.Button({
                    style_class: `fuhgawz-popover-clear-btn${hasItems ? '' : ' disabled'}`,
                    reactive: hasItems,
                    can_focus: hasItems,
                    track_hover: true,
                    y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                });
                clearBtn.set_child(new St.Label({ text: 'Clear' }));
                clearBtn.connect('clicked', () => {
                    this._clearRecentTasks?.();
                });
                headerRow.add_child(recentTitle);
                headerRow.add_child(clearBtn);
                cardBox.add_child(headerRow);

                if (hasItems) {
                    appendRecentTaskRows();
                } else {
                    const emptyLabel = new St.Label({
                        text: 'No recent tasks yet',
                        style_class: 'fuhgawz-popover-empty-label fuhgawz-popover-stat-time',
                    });
                    cardBox.add_child(emptyLabel);
                }

                cardMenuItem.add_child(cardBox);
                this.menu.addMenuItem(cardMenuItem);
                return;
            }

            // 1. Active Task Card
            if (data.activeCard) {
                const card = data.activeCard;

                // Header: doc icon + filename or title
                const headerBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style_class: 'fuhgawz-popover-header',
                });
                const headerIconName = card.opType === 'delete'
                    ? 'user-trash-symbolic'
                    : (card.opType === 'compress' || card.opType === 'extract'
                        ? 'package-x-generic-symbolic'
                        : (card.opType === 'copy' ? 'edit-copy-symbolic' : 'text-x-generic-symbolic'));
                const headerIcon = new St.Icon({
                    icon_name: headerIconName,
                    style_class: 'fuhgawz-popover-header-icon',
                    y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                });
                const headerLabel = new St.Label({
                    text: card.fileName || card.title || 'File Operation',
                    style_class: 'fuhgawz-popover-title',
                    y_align: Clutter?.ActorAlign?.CENTER ?? 0,
                });
                headerBox.add_child(headerIcon);
                headerBox.add_child(headerLabel);
                cardBox.add_child(headerBox);

                // Progress Bar: 6px rounded wrapper
                const progressWrapper = new St.BoxLayout({
                    orientation: Clutter.Orientation.VERTICAL,
                    style_class: 'fuhgawz-popover-progress-wrapper',
                });
                const cardProgressBar = new TaskProgressBar({
                    progress: card.progress,
                    indeterminate: card.indeterminate,
                });
                if (card.state === 'completed' && typeof cardProgressBar.setCompleted === 'function') {
                    cardProgressBar.setCompleted(true);
                }
                progressWrapper.add_child(cardProgressBar);
                cardBox.add_child(progressWrapper);

                // Stats row (3 columns: time/ETA, speed, bytes)
                const statsBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style_class: 'fuhgawz-popover-stats',
                });
                let timeStr = '';
                if (card.state === 'completed') {
                    timeStr = 'Completed';
                } else if (card.etaText) {
                    timeStr = card.etaText;
                } else if (card.indeterminate) {
                    timeStr = 'In progress';
                }
                const timeLabel = new St.Label({
                    text: timeStr,
                    style_class: 'fuhgawz-popover-stat-time',
                    x_expand: true,
                    x_align: Clutter?.ActorAlign?.START ?? 0,
                });
                const speedLabel = new St.Label({
                    text: card.speedText || '',
                    style_class: 'fuhgawz-popover-stat-speed',
                    x_expand: true,
                    x_align: Clutter?.ActorAlign?.CENTER ?? 0,
                });
                const bytesStr = card.bytesText || (!card.indeterminate && card.progress != null ? `${Math.round(card.progress * 100)}%` : '');
                const bytesLabel = new St.Label({
                    text: bytesStr,
                    style_class: 'fuhgawz-popover-stat-bytes',
                    x_expand: true,
                    x_align: Clutter?.ActorAlign?.END ?? 0,
                });
                statsBox.add_child(timeLabel);
                statsBox.add_child(speedLabel);
                statsBox.add_child(bytesLabel);
                cardBox.add_child(statsBox);

                // Action buttons row (3 side-by-side buttons)
                const actionsBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style_class: 'fuhgawz-popover-actions',
                });

                // Pause Button
                const pauseBtn = new St.Button({
                    style_class: 'fuhgawz-pop-btn',
                    reactive: true,
                    can_focus: true,
                    x_expand: true,
                });
                const pauseContent = new St.BoxLayout({ orientation: Clutter.Orientation.HORIZONTAL, x_align: Clutter?.ActorAlign?.CENTER ?? 0 });
                const pauseText = new St.Label({ text: card.paused ? 'Resume' : 'Pause' });
                pauseContent.add_child(pauseText);
                pauseBtn.set_child(pauseContent);
                pauseBtn.connect('clicked', () => {
                    this.pauseTask(card.id);
                    this._buildDropdownMenu();
                });
                actionsBox.add_child(pauseBtn);

                // Cancel Button
                if (card.canCancel !== false) {
                    const cancelBtn = new St.Button({
                        style_class: 'fuhgawz-pop-btn fuhgawz-pop-btn-cancel cancel',
                        reactive: true,
                        can_focus: true,
                        x_expand: true,
                    });
                    const cancelContent = new St.BoxLayout({ orientation: Clutter.Orientation.HORIZONTAL, x_align: Clutter?.ActorAlign?.CENTER ?? 0 });
                    const cancelText = new St.Label({ text: 'Cancel' });
                    cancelContent.add_child(cancelText);
                    cancelBtn.set_child(cancelContent);
                    cancelBtn.connect('clicked', () => {
                        this.cancelTask(card.id);
                        this.closeDropdown();
                    });
                    actionsBox.add_child(cancelBtn);
                }

                // Show in Files Button
                const revealBtn = new St.Button({
                    style_class: 'fuhgawz-pop-btn',
                    reactive: true,
                    can_focus: true,
                    x_expand: true,
                });
                const revealContent = new St.BoxLayout({ orientation: Clutter.Orientation.HORIZONTAL, x_align: Clutter?.ActorAlign?.CENTER ?? 0 });
                const revealText = new St.Label({ text: 'Show in Files' });
                revealContent.add_child(revealText);
                revealBtn.set_child(revealContent);
                revealBtn.connect('clicked', () => {
                    this.revealTask(card.id);
                    this.closeDropdown();
                });
                actionsBox.add_child(revealBtn);

                cardBox.add_child(actionsBox);
            }

            // 2. Recent Tasks inside the Card
            if (data.recentItems.length > 0) {
                const recentTitle = new St.Label({
                    text: 'Recent tasks',
                    style_class: 'fuhgawz-popover-recent-title',
                });
                cardBox.add_child(recentTitle);
                appendRecentTaskRows();
            } else if (!data.activeCard) {
                const emptyLabel = new St.Label({
                    text: 'No Active or Recent Tasks',
                    style_class: 'fuhgawz-popover-stat-time',
                });
                cardBox.add_child(emptyLabel);
            }

            cardMenuItem.add_child(cardBox);
            this.menu.addMenuItem(cardMenuItem);
        } else {
            // Headless fallback representation for unit tests
            if (idleMode === 'tasks') {
                this.menu.addMenuItem({
                    type: 'recent_header',
                    label: 'Recent tasks',
                    actions: {
                        clear: () => this._clearRecentTasks?.(),
                    },
                });
                if (data.recentItems.length > 0) {
                    for (const item of data.recentItems) {
                        this.menu.addMenuItem({
                            type: 'recent_item',
                            ...item,
                            actions: {
                                showInFiles: () => this.showInFiles(item.uri),
                                openFile: () => this.openFile(item.uri),
                                copyPath: () => this.copyPath(item.uri),
                            },
                        });
                    }
                } else {
                    this.menu.addMenuItem({ type: 'empty', label: 'No recent tasks yet' });
                }
                return;
            }

            if (data.activeCard) {
                const card = data.activeCard;
                const cardProgressBar = new TaskProgressBar({ progress: card.progress, indeterminate: card.indeterminate });
                this.menu.addMenuItem({
                    type: 'card',
                    ...card,
                    progressBar: cardProgressBar,
                    actions: {
                        pause: () => this.pauseTask(card.id),
                        cancel: () => this.cancelTask(card.id),
                        reveal: () => this.revealTask(card.id),
                    },
                });
            }

            this.menu.addMenuItem({ type: 'separator' });

            if (data.recentItems.length > 0) {
                this.menu.addMenuItem({ type: 'recent_header', label: 'RECENT TASKS' });
                for (const item of data.recentItems) {
                    this.menu.addMenuItem({
                        type: 'recent_item',
                        ...item,
                        actions: {
                            showInFiles: () => this.showInFiles(item.uri),
                            openFile: () => this.openFile(item.uri),
                            copyPath: () => this.copyPath(item.uri),
                        },
                    });
                }
            } else if (!data.activeCard) {
                this.menu.addMenuItem({ type: 'empty', label: 'No Active or Recent Tasks' });
            }
        }
    }

    pauseTask(taskId) {
        if (this._destroyed || !taskId) return false;
        if (this._taskManager && typeof this._taskManager.pauseTask === 'function') {
            return this._taskManager.pauseTask(taskId);
        }
        const task = (this._taskManager?.getActiveTask?.(taskId)) || (this._activeTask?.id === taskId ? this._activeTask : null);
        if (task) {
            task.paused = !task.paused;
            if (this._activeTask?.id === taskId) {
                this._activeTask.paused = task.paused;
            }
            return true;
        }
        return false;
    }

    cancelTask(taskId) {
        if (this._destroyed || !taskId) return false;
        if (this._taskManager && typeof this._taskManager.cancelTask === 'function') {
            return this._taskManager.cancelTask(taskId);
        }
        if (this._activeTask && this._activeTask.id === taskId) {
            this._activeTask = null;
            this._labelText = '';
            this._expandedText = '';
            this.setExpanded(false);
            if (this._progressBar) {
                this._progressBar.setProgress(0.0);
            }
            this._updateUiComponents();
            if (typeof this.hide === 'function') {
                this.hide();
            }
            return true;
        }
        return false;
    }

    revealTask(taskId) {
        if (this._destroyed || !taskId) return false;
        if (this._taskManager && typeof this._taskManager.revealTask === 'function') {
            return this._taskManager.revealTask(taskId);
        }
        const task = (this._taskManager?.getActiveTask?.(taskId)) || (this._activeTask?.id === taskId ? this._activeTask : null);
        if (task?.uri) {
            return this.showInFiles(task.uri);
        }
        return false;
    }

    showInFiles(uriOrPath) {
        if (!uriOrPath || this._destroyed) return false;
        const uri = uriOrPath.startsWith('file://') ? uriOrPath : GLib.filename_to_uri(uriOrPath, null);
        try {
            const bus = Gio.DBus.session;
            if (bus) {
                bus.call(
                    'org.freedesktop.FileManager1',
                    '/org/freedesktop/FileManager1',
                    'org.freedesktop.FileManager1',
                    'ShowItems',
                    new GLib.Variant('(ass)', [[uri], '']),
                    null,
                    Gio.DBusCallFlags.NONE,
                    -1,
                    null,
                    null
                );
                return true;
            }
        } catch (e) {}

        try {
            const file = Gio.File.new_for_uri(uri);
            const parent = file.get_parent();
            if (parent) {
                Gio.AppInfo.launch_default_for_uri(parent.get_uri(), null);
                return true;
            }
        } catch (e) {}
        return true;
    }

    openFile(uriOrPath) {
        if (!uriOrPath || this._destroyed) return false;
        const uri = uriOrPath.startsWith('file://') ? uriOrPath : GLib.filename_to_uri(uriOrPath, null);
        try {
            return Gio.AppInfo.launch_default_for_uri(uri, null);
        } catch (e) {
            return false;
        }
    }

    copyPath(uriOrPath) {
        if (!uriOrPath || this._destroyed) return false;
        let path = uriOrPath;
        if (path.startsWith('file://')) {
            try {
                path = Gio.File.new_for_uri(path).get_path() || path;
            } catch (e) {}
        }
        this._lastCopiedPath = path;
        const hasMetaDisplay = typeof global !== 'undefined' && Boolean(global.display);
        if (St?.Clipboard && hasMetaDisplay) {
            try {
                const clipboard = St.Clipboard.get_default();
                clipboard.set_text(St.ClipboardType.CLIPBOARD, path);
                return true;
            } catch (e) {}
        }
        return true;
    }

    // ---------------------------------------------------------------------
    // AppMenuButton Binding
    // ---------------------------------------------------------------------

    bindToAppMenu(appMenuButton) {
        if (!appMenuButton || this._destroyed) return;

        if (this._appMenuButton && this._appMenuButton !== appMenuButton) {
            this._unbindAppMenu();
        }

        this._appMenuButton = appMenuButton;
        try {
            this._appMenuButton._taskIndicator = this;
        } catch (e) {}

        // Apply placement (unified attaches into appMenuButton._box, standalone registers in statusArea)
        this._applyPlacement();

        // If a live indicator is active under menu-zone sharing (unmanaged or Hybrid Unified menu mode), collapse the global menu zone; otherwise keep it revealed.
        if (this._usesMenuZoneSharing() && this.hasLiveIndicator()) {
            this._collapseMenuZone();
        } else {
            this._revealMenuZone();
        }

        // Event delegation: Route indicator clicks & touches inside AppMenuButton to toggle card/dropdown
        if (this._appMenuSignalIds.length === 0 && typeof appMenuButton.connect === 'function') {
            const pId = appMenuButton.connect('button-press-event', (actor, event) => {
                if (this._placement === 'standalone' || !this._usesMenuZoneSharing() || !this.visible || this._isHidden)
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;
                const source = event?.get_source ? event.get_source() : (event?.target || null);
                if (this._mediaChipUsesButton && this.isDescendantOf(source, this._mediaChip))
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;
                if (this._mediaChipUsesButton && this._mediaChip?.pressed)
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;
                let isChild = this._isChildButton(source);
                if (!isChild) {
                    try {
                        const coords = event?.get_coords?.();
                        const x = coords?.[0] ?? -1;
                        const y = coords?.[1] ?? -1;
                        if (this._isPointerOverIndicator(x, y)) isChild = true;
                    } catch (e) {}
                }
                if (isChild) {
                    let button = 1;
                    try { button = event?.get_button?.() ?? event?.button ?? 1; } catch (e) {}
                    if (this._isMediaDisplay) {
                        if (button === 2) {
                            this._invokeMediaCommand('playPause');
                            return Clutter ? Clutter.EVENT_STOP : true;
                        } else if (button === 3) {
                            return Clutter ? Clutter.EVENT_PROPAGATE : false;
                        } else {
                            this.toggleMediaCard();
                            return Clutter ? Clutter.EVENT_STOP : true;
                        }
                    } else if (this._allowsTasksInCurrentView() &&
                               (this._activeTask || this._isCompleted || this._hasActiveTask())) {
                        this.toggleDropdown();
                    }
                    return Clutter ? Clutter.EVENT_STOP : true;
                }
                return Clutter ? Clutter.EVENT_PROPAGATE : false;
            });
            const rId = appMenuButton.connect('button-release-event', (actor, event) => {
                if (this._placement === 'standalone' || !this._usesMenuZoneSharing())
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;
                this.handleHideReturnClick();
                if (!this.visible || this._isHidden)
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;
                const source = event?.get_source ? event.get_source() : (event?.target || null);
                if (this._isChildButton(source)) {
                    return Clutter ? Clutter.EVENT_STOP : true;
                }
                return Clutter ? Clutter.EVENT_PROPAGATE : false;
            });
            const tId = appMenuButton.connect('touch-event', (actor, event) => {
                if (this._placement === 'standalone' || !this._usesMenuZoneSharing() || !this.visible || this._isHidden)
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;
                const eventType = typeof event?.type === 'function' ? event.type() : event?.type;
                const source = event?.get_source ? event.get_source() : (event?.target || null);
                if (this._mediaChipUsesButton && this.isDescendantOf(source, this._mediaChip))
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;
                if (this._mediaChipUsesButton && this._mediaChip?.pressed)
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;
                let isChild = this._isChildButton(source);
                if (!isChild) {
                    try {
                        const coords = event?.get_coords?.();
                        const x = coords?.[0] ?? -1;
                        const y = coords?.[1] ?? -1;
                        if (this._isPointerOverIndicator(x, y)) isChild = true;
                    } catch (e) {}
                }
                if (!isChild)
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;

                if (eventType === Clutter?.EventType?.TOUCH_BEGIN || eventType === 9) {
                    return Clutter ? Clutter.EVENT_STOP : true;
                }
                if (eventType === Clutter?.EventType?.TOUCH_END || eventType === 11) {
                    this.handleHideReturnClick();
                    if (this._isMediaDisplay) {
                        this.toggleMediaCard();
                    } else if (this._allowsTasksInCurrentView() &&
                               (this._activeTask || this._isCompleted || this._hasActiveTask())) {
                        this.toggleDropdown();
                    }
                    return Clutter ? Clutter.EVENT_STOP : true;
                }
                return Clutter ? Clutter.EVENT_STOP : true;
            });
            const enterId = appMenuButton.connect('enter-event', () => {
                this.onAppMenuEnter();
            });
            const leaveId = appMenuButton.connect('leave-event', () => {
                this.onMenuZoneLeave();
            });
            appMenuButton._hasIndicatorEnterHandler = true;
            const keyId = appMenuButton.connect('key-press-event', (actor, event) => {
                return this.handleKeyPress(event);
            });
            this._appMenuSignalIds.push(pId, rId, tId, enterId, leaveId, keyId);
        }

        if (!this._origAppMenuToggle && appMenuButton.menu && typeof appMenuButton.menu.toggle === 'function') {
            const origToggle = appMenuButton.menu.toggle.bind(appMenuButton.menu);
            this._origAppMenuToggle = origToggle;
            appMenuButton.menu.toggle = () => {
                if (this._childClickInProgress) {
                    return;
                }
                return origToggle();
            };
        }

        if (this._activeTask) {
            const effectiveAppLabel = this.getAppLabel();
            this._labelText = this.formatCompactLabel(this._activeTask, effectiveAppLabel);
            this._expandedText = this.formatExpandedTelemetry(this._activeTask, effectiveAppLabel);
            this._updateUiComponents();
        }
    }

    _unbindAppMenu() {
        if (this._appMenuButton) {
            this._appMenuButton._hasIndicatorEnterHandler = false;
        }
        if (this._appMenuButton && this._appMenuSignalIds && this._appMenuSignalIds.length > 0) {
            for (const id of this._appMenuSignalIds) {
                try {
                    this._appMenuButton.disconnect(id);
                } catch (e) {}
            }
            this._appMenuSignalIds = [];
        }
        if (this._origAppMenuToggle && this._appMenuButton?.menu) {
            try {
                this._appMenuButton.menu.toggle = this._origAppMenuToggle;
            } catch (e) {}
            this._origAppMenuToggle = null;
        }
        if (this._appMenuButton && this._appMenuButton._taskIndicator === this) {
            this._appMenuButton._taskIndicator = null;
        }
    }

    // ---------------------------------------------------------------------
    // UI Component Updates
    // ---------------------------------------------------------------------

    _applyMediaChipAppearance() {
        if (!this._mediaChip)
            return;
        let appearance = 'accent';
        try {
            appearance = this._settings?.get_string('media-chip-appearance') ?? 'accent';
        } catch (e) {}
        if (!['accent', 'neutral', 'tonal', 'outline'].includes(appearance))
            appearance = 'accent';

        for (const className of ['media-accent', 'media-neutral', 'media-tonal', 'media-outline'])
            this._mediaChip.remove_style_class_name?.(className);
        this._mediaChip.add_style_class_name?.(`media-${appearance}`);
    }

    _updateUiComponents() {
        this._syncIndicatorDisplay();
        this._applyMediaChipAppearance();

        const hasTaskContent = Boolean(this._activeTask || this._isCompleted);
        const allowTasks = this._allowsTasksInCurrentView();
        const showTaskChrome = Boolean(allowTasks && this._enabled && hasTaskContent && !this._isMediaDisplay);
        const isStandaloneCapsule = Boolean(showTaskChrome && this._placement === 'standalone');
        const isIndeterminateCapsule = Boolean(isStandaloneCapsule && !this._isCompleted && this._activeTask?.indeterminate);
        const isDeterminateCapsule = Boolean(isStandaloneCapsule && !this._isCompleted && !this._activeTask?.indeterminate);

        if (this._taskCapsule) {
            if (showTaskChrome) {
                this._taskCapsule.show?.();
                this._taskCapsule.visible = true;
                if (this._placement === 'standalone') {
                    this._taskCapsule.add_style_class_name?.('fuhgawz-task-capsule');
                    this._taskCapsuleContent?.add_style_class_name?.('fuhgawz-task-capsule-content');
                    if (this._isCompleted)
                        this._taskCapsule.add_style_class_name?.('completed');
                    else
                        this._taskCapsule.remove_style_class_name?.('completed');
                    if (this._isDropdownOpen)
                        this._taskCapsule.add_style_class_name?.('is-open');
                    else
                        this._taskCapsule.remove_style_class_name?.('is-open');
                } else {
                    this._taskCapsule.remove_style_class_name?.('fuhgawz-task-capsule');
                    this._taskCapsule.remove_style_class_name?.('completed');
                    this._taskCapsule.remove_style_class_name?.('is-open');
                    this._taskCapsuleContent?.remove_style_class_name?.('fuhgawz-task-capsule-content');
                }
            } else {
                this._taskCapsule.remove_style_class_name?.('fuhgawz-task-capsule');
                this._taskCapsule.remove_style_class_name?.('completed');
                this._taskCapsule.remove_style_class_name?.('is-open');
                this._taskCapsuleContent?.remove_style_class_name?.('fuhgawz-task-capsule-content');
                this._taskCapsule.hide?.();
                this._taskCapsule.visible = false;
            }
        }

        if (this._activityDot) {
            if (isIndeterminateCapsule) {
                this._activityDot.show?.();
                this._activityDot.visible = true;
                if (this._shouldReduceMotion())
                    this._stopActivityDotPulse();
                else
                    this._startActivityDotPulse();
            } else {
                this._stopActivityDotPulse();
                this._activityDot.hide?.();
                this._activityDot.visible = false;
            }
        }

        if (this._compactLabelWidget) {
            if (this._isMediaDisplay) {
                this._compactLabelWidget.tooltip_text = this._labelText;
                if (this._compactLabelWidget.clutter_text)
                    this._compactLabelWidget.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                const charCount = Array.from(this._labelText).length;
                if (this._mediaPlaybackStatus === 'Playing' && charCount > this._marqueeMaxChars) {
                    this._startMediaMarquee(this._labelText);
                } else {
                    this._stopMediaMarquee();
                }
                if (typeof this._compactLabelWidget.hide === 'function')
                    this._compactLabelWidget.hide();
                this._compactLabelWidget.visible = false;
            } else if (showTaskChrome) {
                this._stopMediaMarquee();
                this._compactLabelWidget.tooltip_text = '';
                if (typeof this._compactLabelWidget.show === 'function')
                    this._compactLabelWidget.show();
                this._compactLabelWidget.visible = true;
            } else {
                this._stopMediaMarquee();
                this._compactLabelWidget.tooltip_text = '';
                if (typeof this._compactLabelWidget.hide === 'function')
                    this._compactLabelWidget.hide();
                this._compactLabelWidget.visible = false;
            }
            if (hasStWidget && typeof this._compactLabelWidget.reactive === 'boolean')
                this._compactLabelWidget.reactive = this._placement !== 'standalone';
            this._compactLabelWidget.text = isStandaloneCapsule
                ? this._formatStandaloneLabel(this._activeTask)
                : (this._marqueeActiveText || this._labelText);
            if (this._isMediaDisplay) {
                this._compactLabelWidget.add_style_class_name?.('fuhgawz-media-indicator-label');
                if (this._mediaPlaybackStatus === 'Paused')
                    this._compactLabelWidget.add_style_class_name?.('media-paused');
                else
                    this._compactLabelWidget.remove_style_class_name?.('media-paused');
            } else {
                this._compactLabelWidget.remove_style_class_name?.('fuhgawz-media-indicator-label');
                this._compactLabelWidget.remove_style_class_name?.('media-paused');
            }
            if (showTaskChrome && this._isCompleted) {
                if (typeof this._compactLabelWidget.add_style_class_name === 'function') {
                    this._compactLabelWidget.add_style_class_name('completed');
                }
            } else {
                if (typeof this._compactLabelWidget.remove_style_class_name === 'function') {
                    this._compactLabelWidget.remove_style_class_name('completed');
                }
            }
        }

        if (this._percentLabelWidget) {
            if (isDeterminateCapsule) {
                const percentText = this._formatStandalonePercent(this._activeTask);
                this._percentLabelWidget.text = percentText;
                if (percentText) {
                    this._percentLabelWidget.show?.();
                    this._percentLabelWidget.visible = true;
                } else {
                    this._percentLabelWidget.hide?.();
                    this._percentLabelWidget.visible = false;
                }
            } else {
                this._percentLabelWidget.text = '';
                this._percentLabelWidget.hide?.();
                this._percentLabelWidget.visible = false;
            }
        }

        if (this._mediaChip) {
            this._mediaChip.reactive = Boolean(this._isMediaDisplay);
            this._mediaChip.can_focus = Boolean(this._isMediaDisplay);
            if (this._isMediaDisplay) {
                if (typeof this._mediaChip.show === 'function')
                    this._mediaChip.show();
                this._mediaChip.visible = true;

                const track = this._mediaTrack;
                let player = track?.playerTitle;
                if (!player || /(^|\b|_|-|:)instance[\d\-_() ]*($|\b|_|-|:)/i.test(player)) {
                    player = playerTitle(track?.playerName || track?.player || '', track?.identity, track?.desktopEntry);
                }
                const hasTrackTitle = Boolean(track?.title && track.title !== 'Unknown Title');
                const title = String(hasTrackTitle ? track.title : player || 'Media Player');
                if (this._mediaTitleLabel) {
                    this._mediaTitleLabel.text = title;
                }
                this._mediaChip.accessible_name = `Open media controls for ${title}`;

                if (this._mediaAppLabel) {
                    this._mediaAppLabel.text = hasTrackTitle ? player || 'Media Player' : '';
                }

                let timeLeft = '0:00';
                if (track) {
                    const lengthMs = Number(track.lengthMs) || 0;
                    const posMs = Number(track.positionMs) || 0;
                    if (lengthMs > 0) {
                        const remaining = Math.max(0, lengthMs - posMs);
                        timeLeft = formatTrackTime(remaining);
                    } else if (posMs > 0) {
                        timeLeft = formatTrackTime(posMs);
                    }
                }
                if (this._mediaTimeLabel) {
                    this._mediaTimeLabel.text = timeLeft;
                }

                if (this._mediaWaveWidget) {
                    this._mediaWaveWidget.setPlaying(this._mediaPlaybackStatus === 'Playing');
                }

                // Compression on hover when sharing slot (hiding title, app, divider; showing glyph, wave, time)
                if (this._isCompressed) {
                    this._mediaTitleLabel?.hide?.();
                    if (this._mediaTitleLabel) this._mediaTitleLabel.visible = false;
                    this._mediaAppLabel?.hide?.();
                    if (this._mediaAppLabel) this._mediaAppLabel.visible = false;
                    this._mediaDividerWidget?.hide?.();
                    if (this._mediaDividerWidget) this._mediaDividerWidget.visible = false;

                    this._mediaGlyph?.show?.();
                    if (this._mediaGlyph) this._mediaGlyph.visible = true;
                    this._mediaWaveWidget?.show?.();
                    if (this._mediaWaveWidget) this._mediaWaveWidget.visible = true;
                    this._mediaTimeLabel?.show?.();
                    if (this._mediaTimeLabel) this._mediaTimeLabel.visible = true;
                } else {
                    this._mediaTitleLabel?.show?.();
                    if (this._mediaTitleLabel) this._mediaTitleLabel.visible = true;
                    this._mediaAppLabel?.show?.();
                    if (this._mediaAppLabel) this._mediaAppLabel.visible = true;
                    this._mediaDividerWidget?.show?.();
                    if (this._mediaDividerWidget) this._mediaDividerWidget.visible = true;

                    this._mediaGlyph?.show?.();
                    if (this._mediaGlyph) this._mediaGlyph.visible = true;
                    this._mediaWaveWidget?.show?.();
                    if (this._mediaWaveWidget) this._mediaWaveWidget.visible = true;
                    this._mediaTimeLabel?.show?.();
                    if (this._mediaTimeLabel) this._mediaTimeLabel.visible = true;
                }

                if (this._mediaPlaybackStatus === 'Playing') {
                    this._startMediaTimeTimer();
                } else {
                    this._stopMediaTimeTimer();
                }
            } else {
                if (typeof this._mediaChip.hide === 'function')
                    this._mediaChip.hide();
                this._mediaChip.visible = false;
                this._mediaWaveWidget?.setPlaying?.(false);
                this._stopMediaTimeTimer();
            }
        }

        if (this._progressBar) {
            this._progressBar.setVariant?.(this._placement === 'standalone' ? 'capsule' : 'hairline');
            if (typeof this._progressBar.setCompleted === 'function') {
                this._progressBar.setCompleted(this._isCompleted);
            }
            if (showTaskChrome && this._isCompleted) {
                if (typeof this._progressBar.add_style_class_name === 'function') {
                    this._progressBar.add_style_class_name('completed');
                }
            } else {
                if (typeof this._progressBar.remove_style_class_name === 'function') {
                    this._progressBar.remove_style_class_name('completed');
                }
            }

            if (showTaskChrome) {
                if (typeof this._progressBar.setIndeterminate === 'function') {
                    this._progressBar.setIndeterminate(Boolean(!this._isCompleted && this._activeTask?.indeterminate));
                }
                if (typeof this._progressBar.show === 'function')
                    this._progressBar.show();
                this._progressBar.visible = true;
            } else {
                if (typeof this._progressBar.setIndeterminate === 'function')
                    this._progressBar.setIndeterminate(false);
                if (typeof this._progressBar.hide === 'function')
                    this._progressBar.hide();
                this._progressBar.visible = false;
            }
        }

        if (this._isMediaDisplay) {
            this.add_style_class_name?.('fuhgawz-media-active');
            if (this._mediaPlaybackStatus === 'Paused')
                this.add_style_class_name?.('media-paused');
            else
                this.remove_style_class_name?.('media-paused');
        } else {
            this.remove_style_class_name?.('fuhgawz-media-active');
            this.remove_style_class_name?.('media-paused');
        }

        if (showTaskChrome && this._isCompleted) {
            if (typeof this.add_style_class_name === 'function') {
                this.add_style_class_name('completed');
            }
        } else {
            if (typeof this.remove_style_class_name === 'function') {
                this.remove_style_class_name('completed');
            }
        }

        if (this._actionButton) {
            const showActionButton = Boolean(showTaskChrome && this._placement !== 'standalone');
            if (!showActionButton) {
                if (typeof this._actionButton.hide === 'function') this._actionButton.hide();
                this._actionButton.visible = false;
                if (typeof this._actionButton.remove_style_pseudo_class === 'function') {
                    this._actionButton.remove_style_pseudo_class('active');
                }
                if (typeof this._actionButton.remove_style_class_name === 'function') {
                    this._actionButton.remove_style_class_name('active');
                }
            } else {
                if (typeof this._actionButton.show === 'function') this._actionButton.show();
                this._actionButton.visible = true;
                if (this._isDropdownOpen) {
                    if (typeof this._actionButton.add_style_pseudo_class === 'function') {
                        this._actionButton.add_style_pseudo_class('active');
                    }
                    if (typeof this._actionButton.add_style_class_name === 'function') {
                        this._actionButton.add_style_class_name('active');
                    }
                } else {
                    if (typeof this._actionButton.remove_style_pseudo_class === 'function') {
                        this._actionButton.remove_style_pseudo_class('active');
                    }
                    if (typeof this._actionButton.remove_style_class_name === 'function') {
                        this._actionButton.remove_style_class_name('active');
                    }
                }
            }
        }

        if (this._telemetryLabelWidget) {
            // While the chip shares the slot with a revealed menu it compresses
            // to spinner + status; the full telemetry would fight the menubar
            // for width (see the 2026-10-25 screencast).
            if (showTaskChrome && !this._isCompressed && this._isExpanded && this._expandedText) {
                let displayText = this.getDisplayedTelemetryText();
                const cleanLabel = (this._labelText || '').trim().toLowerCase();
                const cleanDisplay = (displayText || '').trim().toLowerCase();
                if (cleanDisplay && cleanLabel && cleanDisplay === cleanLabel) {
                    displayText = '';
                }
                this._telemetryLabelWidget.text = displayText;
                const isCollapsed = !this._telemetryLabelWidget.visible || this._telemetryLabelWidget.opacity === 0;
                if (isCollapsed) {
                    if (typeof this._telemetryLabelWidget.ease === 'function') {
                        this._telemetryLabelWidget.opacity = 0;
                        if (typeof this._telemetryLabelWidget.show === 'function') {
                            this._telemetryLabelWidget.show();
                        }
                        this._telemetryLabelWidget.visible = true;
                        try {
                            this._telemetryLabelWidget.ease({
                                opacity: 255,
                                duration: 200,
                                mode: Clutter?.AnimationMode ? Clutter.AnimationMode.EASE_OUT_CUBIC : 0,
                            });
                        } catch (e) {
                            if (this._telemetryLabelWidget.opacity !== undefined) {
                                this._telemetryLabelWidget.opacity = 255;
                            }
                        }
                    } else {
                        if (typeof this._telemetryLabelWidget.show === 'function') {
                            this._telemetryLabelWidget.show();
                        }
                        this._telemetryLabelWidget.visible = true;
                        if (this._telemetryLabelWidget.opacity !== undefined) {
                            this._telemetryLabelWidget.opacity = 255;
                        }
                    }
                } else {
                    if (typeof this._telemetryLabelWidget.show === 'function') {
                        this._telemetryLabelWidget.show();
                    }
                    this._telemetryLabelWidget.visible = true;
                    if (this._telemetryLabelWidget.opacity !== undefined && this._telemetryLabelWidget.opacity < 255) {
                        this._telemetryLabelWidget.opacity = 255;
                    }
                }
            } else {
                if (typeof this._telemetryLabelWidget.remove_all_transitions === 'function') {
                    try { this._telemetryLabelWidget.remove_all_transitions(); } catch (e) {}
                }
                if (typeof this._telemetryLabelWidget.hide === 'function') {
                    this._telemetryLabelWidget.hide();
                }
                this._telemetryLabelWidget.visible = false;
                this._telemetryLabelWidget.opacity = 0;
                this._telemetryLabelWidget.text = '';
            }
        }

        if (this._statusIconWidget) {
            const showStatusIcon = Boolean(showTaskChrome && !isIndeterminateCapsule);
            let iconName = 'content-loading-symbolic';
            if (this._isMediaDisplay) {
                iconName = 'audio-x-generic-symbolic';
            } else if (isStandaloneCapsule) {
                iconName = this._resolveStandaloneIconName();
            } else if (this._isCompleted) {
                iconName = 'object-select-symbolic';
            } else if (this._activeTask?.opType) {
                const op = this._activeTask.opType;
                if (op === 'delete')
                    iconName = 'user-trash-symbolic';
                else if (op === 'copy')
                    iconName = 'edit-copy-symbolic';
                else if (op === 'move')
                    iconName = 'folder-download-symbolic';
                else if (op === 'compress' || op === 'extract')
                    iconName = 'package-x-generic-symbolic';
                else
                    iconName = 'content-loading-symbolic';
            }
            if (typeof this._statusIconWidget.set_icon_name === 'function') {
                this._statusIconWidget.set_icon_name(iconName);
            } else {
                this._statusIconWidget.icon_name = iconName;
            }
            if (hasStWidget && typeof this._statusIconWidget.reactive === 'boolean')
                this._statusIconWidget.reactive = this._placement !== 'standalone';
            if (!showStatusIcon) {
                if (typeof this._statusIconWidget.hide === 'function')
                    this._statusIconWidget.hide();
                this._statusIconWidget.visible = false;
            } else {
                if (typeof this._statusIconWidget.show === 'function')
                    this._statusIconWidget.show();
                this._statusIconWidget.visible = true;
            }
        }

        if (this._sliderToggleWidget) {
            if (this._sliderToggleIcon && typeof this._sliderToggleIcon.set_icon_name === 'function') {
                this._sliderToggleIcon.set_icon_name(this.getSliderToggleIconName());
            } else if (this._sliderToggleIcon) {
                this._sliderToggleIcon.icon_name = this.getSliderToggleIconName();
            }

            if (this._mode === 'slider' && showTaskChrome) {
                if (typeof this._sliderToggleWidget.show === 'function') {
                    this._sliderToggleWidget.show();
                } else {
                    this._sliderToggleWidget.visible = true;
                }
                this._sliderToggleWidget.visible = true;
            } else {
                if (typeof this._sliderToggleWidget.hide === 'function') {
                    this._sliderToggleWidget.hide();
                } else {
                    this._sliderToggleWidget.visible = false;
                }
                this._sliderToggleWidget.visible = false;
            }
        }
        const emptyState = this._getEmptyStateInfo();
        this._isEmptyModePlaceholder = Boolean(emptyState);
        const idlePopoverMode = this.getIdlePopoverMode();

        if (this._isDropdownOpen && this._openIdlePopoverMode !== null && idlePopoverMode !== this._openIdlePopoverMode) {
            this._openIdlePopoverMode = null;
            this.closeDropdown({ immediate: true });
        } else if (!this._isDropdownOpen && !this.menu?.isOpen && !this._canOpenDropdown()) {
            this.menu?.removeAll?.();
        }

        if (this._emptyStatePill) {
            if (emptyState) {
                if (this._emptyStateIcon) {
                    if (typeof this._emptyStateIcon.set_icon_name === 'function')
                        this._emptyStateIcon.set_icon_name(emptyState.iconName);
                    else
                        this._emptyStateIcon.icon_name = emptyState.iconName;
                }
                if (this._emptyStateLabel) {
                    if (typeof this._emptyStateLabel.set_text === 'function')
                        this._emptyStateLabel.set_text(emptyState.text);
                    else
                        this._emptyStateLabel.text = emptyState.text;
                }
                this._emptyStatePill.show?.();
                this._emptyStatePill.visible = true;
            } else {
                this._emptyStatePill.hide?.();
                this._emptyStatePill.visible = false;
            }
        }

        if (emptyState) {
            this.add_style_class_name?.('fuhgawz-mode-empty');
            if (idlePopoverMode !== null) {
                this.remove_style_class_name?.('fuhgawz-mode-empty-disabled');
                if (this._isDropdownOpen)
                    this._emptyStatePill?.add_style_class_name?.('is-open');
                else
                    this._emptyStatePill?.remove_style_class_name?.('is-open');
                if (typeof this.can_focus === 'boolean')
                    this.can_focus = true;
            } else {
                this.add_style_class_name?.('fuhgawz-mode-empty-disabled');
                this._emptyStatePill?.remove_style_class_name?.('is-open');
                if (typeof this.can_focus === 'boolean')
                    this.can_focus = false;
            }
        } else {
            this.remove_style_class_name?.('fuhgawz-mode-empty');
            this.remove_style_class_name?.('fuhgawz-mode-empty-disabled');
            this._emptyStatePill?.remove_style_class_name?.('is-open');
            if (typeof this.can_focus === 'boolean')
                this.can_focus = true;
        }

        const hasModeTask = allowTasks && this._enabled && hasTaskContent;
        const hasModeMedia = this._allowsMediaInCurrentView() && this._isMediaDisplay;
        const hasModeContent = Boolean(hasModeTask || hasModeMedia || emptyState);
        if (this._panelViewManaged && !hasModeContent) {
            this.opacity = 0;
            this.visible = false;
            this.hide?.();
            if (this._placement === 'standalone' && this.container && this.container !== this) {
                this.container.hide?.();
                this.container.visible = false;
            }
        } else if (this._panelViewManaged && hasModeContent && !this._isHidden) {
            this.opacity = 255;
            this.visible = true;
            this.show?.();
            if (this._placement === 'standalone' && this.container && this.container !== this) {
                this.container.show?.();
                this.container.visible = true;
            }
        }
        this._updateAccessibleName();
    }

    // ---------------------------------------------------------------------
    // Running Text Marquee for Long Media Title/Artist
    // ---------------------------------------------------------------------

    /**
     * Freezes the media label's width while the marquee is running.
     *
     * Every step set a different string on a proportional font, so the label
     * re-measured, the indicator re-allocated and the whole top bar wobbled
     * four times a second. Pinning the width to the label's own max-width makes
     * the text scroll inside a box that never moves.
     *
     * ponytail: pinned to the CSS max-width rather than to the measured widest
     * step; measuring all steps costs a layout per character. Swap in a
     * one-time measurement if the design ever needs a narrower pin.
     *
     * @param {boolean} pinned
     * @returns {void}
     */
    _pinMarqueeLabelWidth(pinned) {
        const label = this._compactLabelWidget;
        if (!label || typeof label.set_width !== 'function')
            return;
        if (pinned) {
            if (this._marqueeWidthPinned)
                return;
            this._marqueeWidthPinned = true;
            label.set_width(MEDIA_LABEL_MAX_WIDTH);
            if (label.clutter_text && typeof label.clutter_text.set_width === 'function') {
                label.clutter_text.set_width(MEDIA_LABEL_MAX_WIDTH);
            }
            label.clip_to_allocation = true;
        } else {
            if (!this._marqueeWidthPinned)
                return;
            this._marqueeWidthPinned = false;
            label.set_width(-1);
            if (label.clutter_text && typeof label.clutter_text.set_width === 'function') {
                label.clutter_text.set_width(-1);
            }
            label.clip_to_allocation = false;
        }
    }

    _startMediaMarquee(fullText) {
        if (this._destroyed) return;
        if (this._marqueeFullText !== fullText) {
            this._stopMediaMarquee();
            this._pinMarqueeLabelWidth(true);
            this._marqueeFullText = fullText;
            this._marqueeIndex = 0;
            const fullChars = Array.from(fullText);
            this._marqueeActiveText = fullChars.slice(0, this._marqueeMaxChars).join('');
            this._scheduleNextMarqueeStep(MARQUEE_PAUSE_MS);
        } else if (!this._marqueeTimerId && this._mediaPlaybackStatus === 'Playing') {
            this._scheduleNextMarqueeStep(MARQUEE_STEP_MS);
        }
    }

    _scheduleNextMarqueeStep(delayMs) {
        if (this._marqueeTimerId || this._destroyed)
            return;
        this._marqueeTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._marqueeTimerId = 0;
            if (this._destroyed || !this._isMediaDisplay || this._mediaPlaybackStatus !== 'Playing') {
                return GLib.SOURCE_REMOVE;
            }
            this._stepMarquee();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stepMarquee() {
        if (this._destroyed || !this._isMediaDisplay || !this._marqueeFullText)
            return;
        const fullChars = Array.from(this._marqueeFullText);
        if (fullChars.length <= this._marqueeMaxChars) {
            this._marqueeActiveText = this._marqueeFullText;
            if (this._compactLabelWidget) {
                this._compactLabelWidget.text = this._marqueeActiveText;
            }
            return;
        }
        const streamChars = Array.from(this._marqueeFullText + MARQUEE_DELIMITER);
        this._marqueeIndex = (this._marqueeIndex + 1) % streamChars.length;

        let displayed = '';
        for (let i = 0; i < this._marqueeMaxChars; i++) {
            displayed += streamChars[(this._marqueeIndex + i) % streamChars.length];
        }
        this._marqueeActiveText = displayed;
        if (this._compactLabelWidget) {
            this._compactLabelWidget.text = this._marqueeActiveText;
        }

        const nextDelay = (this._marqueeIndex === 0) ? MARQUEE_PAUSE_MS : MARQUEE_STEP_MS;
        this._scheduleNextMarqueeStep(nextDelay);
    }

    _stopMediaMarquee() {
        if (this._marqueeTimerId) {
            GLib.source_remove(this._marqueeTimerId);
            this._marqueeTimerId = 0;
        }
        this._pinMarqueeLabelWidth(false);
        this._marqueeIndex = 0;
        this._marqueeActiveText = null;
        this._marqueeFullText = '';
    }

    getMarqueeText() {
        return this._marqueeActiveText || this._labelText;
    }

    isMarqueeRunning() {
        return Boolean(this._marqueeTimerId);
    }

    _startMediaTimeTimer() {
        if (this._mediaTimeTimerId || this._destroyed)
            return;
        this._mediaTimeTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            if (this._destroyed || !this._isMediaDisplay || this._mediaPlaybackStatus !== 'Playing') {
                this._mediaTimeTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            if (this._mediaManager && typeof this._mediaManager.getActiveTrack === 'function') {
                const tr = this._mediaManager.getActiveTrack();
                if (tr) this._mediaTrack = tr;
            }
            if (this._mediaTrack && this._mediaTimeLabel) {
                const lengthMs = Number(this._mediaTrack.lengthMs) || 0;
                const posMs = Number(this._mediaTrack.positionMs) || 0;
                let timeLeft = '0:00';
                if (lengthMs > 0) {
                    const remaining = Math.max(0, lengthMs - posMs);
                    timeLeft = formatTrackTime(remaining);
                } else if (posMs > 0) {
                    timeLeft = formatTrackTime(posMs);
                }
                this._mediaTimeLabel.text = timeLeft;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopMediaTimeTimer() {
        if (this._mediaTimeTimerId) {
            GLib.source_remove(this._mediaTimeTimerId);
            this._mediaTimeTimerId = 0;
        }
    }

    // ---------------------------------------------------------------------
    // Clean Teardown
    // ---------------------------------------------------------------------

    _destroyIndicator() {
        if (this._destroyed) return;
        this._destroyed = true;
        this._stopMenuZoneTracking();
        this._stopActivityDotPulse();
        this._stopMediaTimeTimer();
        this._stopMediaMarquee();
        this._cancelCardDwellTimer();
        this._cancelLeaveGraceTimer();
        this._clearStaggerTimers();
        this._pinChipWidth(false);
        if (this._mediaWaveWidget && typeof this._mediaWaveWidget.destroy === 'function') {
            try { this._mediaWaveWidget.destroy(); } catch (e) {}
        }
        if (this._mediaChip && typeof this._mediaChip.destroy === 'function') {
            try { this._mediaChip.destroy(); } catch (e) {}
            this._mediaChip = null;
        }
        if (this._interfaceSettings && this._interfaceSettingsSignalId &&
            typeof this._interfaceSettings.disconnect === 'function') {
            try { this._interfaceSettings.disconnect(this._interfaceSettingsSignalId); } catch (e) {}
        }
        this._interfaceSettingsSignalId = 0;
        this._interfaceSettings = null;

        this._activeTask = null;
        this._labelText = '';
        this._expandedText = '';
        this._appLabel = '';
        this._isCompleted = false;
        this._isExpanded = false;

        if (this._autoHideTimerId) {
            GLib.source_remove(this._autoHideTimerId);
            this._autoHideTimerId = 0;
        }

        if (this._taskManager && this._tmRecentClearedSignalId) {
            try {
                this._taskManager.disconnect(this._tmRecentClearedSignalId);
            } catch (e) {}
            this._tmRecentClearedSignalId = 0;
        }
        if (this._taskManager && this._tmSignalIds.length > 0) {
            for (const sId of this._tmSignalIds) {
                try {
                    this._taskManager.disconnect(sId);
                } catch (e) {}
            }
            this._tmSignalIds = [];
        }

        if (this._settings && this._settingsSignalIds.length > 0) {
            for (const sId of this._settingsSignalIds) {
                try {
                    this._settings.disconnect(sId);
                } catch (e) {}
            }
            this._settingsSignalIds = [];
        }

        if (this._mediaManager && this._mediaRecentSignalId) {
            try { this._mediaManager.disconnect(this._mediaRecentSignalId); } catch (e) {}
            this._mediaRecentSignalId = 0;
        }
        if (this._mediaManager && this._mediaSignalIds.length > 0) {
            for (const sId of this._mediaSignalIds) {
                try { this._mediaManager.disconnect(sId); } catch (e) {}
            }
            this._mediaSignalIds = [];
        }
        if (this._mediaCard) {
            try { this._mediaCard.destroy?.(); } catch (e) {}
            this._mediaCard = null;
        }
        this._mediaManager = null;
        this._mediaTrack = null;
        this._isMediaDisplay = false;
        this._isHidden = false;
        this._isCompressed = false;
        this._customChipActor = null;
        this._floatingCardActor = null;
        this._openIdlePopoverMode = null;
        this._isPinned = false;
        this._menuActionInProgress = false;
        if (this._menuKeyId && this.menu?.actor && typeof this.menu.actor.disconnect === 'function') {
            try { this.menu.actor.disconnect(this._menuKeyId); } catch (e) {}
            this._menuKeyId = 0;
        }

        const main = this._getMain();

        if (this.menu) {
            if (this._origMenuToggle) {
                try {
                    this.menu.toggle = this._origMenuToggle;
                } catch (e) {}
                this._origMenuToggle = null;
            }
            if (this._menuOpenStateId && typeof this.menu.disconnect === 'function') {
                try {
                    this.menu.disconnect(this._menuOpenStateId);
                } catch (e) {}
                this._menuOpenStateId = 0;
            }
            if (this.menuManager && typeof this.menuManager.removeMenu === 'function') {
                try {
                    this.menuManager.removeMenu(this.menu);
                } catch (e) {}
                this.menuManager = null;
            }
            if (main?.panel?.menuManager && typeof main.panel.menuManager.removeMenu === 'function') {
                try {
                    main.panel.menuManager.removeMenu(this.menu);
                } catch (e) {}
            }
            try {
                this.menu.destroy();
            } catch (e) {}
            this.menu = null;
        }

        if (this._progressBar) {
            const pbParent = (typeof this._progressBar.get_parent === 'function')
                ? this._progressBar.get_parent()
                : this._progressBar._parent;
            if (pbParent && typeof pbParent.remove_child === 'function') {
                pbParent.remove_child(this._progressBar);
            }
            try {
                this._progressBar.destroy();
            } catch (e) {}
            this._progressBar = null;
        }

        if (main?.panel) {
            if (main.panel.statusArea && main.panel.statusArea['fuhgawz-task-indicator']) {
                delete main.panel.statusArea['fuhgawz-task-indicator'];
            }
            const targetChild = this.container || this;
            const targetParent = typeof targetChild.get_parent === 'function' ? targetChild.get_parent() : targetChild._parent;
            if (targetParent === main.panel._leftBox && typeof main.panel._leftBox.remove_child === 'function') {
                try { main.panel._leftBox.remove_child(targetChild); } catch (e) {}
            }
            const indicatorParent = typeof this.get_parent === 'function' ? this.get_parent() : this._parent;
            if (indicatorParent === main.panel._leftBox) {
                try { main.panel._leftBox.remove_child(this); } catch (e) {}
            }
        }
        this._registeredStatusAreaPanel = null;

        const myParent = (typeof this.get_parent === 'function')
            ? this.get_parent()
            : this._parent;
        if (myParent && typeof myParent.remove_child === 'function') {
            myParent.remove_child(this);
        }
        this._parent = null;

        this._unbindAppMenu();
        this._taskCapsule = null;
        this._taskCapsuleContent = null;
        this._activityDot = null;
        this._percentLabelWidget = null;
        this._appMenuButton = null;
    }
}

// -------------------------------------------------------------------------
// GObject Class Registration
// -------------------------------------------------------------------------

const BasePanelButton = PanelMenu?.Button ?? St?.Widget ?? Object;
let TaskIndicatorButtonClass;

if (hasStWidget) {
    TaskIndicatorButtonClass = GObject.registerClass(
        {
            GTypeName: 'FUHGlobeTaskIndicatorButton',
            Signals: {
                'mode-changed': {
                    param_types: [GObject.TYPE_STRING],
                },
                'placement-changed': {
                    param_types: [GObject.TYPE_STRING],
                },
                'task-updated': {
                    param_types: [GObject.TYPE_JSOBJECT],
                },
                'completion-state-changed': {
                    param_types: [GObject.TYPE_BOOLEAN],
                },
                'dropdown-toggled': {
                    param_types: [GObject.TYPE_BOOLEAN],
                },
            },
        },
        class TaskIndicatorButton extends BasePanelButton {
            _init(settings = null, taskManager = null, options = {}) {
                if (PanelMenu?.Button && BasePanelButton === PanelMenu.Button) {
                    super._init(0.0, 'FUHGlobeTaskIndicatorButton');
                    // Remove default ClickGesture so it does not intercept or cancel events on child buttons
                    if (this._clickGesture && typeof this.remove_action === 'function') {
                        try {
                            this.remove_action(this._clickGesture);
                        } catch (e) {}
                        this._clickGesture = null;
                    }
                } else {
                    super._init({
                        style_class: 'fuhgawz-task-indicator',
                        reactive: true,
                        track_hover: true,
                    });
                    this.container = this;
                }

                this._box = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style_class: 'fuhgawz-task-indicator-box',
                    reactive: true,
                    track_hover: true,
                    clip_to_allocation: true,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this.clip_to_allocation = true;

                this._taskCapsule = new St.Widget({
                    layout_manager: new Clutter.BinLayout(),
                    style_class: 'fuhgawz-task-capsule-host',
                    reactive: false,
                    clip_to_allocation: true,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._taskCapsule.hide();
                this._taskCapsule.visible = false;

                this._taskCapsuleContent = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style_class: 'fuhgawz-task-inline-box',
                    reactive: false,
                    x_expand: true,
                    y_expand: true,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._taskCapsule.add_child(this._taskCapsuleContent);

                this._activityDot = new St.Widget({
                    style_class: 'fuhgawz-task-activity-dot',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._activityDot.hide();
                this._activityDot.visible = false;
                this._taskCapsuleContent.add_child(this._activityDot);

                this._statusIconWidget = new St.Icon({
                    style_class: 'fuhgawz-task-icon',
                    icon_name: 'content-loading-symbolic',
                    y_align: Clutter.ActorAlign.CENTER,
                    reactive: true,
                    track_hover: true,
                });
                this._statusIconWidget.hide();
                this._statusIconWidget.visible = false;
                this._statusIconWidget.connect('button-release-event', (_actor, event) => {
                    if (this._placement === 'standalone')
                        return Clutter.EVENT_PROPAGATE;
                    if (this._isMediaDisplay) {
                        let button = 0;
                        try { button = event?.get_button?.() ?? 0; } catch (e) {}
                        if (button === 3)
                            return Clutter.EVENT_PROPAGATE;
                        this.toggleMediaCard();
                        return Clutter.EVENT_STOP;
                    }
                    this.toggleDropdown();
                    return Clutter ? Clutter.EVENT_STOP : true;
                });
                this._taskCapsuleContent.add_child(this._statusIconWidget);

                this._compactLabelWidget = new St.Label({
                    style_class: 'fuhgawz-task-indicator-label',
                    y_align: Clutter.ActorAlign.CENTER,
                    reactive: true,
                    track_hover: true,
                });
                this._compactLabelWidget.hide();
                this._compactLabelWidget.visible = false;
                this._compactLabelWidget.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                this._compactLabelWidget.connect('button-release-event', (_actor, event) => {
                    if (this._placement === 'standalone')
                        return Clutter.EVENT_PROPAGATE;
                    if (this._isMediaDisplay) {
                        let button = 0;
                        try { button = event?.get_button?.() ?? 0; } catch (e) {}
                        if (button === 3)
                            return Clutter.EVENT_PROPAGATE;
                        this.toggleMediaCard();
                        return Clutter.EVENT_STOP;
                    }
                    this.toggleDropdown();
                    return Clutter ? Clutter.EVENT_STOP : true;
                });
                this._taskCapsuleContent.add_child(this._compactLabelWidget);

                this._percentLabelWidget = new St.Label({
                    text: '',
                    style_class: 'fuhgawz-task-percent-label',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._percentLabelWidget.hide();
                this._percentLabelWidget.visible = false;
                this._taskCapsuleContent.add_child(this._percentLabelWidget);

                this._box.add_child(this._taskCapsule);

                // Media Chip — Wave (pen design: mhytu)
                this._mediaChip = new St.Button({
                    style_class: 'fuhgawz-media-chip',
                    reactive: false,
                    can_focus: false,
                    track_hover: true,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._mediaChip.accessible_name = 'Open media controls';
                this._mediaChipUsesButton = true;
                this._mediaChip.hide();
                this._mediaChip.visible = false;

                this._mediaChipContent = new St.BoxLayout({
                    style_class: 'fuhgawz-media-chip-content',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._mediaChip.set_child(this._mediaChipContent);

                this._mediaGlyph = new St.BoxLayout({
                    style_class: 'fuhgawz-media-glyph',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                    x_align: Clutter.ActorAlign.CENTER,
                });
                this._mediaGlyphIcon = new St.Icon({
                    style_class: 'fuhgawz-media-glyph-icon',
                    icon_name: 'audio-x-generic-symbolic',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._mediaGlyph.add_child(this._mediaGlyphIcon);
                this._mediaChipContent.add_child(this._mediaGlyph);

                this._mediaTitleLabel = new St.Label({
                    style_class: 'fuhgawz-media-title',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                if (this._mediaTitleLabel.clutter_text)
                    this._mediaTitleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                this._mediaChipContent.add_child(this._mediaTitleLabel);

                this._mediaWaveWidget = new MiniWaveWidget();
                this._mediaChipContent.add_child(this._mediaWaveWidget);

                this._mediaAppLabel = new St.Label({
                    style_class: 'fuhgawz-media-app',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                if (this._mediaAppLabel.clutter_text)
                    this._mediaAppLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                this._mediaChipContent.add_child(this._mediaAppLabel);

                this._mediaDividerWidget = new St.Widget({
                    style_class: 'fuhgawz-media-divider',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._mediaChipContent.add_child(this._mediaDividerWidget);

                this._mediaTimeLabel = new St.Label({
                    style_class: 'fuhgawz-media-time',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._mediaChipContent.add_child(this._mediaTimeLabel);

                this._mediaChip.connect('button-press-event', (_actor, event) => {
                    let button = 1;
                    try { button = event?.get_button?.() ?? 1; } catch (e) {}
                    if (button === 2) {
                        this._invokeMediaCommand('playPause');
                        return Clutter ? Clutter.EVENT_STOP : true;
                    }
                    return Clutter ? Clutter.EVENT_PROPAGATE : false;
                });
                this._mediaChip.connect('clicked', () => this.toggleMediaCard());
                this._mediaChip.connect('button-release-event', (_actor, event) => {
                    let button = 0;
                    try { button = event?.get_button?.() ?? 0; } catch (e) {}
                    return button === 2
                        ? (Clutter ? Clutter.EVENT_STOP : true)
                        : (Clutter ? Clutter.EVENT_PROPAGATE : false);
                });
                this._mediaChip.connect('enter-event', actor => this.onPointerEnter(actor));
                this._mediaChip.connect('leave-event', () => this.onPointerLeave());
                this._mediaChip.connect('key-focus-in', () => this.onFocusEnter());
                this._mediaChip.connect('key-focus-out', () => this.onFocusLeave());

                this._box.add_child(this._mediaChip);

                this._telemetryLabelWidget = new St.Label({
                    style_class: 'fuhgawz-task-telemetry-label',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                // The chip's width is frozen while hovered (see _pinChipWidth):
                // live telemetry must ellipsize against that width, not push it.
                if (this._telemetryLabelWidget.clutter_text)
                    this._telemetryLabelWidget.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                this._telemetryLabelWidget.hide();
                this._telemetryLabelWidget.opacity = 0;
                this._taskCapsuleContent.add_child(this._telemetryLabelWidget);

                this._sliderToggleIcon = new St.Icon({
                    style_class: 'fuhgawz-task-toggle-icon',
                    icon_name: 'go-next-symbolic',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._sliderToggleWidget = new St.Button({
                    style_class: 'fuhgawz-task-slider-toggle fuhgawz-task-toggle-btn',
                    child: this._sliderToggleIcon,
                    y_align: Clutter.ActorAlign.CENTER,
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                });
                this._sliderToggleWidget.set({
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                });
                this._sliderToggleWidget.connect('clicked', () => this._handleSliderToggleClicked());
                this._sliderToggleWidget.connect('button-press-event', (actor, event) => {
                    this._handleSliderToggleClicked();
                    return Clutter ? Clutter.EVENT_STOP : true;
                });
                if (typeof this._sliderToggleWidget.click !== 'function') {
                    this._sliderToggleWidget.click = () => this._sliderToggleWidget.emit('clicked');
                }
                this._taskCapsuleContent.add_child(this._sliderToggleWidget);

                this._actionIcon = new St.Icon({
                    style_class: 'fuhgawz-task-action-icon',
                    icon_name: 'view-more-symbolic',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._actionButton = new St.Button({
                    style_class: 'fuhgawz-task-action-button',
                    child: this._actionIcon,
                    y_align: Clutter.ActorAlign.CENTER,
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                });
                this._actionButton.hide();
                this._actionButton.visible = false;
                this._actionButton.set({
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                });
                this._actionButton.connect('clicked', () => this._handleActionButtonClicked());
                this._actionButton.connect('button-press-event', (actor, event) => {
                    this._handleActionButtonClicked();
                    return Clutter ? Clutter.EVENT_STOP : true;
                });
                if (typeof this._actionButton.click !== 'function') {
                    this._actionButton.click = () => this._actionButton.emit('clicked');
                }
                this._taskCapsuleContent.add_child(this._actionButton);

                this._emptyStatePill = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style_class: 'fuhgawz-mode-empty-pill',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._emptyStateIcon = new St.Icon({
                    style_class: 'fuhgawz-mode-empty-icon',
                    icon_name: 'audio-x-generic-symbolic',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                this._emptyStateLabel = new St.Label({
                    text: '',
                    style_class: 'fuhgawz-mode-empty-label',
                    reactive: false,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                if (this._emptyStateLabel.clutter_text)
                    this._emptyStateLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                this._emptyStatePill.add_child(this._emptyStateIcon);
                this._emptyStatePill.add_child(this._emptyStateLabel);
                this._emptyStatePill.hide();
                this._emptyStatePill.visible = false;
                this._box.add_child(this._emptyStatePill);

                this.add_child(this._box);

                this.connect('button-press-event', (actor, event) => {
                    return this._handleIndicatorButtonPress(event);
                });
                this.connect('touch-event', (actor, event) => {
                    return this._handleIndicatorTouchEvent(event);
                });

                this.connect('key-press-event', (actor, event) => {
                    return this.handleKeyPress(event);
                });

                this.connect('enter-event', () => this.onPointerEnter());
                this.connect('leave-event', () => this.onPointerLeave());
                this._box.connect('enter-event', () => this.onPointerEnter());
                this._box.connect('leave-event', () => this.onPointerLeave());
                this._box.connect('touch-event', (actor, event) => {
                    return this._handleIndicatorTouchEvent(event);
                });
                this._compactLabelWidget.connect('enter-event', () => this.onPointerEnter());
                this._compactLabelWidget.connect('leave-event', () => this.onPointerLeave());
                this._statusIconWidget.reactive = true;
                this._statusIconWidget.track_hover = true;
                this._statusIconWidget.connect('enter-event', () => this.onPointerEnter());
                this._statusIconWidget.connect('leave-event', () => this.onPointerLeave());
                this.connect('key-focus-in', () => this.onFocusEnter());
                this.connect('key-focus-out', () => this.onFocusLeave());
                this.can_focus = true;

                this._initIndicator(settings, taskManager, options);
            }

            vfunc_allocate(box) {
                super.vfunc_allocate(box);
                const allowTasks = this._allowsTasksInCurrentView();
                if (this._progressBar && this._progressBar.visible && allowTasks && !this._isMediaDisplay &&
                    this._placement !== 'standalone' &&
                    (this._progressBar.get_parent() === this || this._progressBar._parent === this)) {
                    const availWidth = box.x2 - box.x1;
                    const availHeight = box.y2 - box.y1;
                    const pbBox = new (Clutter?.ActorBox ?? Object)();
                    pbBox.x1 = 0;
                    pbBox.x2 = availWidth;
                    pbBox.y1 = Math.max(0, availHeight - 2);
                    pbBox.y2 = availHeight;
                    if (typeof this._progressBar.allocate === 'function') {
                        this._progressBar.allocate(pbBox);
                    }
                }
            }

            destroy() {
                if (this._destroyed) return;
                this._destroyIndicator();
                super.destroy();
            }
        }
    );
} else {
    /**
     * Lightweight mock St.Button for standalone testing and headless environments.
     */
    class MockStButton {
        constructor(props = {}) {
            this.label = props.label ?? '';
            this.style_class = props.style_class ?? '';
            this.reactive = Boolean(props.reactive ?? true);
            this.can_focus = Boolean(props.can_focus ?? true);
            this.track_hover = Boolean(props.track_hover ?? true);
            this.visible = props.visible ?? true;
            this._handlers = new Map();
            if (props) {
                this.set(props);
            }
        }

        set(props) {
            Object.assign(this, props);
        }

        show() {
            this.visible = true;
        }

        hide() {
            this.visible = false;
        }

        contains(child) {
            return child === this;
        }

        connect(sig, handler) {
            if (!this._handlers.has(sig)) this._handlers.set(sig, []);
            const id = this._handlers.get(sig).length + 1;
            this._handlers.get(sig).push({ id, handler });
            return id;
        }

        disconnect(id) {
            for (const list of this._handlers.values()) {
                const idx = list.findIndex(h => h.id === id);
                if (idx >= 0) {
                    list.splice(idx, 1);
                    return;
                }
            }
        }

        emit(sig, ...args) {
            const list = this._handlers.get(sig) || [];
            let res = undefined;
            for (const { handler } of list) {
                try {
                    res = handler(this, ...args);
                } catch (e) {
                    console.error(e);
                }
            }
            return res;
        }

        click(event = null) {
            const ev = event || { get_source: () => this, target: this };
            const pressRes = this.emit('button-press-event', ev);
            if (pressRes === (Clutter?.EVENT_STOP ?? true)) {
                return;
            }
            this.emit('button-release-event', ev);
            this.emit('clicked');
        }

        add_style_class_name(name) {
            const classes = new Set((this.style_class || '').split(/\s+/).filter(Boolean));
            classes.add(name);
            this.style_class = Array.from(classes).join(' ');
        }

        remove_style_class_name(name) {
            const classes = new Set((this.style_class || '').split(/\s+/).filter(Boolean));
            classes.delete(name);
            this.style_class = Array.from(classes).join(' ');
        }

        has_style_class_name(name) {
            return (this.style_class || '').split(/\s+/).includes(name);
        }

        add_style_pseudo_class(name) {
            this.add_style_class_name(name);
        }

        remove_style_pseudo_class(name) {
            this.remove_style_class_name(name);
        }
    }

    // Standalone unit test environment
    TaskIndicatorButtonClass = GObject.registerClass(
        {
            GTypeName: 'FUHGlobeTaskIndicatorButton',
            Signals: {
                'mode-changed': {
                    param_types: [GObject.TYPE_STRING],
                },
                'placement-changed': {
                    param_types: [GObject.TYPE_STRING],
                },
                'task-updated': {
                    param_types: [GObject.TYPE_JSOBJECT],
                },
                'completion-state-changed': {
                    param_types: [GObject.TYPE_BOOLEAN],
                },
                'dropdown-toggled': {
                    param_types: [GObject.TYPE_BOOLEAN],
                },
                'enter-event': {
                    param_types: [GObject.TYPE_JSOBJECT],
                    return_type: GObject.TYPE_BOOLEAN,
                },
                'leave-event': {
                    param_types: [GObject.TYPE_JSOBJECT],
                    return_type: GObject.TYPE_BOOLEAN,
                },
                'button-press-event': {
                    param_types: [GObject.TYPE_JSOBJECT],
                    return_type: GObject.TYPE_BOOLEAN,
                },
                'touch-event': {
                    param_types: [GObject.TYPE_JSOBJECT],
                    return_type: GObject.TYPE_BOOLEAN,
                },
                'key-press-event': {
                    param_types: [GObject.TYPE_JSOBJECT],
                    return_type: GObject.TYPE_BOOLEAN,
                },
                'key-focus-in': {},
                'key-focus-out': {},
                'destroy': {},
            },
        },
        class TaskIndicatorButton extends GObject.Object {
            _init(settings = null, taskManager = null, options = {}) {
                super._init();
                this.x = 0;
                this.y = 0;
                this.width = -1;
                this.height = 0;
                this.opacity = 255;
                this.visible = true;
                this.clip_to_allocation = true;
                this._naturalWidth = 120;
                this.children = [];
                this.container = this;
                this.style_class = 'fuhgawz-task-indicator';
                this.style_classes = new Set(['fuhgawz-task-indicator']);
                this._explicitWidth = -1;

                const makeMockStyleActor = (baseClass) => ({
                    style_class: baseClass,
                    style_classes: new Set(baseClass ? [baseClass] : []),
                    visible: false,
                    reactive: false,
                    opacity: 255,
                    show() { this.visible = true; },
                    hide() { this.visible = false; },
                    remove_all_transitions() {},
                    add_style_class_name(name) {
                        this.style_classes.add(name);
                        this.style_class = Array.from(this.style_classes).join(' ');
                    },
                    remove_style_class_name(name) {
                        this.style_classes.delete(name);
                        this.style_class = Array.from(this.style_classes).join(' ');
                    },
                    has_style_class_name(name) {
                        return this.style_classes.has(name);
                    },
                });

                this._taskCapsule = makeMockStyleActor('fuhgawz-task-capsule-host');
                this._taskCapsuleContent = makeMockStyleActor('fuhgawz-task-inline-box');
                this._activityDot = Object.assign(makeMockStyleActor('fuhgawz-task-activity-dot'), {
                    width: 6,
                    height: 6,
                });
                this._percentLabelWidget = Object.assign(makeMockStyleActor('fuhgawz-task-percent-label'), {
                    text: '',
                    set_text(val) { this.text = String(val ?? ''); },
                    get_text() { return this.text; },
                });

                this._compactLabelWidget = {
                    text: '',
                    style_class: 'fuhgawz-task-indicator-label',
                    visible: false,
                    show() { this.visible = true; },
                    hide() { this.visible = false; },
                    connect() { return 1; },
                    clutter_text: { ellipsize: 3 },
                    add_style_class_name(name) {
                        const classes = new Set((this.style_class || '').split(/\s+/).filter(Boolean));
                        classes.add(name);
                        this.style_class = Array.from(classes).join(' ');
                    },
                    remove_style_class_name(name) {
                        const classes = new Set((this.style_class || '').split(/\s+/).filter(Boolean));
                        classes.delete(name);
                        this.style_class = Array.from(classes).join(' ');
                    },
                    has_style_class_name(name) {
                        return (this.style_class || '').split(/\s+/).includes(name);
                    },
                    set_width(w) { this._explicitWidth = w; this.width = w > 0 ? w : this.width; },
                    get_width() { return this._explicitWidth; },
                };
                
                this._statusIconWidget = {
                    icon_name: 'content-loading-symbolic',
                    style_class: 'fuhgawz-task-icon',
                    visible: false,
                    show() { this.visible = true; },
                    hide() { this.visible = false; },
                    set_icon_name(name) { this.icon_name = name; },
                    reactive: true,
                    track_hover: true,
                    connect: () => 1,
                    disconnect: () => {},
                };

                this._mediaGlyphIcon = { icon_name: 'audio-x-generic-symbolic' };
                this._mediaGlyph = { visible: true, show() { this.visible = true; }, hide() { this.visible = false; } };
                this._mediaTitleLabel = { text: '', visible: true, show() { this.visible = true; }, hide() { this.visible = false; } };
                this._mediaWaveWidget = new MiniWaveWidget();
                this._mediaAppLabel = { text: '', visible: true, show() { this.visible = true; }, hide() { this.visible = false; } };
                this._mediaDividerWidget = { visible: true, show() { this.visible = true; }, hide() { this.visible = false; } };
                this._mediaTimeLabel = { text: '', visible: true, show() { this.visible = true; }, hide() { this.visible = false; } };
                this._mediaChip = {
                    visible: false,
                    reactive: false,
                    can_focus: false,
                    style_classes: new Set(),
                    _handlers: new Map(),
                    _nextSignalId: 1,
                    show() { this.visible = true; },
                    hide() { this.visible = false; },
                    add_child() {},
                    connect(signal, handler) {
                        if (!this._handlers.has(signal)) this._handlers.set(signal, []);
                        const id = this._nextSignalId++;
                        this._handlers.get(signal).push({ id, handler });
                        return id;
                    },
                    disconnect(id) {
                        for (const handlers of this._handlers.values()) {
                            const index = handlers.findIndex(entry => entry.id === id);
                            if (index >= 0) {
                                handlers.splice(index, 1);
                                return;
                            }
                        }
                    },
                    emit(signal, ...args) {
                        for (const { handler } of this._handlers.get(signal) || [])
                            handler(this, ...args);
                    },
                    add_style_class_name(name) { this.style_classes.add(name); },
                    remove_style_class_name(name) { this.style_classes.delete(name); },
                    has_style_class_name(name) { return this.style_classes.has(name); },
                };
                this._mediaChip.connect('enter-event', actor => this.onPointerEnter(actor));
                this._mediaChip.connect('leave-event', () => this.onPointerLeave());
                this._mediaChip.connect('key-focus-in', () => this.onFocusEnter());
                this._mediaChip.connect('key-focus-out', () => this.onFocusLeave());
                
                this._sliderToggleIcon = {
                    icon_name: 'go-next-symbolic',
                    style_class: 'fuhgawz-task-toggle-icon',
                    set_icon_name(name) { this.icon_name = name; }
                };
                this._sliderToggleWidget = new MockStButton({
                    label: '>>',
                    visible: false,
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                });
                this._sliderToggleWidget.set({
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                });
                this._sliderToggleWidget.connect('clicked', () => this._handleSliderToggleClicked());
                this._sliderToggleWidget.connect('button-press-event', (actor, event) => {
                    this._handleSliderToggleClicked();
                    return Clutter ? Clutter.EVENT_STOP : true;
                });

                this._telemetryLabelWidget = {
                    text: '',
                    visible: false,
                    opacity: 0,
                    show() { this.visible = true; },
                    hide() { this.visible = false; },
                };

                this._actionIcon = {
                    icon_name: 'view-more-symbolic',
                    style_class: 'fuhgawz-task-action-icon',
                    set_icon_name(name) { this.icon_name = name; }
                };

                this._actionButton = new MockStButton({
                    label: '• • •',
                    child: this._actionIcon,
                    visible: false,
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                });
                this._actionButton.set({
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                });
                this._actionButton.connect('clicked', () => this._handleActionButtonClicked());
                this._actionButton.connect('button-press-event', (actor, event) => {
                    this._handleActionButtonClicked();
                    return Clutter ? Clutter.EVENT_STOP : true;
                });

                this._emptyStateIcon = {
                    icon_name: 'audio-x-generic-symbolic',
                    style_class: 'fuhgawz-mode-empty-icon',
                    set_icon_name(name) { this.icon_name = name; },
                };
                this._emptyStateLabel = {
                    text: '',
                    style_class: 'fuhgawz-mode-empty-label',
                    set_text(val) { this.text = String(val ?? ''); },
                    get_text() { return this.text; },
                };
                this._emptyStatePill = {
                    style_class: 'fuhgawz-mode-empty-pill',
                    style_classes: new Set(['fuhgawz-mode-empty-pill']),
                    visible: false,
                    reactive: false,
                    show() { this.visible = true; },
                    hide() { this.visible = false; },
                    add_style_class_name(name) {
                        this.style_classes.add(name);
                        this.style_class = Array.from(this.style_classes).join(' ');
                    },
                    remove_style_class_name(name) {
                        this.style_classes.delete(name);
                        this.style_class = Array.from(this.style_classes).join(' ');
                    },
                    has_style_class_name(name) {
                        return this.style_classes.has(name);
                    },
                };

                this.contains = (actor) => {
                    return actor === this || this.children.includes(actor) || actor === this._sliderToggleWidget || actor === this._actionButton;
                };

                this.connect('button-press-event', (actor, event) => {
                    return this._handleIndicatorButtonPress(event);
                });
                this.connect('touch-event', (actor, event) => {
                    return this._handleIndicatorTouchEvent(event);
                });

                this.connect('key-press-event', (actor, event) => {
                    return this.handleKeyPress(event);
                });

                this.connect('enter-event', () => this.onPointerEnter());
                this.connect('leave-event', () => this.onPointerLeave());
                this.connect('key-focus-in', () => this.onFocusEnter());
                this.connect('key-focus-out', () => this.onFocusLeave());
                this.can_focus = true;

                this.click = (event = null) => {
                    if (this._placement === 'standalone') {
                        this.toggleDropdown();
                    } else {
                        this.emit('clicked');
                    }
                };

                this._initIndicator(settings, taskManager, options);
            }

            add_child(child) {
                if (!this.children.includes(child)) {
                    this.children.push(child);
                    child._parent = this;
                }
            }

            insert_child_at_index(child, index) {
                this.remove_child(child);
                this.children.splice(index, 0, child);
                child._parent = this;
            }

            remove_child(child) {
                this.children = this.children.filter(c => c !== child);
                if (child._parent === this) child._parent = null;
            }

            get_children() {
                return this.children.slice();
            }

            show() {
                this.visible = true;
            }

            hide() {
                this.visible = false;
            }

            get_transformed_position() {
                return [this.x, this.y];
            }

            get_width() {
                return (this.width !== undefined && this.width > 0) ? this.width : (this._naturalWidth ?? 120);
            }

            set_width(w) {
                this._explicitWidth = w;
                this.width = w;
            }

            get_height() {
                return this.height;
            }

            get_preferred_width(forHeight = -1) {
                const natWidth = this._naturalWidth !== undefined ? this._naturalWidth : ((this.width !== undefined && this.width > 0) ? this.width : 120);
                return [this._minWidth ?? 0, natWidth];
            }

            ease(params) {
                this._easeParams = params;
                if (params.opacity !== undefined) this.opacity = params.opacity;
                if (params.width !== undefined) this.width = params.width;
                if (typeof params.onComplete === 'function') {
                    params.onComplete();
                }
            }

            get_parent() {
                return this._parent || null;
            }

            add_style_class_name(name) {
                if (!this.style_classes) this.style_classes = new Set(['fuhgawz-task-indicator']);
                this.style_classes.add(name);
                this.style_class = Array.from(this.style_classes).join(' ');
            }

            remove_style_class_name(name) {
                if (!this.style_classes) this.style_classes = new Set(['fuhgawz-task-indicator']);
                this.style_classes.delete(name);
                this.style_class = Array.from(this.style_classes).join(' ');
            }

            has_style_class_name(name) {
                return Boolean(this.style_classes?.has(name));
            }

            destroy() {
                if (this._destroyed) return;
                this._destroyIndicator();
                this.children = [];
                this.emit('destroy');
            }
        }
    );
}

// Copy shared methods and accessors onto prototype, excluding constructor and destroy
const protoDescriptors = Object.getOwnPropertyDescriptors(BaseIndicatorLogic.prototype);
for (const [name, descriptor] of Object.entries(protoDescriptors)) {
    if (name !== 'constructor' && name !== 'destroy') {
        Object.defineProperty(TaskIndicatorButtonClass.prototype, name, descriptor);
    }
}

export const TaskIndicatorButton = TaskIndicatorButtonClass;
