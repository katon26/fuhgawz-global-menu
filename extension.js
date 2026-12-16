import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import St from 'gi://St';
import Shell from 'gi://Shell';
import { Extension, gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import { SystemMenu } from './src/systemMenu.js';
import { UserSwitcherController } from './src/userSwitcher.js';
import { QuickSettingsActionsController } from './src/quickSettingsHider.js';
import { VirtualKeyboardDispatcher } from './src/virtualKeyboard.js';
import {
    ProfileManager,
    expandDynamicProfileItems,
    getBookmarksCacheMtime,
    loadBrowserBookmarksAsync,
    resolveDeclarativeMenuAction,
} from './src/profileManager.js';
import { AtspiScanner } from './src/atspiScanner.js';
import { HoverSubMenuMenuItem } from './src/hoverSubMenu.js';
import { TaskManager } from './src/taskManager.js';
import { MediaManager } from './src/mediaManager.js';
import { TaskIndicatorButton } from './src/taskIndicatorButton.js';
import { TerminalTaskSource } from './src/terminalTaskSource.js';
import {
    DEFAULT_METRIC_SENSOR_IDS,
    MAX_CONFIGURABLE_SENSORS,
    MAX_SELECTED_SENSORS,
    SystemMetricsProvider,
    normalizeSelectedSensorIds,
} from './src/systemMetricsProvider.js';
import { SystemMetricsIndicator, togglePinnedSensor } from './src/systemMetricsIndicator.js';
import { bindPanelScrollCapture, isPanelMenuScrollEvent } from './src/panelScrollBinding.js';
import { PANEL_MODES, getActivePanelModes, nextPanelMode } from './src/panelModes.js';

// ── D-Bus Interface XML ──────────────────────────────────────────────────────

const DBusInterfaceXml = `
<node>
  <interface name="org.freedesktop.DBus">
    <method name="GetConnectionUnixProcessID">
      <arg name="connection_name" type="s" direction="in"/>
      <arg name="pid" type="u" direction="out"/>
    </method>
  </interface>
</node>`;

const RegistrarInterfaceXml = `
<node>
  <interface name="com.canonical.AppMenu.Registrar">
    <method name="RegisterWindow">
      <arg type="u" direction="in" name="windowId"/>
      <arg type="o" direction="in" name="menuObjectPath"/>
    </method>
    <method name="UnregisterWindow">
      <arg type="u" direction="in" name="windowId"/>
    </method>
    <method name="GetMenuForWindow">
      <arg type="u" direction="in" name="windowId"/>
      <arg type="s" direction="out" name="service"/>
      <arg type="o" direction="out" name="menuObjectPath"/>
    </method>
  </interface>
</node>`;

const DBusMenuInterfaceXml = `
<node>
  <interface name="com.canonical.dbusmenu">
    <property name="Version" type="u" access="read"/>
    <property name="Status" type="s" access="read"/>
    <method name="GetLayout">
      <arg name="parentId" type="i" direction="in"/>
      <arg name="recursionDepth" type="i" direction="in"/>
      <arg name="propertyNames" type="as" direction="in"/>
      <arg name="revision" type="u" direction="out"/>
      <arg name="layout" type="(ia{sv}av)" direction="out"/>
    </method>
    <method name="Event">
      <arg name="id" type="i" direction="in"/>
      <arg name="eventId" type="s" direction="in"/>
      <arg name="data" type="v" direction="in"/>
      <arg name="timestamp" type="u" direction="in"/>
    </method>
    <signal name="LayoutUpdated">
      <arg name="revision" type="u"/>
      <arg name="parentId" type="i"/>
    </signal>
  </interface>
</node>`;

const DBusProxy = Gio.DBusProxy.makeProxyWrapper(DBusInterfaceXml);
const DBusMenuProxy = Gio.DBusProxy.makeProxyWrapper(DBusMenuInterfaceXml);

// ── Action → Human Label mapping ─────────────────────────────────────────────
//
// Maps known GAction names to human-readable labels. This is how Singularity OS
// handles libadwaita apps that export actions but no menubar: it calls DescribeAll
// and arranges the known actions into logical menu groups.

const ACTION_LABELS = {
    // File-category actions
    'new-window':         'New Window',
    'new-tab':            'New Tab',
    'new':                'New',
    'open':               'Open…',
    'open-file':          'Open File…',
    'open-folder':        'Open Folder…',
    'save':               'Save',
    'save-as':            'Save As…',
    'save-all':           'Save All',
    'print':              'Print…',
    'close':              'Close',
    'close-tab':          'Close Tab',
    'close-window':       'Close Window',
    'close-other-pages':  'Close Other Pages',
    'close-current-page': 'Close Current Page',
    'quit':               'Quit',
    'revert':             'Revert',
    'discard-changes':    'Discard Changes',

    // Edit-category actions
    'undo':               'Undo',
    'redo':               'Redo',
    'cut':                'Cut',
    'copy':               'Copy',
    'paste':              'Paste',
    'select-all':         'Select All',
    'find':               'Find…',
    'find-replace':       'Find and Replace…',
    'preferences':        'Preferences',
    'prefs':              'Preferences',
    'edit-profile':       'Edit Profile…',
    'clear-history':      'Clear Recent Files',
    'show-preferences':   'Preferences',

    // View-category actions
    'fullscreen':         'Fullscreen',
    'zoom-in':            'Zoom In',
    'zoom-out':           'Zoom Out',
    'zoom-default':       'Reset Zoom',
    'zoom-normal':        'Reset Zoom',
    'show-sidebar':       'Show Sidebar',
    'toggle-sidebar':     'Toggle Sidebar',
    'show-overview':      'Show Overview',
    'show-open-tabs':     'Show Open Tabs',
    'interface-style':    'Appearance',
    'tab.read-only':      'Read-Only Mode',
    'toggle-controls':    'Toggle Controls',
    'show-line-numbers':  'Show Line Numbers',
    'show-right-margin':  'Show Right Margin',
    'highlight-syntax':   'Highlight Syntax',
    'word-wrap':          'Word Wrap',

    // Navigate-category actions
    'go-back':            'Back',
    'go-forward':         'Forward',
    'go-home':            'Home',
    'go-up':              'Up',
    'reload':             'Reload',
    'refresh':            'Refresh',

    // Help-category actions
    'about':              'About',
    'help':               'Help',
    'shortcuts':          'Keyboard Shortcuts',
    'keyboard-shortcuts': 'Keyboard Shortcuts',

    // Software Center
    'sources':            'Software Sources',
    'autoupdate':         'Auto-Update',
    'check-for-updates':  'Check for Updates',
    'update':             'Update',
    'install':            'Install',
    'uninstall':          'Uninstall',

    // Media actions (Celluloid, etc.)
    'save-playlist':      'Save Playlist',
    'toggle-fullscreen':  'Toggle Fullscreen',

    // Internal / dangerous actions to HIDE (set to null)
    'focus-tab-by-uuid':  null,
    'make-default':       null,  // disabled on most systems, not useful
    'nop':                null,  // no-op internal action
    'verbose':            null,  // debug action
    'restart':            null,  // internal gnome-software restart
    'shutdown':           null,  // dangerous — no confirmation dialog
    'reboot':             null,  // dangerous — no confirmation dialog
    'reboot-and-install': null,  // dangerous — no confirmation dialog
    'show-offline-update-error': null,  // internal
};

// Groups define which menu a given action belongs to.
const ACTION_GROUPS = [
    {
        label: 'File',
        actions: [
            'new', 'new-window', 'new-tab', 'open', 'open-file', 'open-folder',
            'save', 'save-as', 'save-all', 'print',
            'close', 'close-tab', 'close-window', 'close-other-pages', 'close-current-page',
            'quit', 'revert', 'discard-changes',
        ],
    },
    {
        label: 'Edit',
        actions: [
            'undo', 'redo', 'cut', 'copy', 'paste', 'select-all',
            'find', 'find-replace', 'preferences', 'prefs', 'edit-profile',
            'clear-history', 'show-preferences',
        ],
    },
    {
        label: 'View',
        actions: [
            'fullscreen', 'zoom-in', 'zoom-out', 'zoom-default', 'zoom-normal',
            'show-sidebar', 'toggle-sidebar', 'show-overview', 'show-open-tabs',
            'interface-style', 'tab.read-only', 'toggle-controls',
            'show-line-numbers', 'show-right-margin', 'highlight-syntax', 'word-wrap',
        ],
    },
    {
        label: 'Go',
        actions: [
            'go-back', 'go-forward', 'go-home', 'go-up', 'reload', 'refresh',
        ],
    },
    {
        label: 'Media',
        actions: [
            'save-playlist', 'toggle-fullscreen',
        ],
    },
    {
        label: 'Tools',
        actions: [
            'sources', 'autoupdate', 'check-for-updates', 'update',
            'install', 'uninstall',
        ],
    },
    {
        label: 'Help',
        actions: [
            'about', 'help', 'shortcuts', 'keyboard-shortcuts',
        ],
    },
];

// ── D-Bus Menu Registrar Service ─────────────────────────────────────────────
//
// Owns com.canonical.AppMenu.Registrar on the session bus.
// GTK3 apps (via appmenu-gtk-module) and Electron apps call RegisterWindow()
// to hand us their menu object path.

class DBusMenuRegistrar {
    constructor(onUpdate) {
        this._onUpdate = onUpdate;
        this._registry = new Map();
        this._pidRegistry = new Map();

        this._dbusProxy = new DBusProxy(
            Gio.DBus.session,
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus'
        );

        this._dbusObjId = 0;
        this._ownNameId = 0;
        this._initDBus();
    }

    _initDBus() {
        const nodeInfo = Gio.DBusNodeInfo.new_for_xml(RegistrarInterfaceXml);

        this._dbusObjId = Gio.DBus.session.register_object(
            '/com/canonical/AppMenu/Registrar',
            nodeInfo.interfaces[0],
            this._handleMethodCall.bind(this),
            null,
            null
        );
        console.log('FUHGlobe: Registered D-Bus object /com/canonical/AppMenu/Registrar');

        this._ownNameId = Gio.bus_own_name(
            Gio.BusType.SESSION,
            'com.canonical.AppMenu.Registrar',
            Gio.BusNameOwnerFlags.NONE,
            null,
            (_conn, name) => {
                console.log(`FUHGlobe: Successfully acquired bus name ${name}`);
            },
            (_conn, name) => {
                console.error(`FUHGlobe: Failed to acquire bus name ${name}`);
            }
        );
    }

    _handleMethodCall(connection, sender, objectPath, interfaceName, methodName, parameters, invocation) {
        const args = parameters.deepUnpack();

        if (methodName === 'RegisterWindow') {
            const [windowId, menuObjectPath] = args;
            console.log(`FUHGlobe: RegisterWindow windowId=${windowId} path=${menuObjectPath} sender=${sender}`);

            this._dbusProxy.GetConnectionUnixProcessIDRemote(sender, (res, err) => {
                let pid = 0;
                if (!err && res) {
                    pid = res[0];
                }
                console.log(`FUHGlobe: RegisterWindow resolved PID=${pid} for sender=${sender}`);

                const entry = { service: sender, path: menuObjectPath, pid, windowId };
                this._registry.set(windowId, entry);
                if (pid > 0) {
                    this._pidRegistry.set(pid, entry);
                }

                this._onUpdate();
            });

            invocation.return_value(null);

        } else if (methodName === 'UnregisterWindow') {
            const [windowId] = args;
            console.log(`FUHGlobe: UnregisterWindow windowId=${windowId}`);

            const entry = this._registry.get(windowId);
            if (entry) {
                if (entry.pid > 0) {
                    this._pidRegistry.delete(entry.pid);
                }
                this._registry.delete(windowId);
            }
            this._onUpdate();
            invocation.return_value(null);

        } else if (methodName === 'GetMenuForWindow') {
            const [windowId] = args;
            const entry = this._registry.get(windowId);
            if (entry) {
                invocation.return_value(
                    GLib.Variant.new('(so)', [entry.service, entry.path])
                );
            } else {
                invocation.return_dbus_error(
                    'org.freedesktop.DBus.Error.Failed',
                    'Window not registered'
                );
            }
        }
    }

    getEntryByWindowId(windowId) {
        return this._registry.get(windowId) || null;
    }

    getEntryByPid(pid) {
        return this._pidRegistry.get(pid) || null;
    }

    destroy() {
        if (this._ownNameId) {
            Gio.bus_unown_name(this._ownNameId);
            this._ownNameId = 0;
        }
        if (this._dbusObjId) {
            Gio.DBus.session.unregister_object(this._dbusObjId);
            this._dbusObjId = 0;
        }
        this._registry.clear();
        this._pidRegistry.clear();
        console.log('FUHGlobe: Registrar destroyed');
    }
}

// ── Utility: clean mnemonic underscores from menu labels ─────────────────────

function _cleanLabel(raw) {
    if (!raw) return '';
    return raw.replace(/_([a-zA-Z0-9])/g, '$1');
}

// ── Application Menu Button (position 0, left box) ──────────────────────────
//
// Shows app icon + bold name. Dropdown: About / Hide / Maximize|Restore / Quit.

const AppMenuButton = GObject.registerClass(
class AppMenuButton extends PanelMenu.Button {
    _init(metaWindow, profile = null, dispatcher = null) {
        super._init(0.0, 'FUHGlobeAppMenuButton');
        this.add_style_class_name('fuhgawz-panel-button');

        this._window = metaWindow;
        this._profile = profile;
        this._dispatcher = dispatcher;

        this._box = new St.BoxLayout({
            style_class: 'panel-status-menu-box fuhgawz-menu-box',
        });
        this._icon = null;

        const tracker = Shell.WindowTracker.get_default();
        const app = tracker ? tracker.focus_app : null;

        if (app && metaWindow) {
            try {
                this._icon = app.create_icon_texture(16);
                if (this._icon) this._box.add_child(this._icon);
            } catch (e) {
                console.log(`FUHGlobe: Could not create app icon: ${e}`);
                this._icon = null;
            }
        }

        let appLabel = this._resolveAppLabel(metaWindow, profile, app);
        this.accessible_name = appLabel || _('Application Menu');
        this.tooltip_text = _('Scroll to switch between global menu, media, live tasks, and system metrics');

        this._label = new St.Label({
            text: appLabel,
            style_class: 'fuhgawz-app-title',
            y_align: Clutter.ActorAlign.CENTER,
            visible: Boolean(metaWindow),
        });
        this._box.add_child(this._label);
        if (!metaWindow)
            this._label.hide();

        this.add_child(this._box);

        this._taskIndicator = null;
        this._progressBar = null;

        this._buildMenu(appLabel);

        // Remove default PanelMenu ClickGesture so it does not intercept or cancel events on child buttons (>> and • • •)
        if (this._clickGesture && typeof this.remove_action === 'function') {
            try {
                this.remove_action(this._clickGesture);
            } catch (e) {}
            this._clickGesture = null;
        }

        this.connect('button-press-event', (actor, event) => {
            const indicatorEmbedded = this._hasEmbeddedIndicator();
            const source = event?.get_source ? event.get_source() : (event?.target || null);
            if (indicatorEmbedded && this._taskIndicator._mediaChipUsesButton && this._isMediaChipActor(source)) {
                // Keep this event on the St.Button. Its clicked signal opens
                // the media card after a complete press/release activation.
                return Clutter ? Clutter.EVENT_PROPAGATE : false;
            }
            if (indicatorEmbedded && this._taskIndicator._mediaChipUsesButton && this._taskIndicator._mediaChip?.pressed)
                return Clutter ? Clutter.EVENT_PROPAGATE : false;
            let isIndicator = indicatorEmbedded && this._isIndicatorActor(source);
            if (!isIndicator && indicatorEmbedded) {
                try {
                    const coords = event?.get_coords?.();
                    const x = coords?.[0] ?? -1;
                    const y = coords?.[1] ?? -1;
                    if (this._isIndicatorAtPoint(x, y)) {
                        isIndicator = true;
                    }
                } catch (e) {}
            }
            if (isIndicator) {
                let button = 1;
                try { button = event?.get_button?.() ?? 1; } catch (e) {}
                if (this._taskIndicator?._isMediaDisplay) {
                    if (button === 2) {
                        this._taskIndicator._invokeMediaCommand?.('playPause');
                    } else if (button === 3) {
                        return Clutter ? Clutter.EVENT_PROPAGATE : false;
                    } else {
                        this._taskIndicator.toggleMediaCard();
                    }
                    return Clutter ? Clutter.EVENT_STOP : true;
                } else if (this._taskIndicator) {
                    this._taskIndicator.toggleDropdown();
                    return Clutter ? Clutter.EVENT_STOP : true;
                }
                return Clutter ? Clutter.EVENT_STOP : true;
            }

            if (this._window && this.menu && typeof this.menu.toggle === 'function') {
                this.menu.toggle();
            }
            return Clutter ? Clutter.EVENT_STOP : true;
        });

        this.connect('touch-event', (actor, event) => {
            const indicatorEmbedded = this._hasEmbeddedIndicator();
            const eventType = typeof event?.type === 'function' ? event.type() : event?.type;
            const source = event?.get_source ? event.get_source() : (event?.target || null);
            if (indicatorEmbedded && this._taskIndicator._mediaChipUsesButton && this._isMediaChipActor(source))
                return Clutter ? Clutter.EVENT_PROPAGATE : false;
            if (indicatorEmbedded && this._taskIndicator._mediaChipUsesButton && this._taskIndicator._mediaChip?.pressed)
                return Clutter ? Clutter.EVENT_PROPAGATE : false;
            let isIndicator = indicatorEmbedded && this._isIndicatorActor(source);
            if (!isIndicator && indicatorEmbedded) {
                try {
                    const coords = event?.get_coords?.();
                    const x = coords?.[0] ?? -1;
                    const y = coords?.[1] ?? -1;
                    if (this._isIndicatorAtPoint(x, y)) {
                        isIndicator = true;
                    }
                } catch (e) {}
            }

            if (isIndicator) {
                if (eventType === Clutter?.EventType?.TOUCH_BEGIN || eventType === 9) {
                    return Clutter ? Clutter.EVENT_STOP : true;
                }
                if (eventType === Clutter?.EventType?.TOUCH_END || eventType === 11) {
                    if (this._taskIndicator?._isMediaDisplay) {
                        this._taskIndicator.toggleMediaCard();
                    } else if (this._taskIndicator) {
                        this._taskIndicator.toggleDropdown();
                    }
                    return Clutter ? Clutter.EVENT_STOP : true;
                }
                return Clutter ? Clutter.EVENT_STOP : true;
            }

            if (eventType === Clutter?.EventType?.TOUCH_BEGIN || eventType === 9) {
                return Clutter ? Clutter.EVENT_STOP : true;
            }
            if (eventType === Clutter?.EventType?.TOUCH_END || eventType === 11) {
                if (this._window && this.menu && typeof this.menu.toggle === 'function') {
                    this.menu.toggle();
                }
                return Clutter ? Clutter.EVENT_STOP : true;
            }
            return Clutter ? Clutter.EVENT_PROPAGATE : false;
        });

        if (this.menu && typeof this.menu.toggle === 'function') {
            const origToggle = this.menu.toggle.bind(this.menu);
            this.menu.toggle = () => {
                if (!this._window) {
                    return;
                }
                const indicatorEmbedded = this._hasEmbeddedIndicator();
                if (indicatorEmbedded && this._taskIndicator._childClickInProgress) {
                    return;
                }
                if (indicatorEmbedded) {
                    const event = Clutter?.get_current_event ? Clutter.get_current_event() : null;
                    if (event) {
                        const source = event.get_source ? event.get_source() : (event.target || null);
                        if (this._isIndicatorActor(source)) {
                            return;
                        }
                    }
                    try {
                        const [x, y] = global.get_pointer ? global.get_pointer() : [-1, -1];
                        if (this._isIndicatorAtPoint(x, y)) {
                            return;
                        }
                    } catch (e) {}
                }
                return origToggle();
            };
        }

        this._destroyed = false;
        this._idleRevealed = true;
        this._idleInitialised = false;
        this._idleRevealMs = 180;
        this._panelView = 'menu';

        this.connect('destroy', () => {
            this._destroyed = true;
            this._window = null;
            this._profile = null;
            this._dispatcher = null;
            this._globalMenu = null;
            this._taskIndicator = null;
        });

        this.connect('scroll-event', (_actor, event) => {
            return this._globalMenu?.handlePanelScroll?.(event) ?? Clutter.EVENT_PROPAGATE;
        });
        this.menu?.actor?.connect('scroll-event', (_actor, event) => {
            return this._globalMenu?.handlePanelScroll?.(event) ?? Clutter.EVENT_PROPAGATE;
        });

        this.connect('enter-event', () => {
            if (!this._hasIndicatorEnterHandler) {
                this._globalMenu?._taskIndicator?.onAppMenuEnter?.();
            }
        });
        this.connect('leave-event', () => {
            if (!this._hasIndicatorEnterHandler) {
                this._globalMenu?._taskIndicator?.onMenuZoneLeave?.();
            }
        });

        if (!metaWindow) {
            this._syncPanelHostVisibility();
        }
    }

    // ---------------------------------------------------------------------
    // Idle hide / reveal (driven by TaskIndicatorButton)
    //
    // The panel slot keeps its width and stays reactive at zero opacity, so the
    // pointer can still enter it: the menu is *reserved*, not removed, and
    // nothing in the bar shifts when it comes back.
    // ---------------------------------------------------------------------

    setIdleRevealed(revealed, { animate = true, force = false } = {}) {
        if (this._destroyed)
            return;
        // Alternative panel views own this reserved area until the user
        // scrolls back to the application menu. Under Strict Isolation
        // (_panelViewManaged without Hybrid Unified), menu mode never collapses the global menu list.
        const strictIsolatedMenu = Boolean(
            this._taskIndicator?._panelViewManaged &&
            !this._taskIndicator?.isHybridMenuActive?.()
        );
        const next = this._panelView === 'menu' && (
            strictIsolatedMenu ? true : Boolean(revealed)
        );
        if (!force && this._idleRevealed === next && this._idleInitialised)
            return;
        this._idleRevealed = next;
        this._idleInitialised = true;

        const duration = next ? this._idleRevealMs : Math.round(this._idleRevealMs * 0.6);
        const alternateView = this._panelView !== 'menu';

        // Keep the app identity independent of whichever scroll mode owns the
        // menu-list area; only that list and its reserved slots are hidden.
        if (this._label) {
            this._label.remove_all_transitions?.();
            this._label.opacity = 255;
        }
        if (this._icon) {
            this._icon.remove_all_transitions?.();
            this._icon.opacity = 255;
        }
        this._syncPanelHostVisibility();

        // 2. Global Menu Button Pool (PooledMenuButtons File, Edit, View, etc.)
        const pool = this._globalMenu?._buttonPool || [];
        const overflow = this._globalMenu?._overflowButtons || [];
        const activeCount = this._globalMenu?._activeSlotIndex ?? pool.length;
        for (let i = 0; i < pool.length; i++) {
            const slot = pool[i];
            if (!slot) continue;
            slot.remove_all_transitions?.();
            if (alternateView) {
                slot.opacity = 0;
                slot.visible = false;
                slot.hide?.();
                if (slot.container && slot.container !== slot) {
                    slot.container.visible = false;
                    slot.container.hide?.();
                }
                continue;
            }
            const isActive = i < activeCount && slot._mode !== null;
            if (!isActive) {
                slot.visible = false;
                slot.hide?.();
                if (slot.container && slot.container !== slot) {
                    slot.container.visible = false;
                    slot.container.hide?.();
                }
                continue;
            }
            slot.visible = true;
            slot.show?.();
            if (slot.container && slot.container !== slot) {
                slot.container.visible = true;
                slot.container.show?.();
            }
            if (!animate) {
                slot.opacity = next ? 255 : 0;
            } else {
                slot.ease({
                    opacity: next ? 255 : 0,
                    duration,
                    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                    onComplete: () => {
                        if (!next && this._idleRevealed === false) {
                            slot.opacity = 0;
                        }
                    },
                });
            }
        }
        for (const slot of overflow) {
            if (!slot) continue;
            slot.remove_all_transitions?.();
            if (alternateView) {
                slot.opacity = 0;
                slot.visible = false;
                slot.hide?.();
                if (slot.container && slot.container !== slot) {
                    slot.container.visible = false;
                    slot.container.hide?.();
                }
                continue;
            }
            slot.visible = true;
            slot.show?.();
            if (slot.container && slot.container !== slot) {
                slot.container.visible = true;
                slot.container.show?.();
            }
            if (!animate) {
                slot.opacity = next ? 255 : 0;
            } else {
                slot.ease({
                    opacity: next ? 255 : 0,
                    duration,
                    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                    onComplete: () => {
                        if (!next && this._idleRevealed === false) {
                            slot.opacity = 0;
                        }
                    },
                });
            }
        }

        // 3. Fallback compatibility for test mocks where only _box exists
        if (!this._label && !this._globalMenu && this._box) {
            this._box.remove_all_transitions?.();
            this._box.opacity = next ? 255 : 0;
        }
    }

    isAnyMenuOpen() {
        if (this.menu && this.menu.isOpen) return true;
        if (this._globalMenu) {
            const pool = this._globalMenu._buttonPool || [];
            const overflow = this._globalMenu._overflowButtons || [];
            for (const btn of [...pool, ...overflow]) {
                if (btn?.menu?.isOpen) return true;
            }
        }
        return false;
    }

    isIdleRevealed() {
        return this._idleRevealed;
    }

    setPanelView(view) {
        if (this._destroyed)
            return;
        this._panelView = view;
        this._syncPanelHostVisibility();
        if (view === 'menu') {
            if (this._taskIndicator?._panelViewManaged && !this._taskIndicator?.isHybridMenuActive?.()) {
                this.setIdleRevealed(true, { animate: false, force: true });
            } else {
                if (this._taskIndicator?._syncMenuZone)
                    this._taskIndicator._syncMenuZone();
                else
                    this.setIdleRevealed(true, { animate: true, force: true });
                // Alternate views hide menu actors outright. Re-show them even if
                // the logical idle state was already false while that view owned
                // the panel slot.
                this.setIdleRevealed(this._idleRevealed, { animate: false, force: true });
            }
        } else {
            this.setIdleRevealed(false, { animate: true, force: true });
        }
    }

    _syncPanelHostVisibility() {
        const hasWindow = Boolean(this._window);
        // App identity is a persistent panel entity, not one of the scroll
        // modes. In Hybrid Unified menu mode, keep the host visible if an
        // embedded live indicator is displayed while still hiding app identity
        // when no window is focused.
        const showAppIdentity = hasWindow;
        const showHost = hasWindow || Boolean(this._hasEmbeddedIndicator?.());

        if (this._label) {
            this._label.visible = showAppIdentity;
            if (showAppIdentity)
                this._label.show();
            else
                this._label.hide();
        }
        if (this._icon) {
            this._icon.visible = showAppIdentity;
            if (showAppIdentity)
                this._icon.show?.();
            else
                this._icon.hide?.();
        }

        if (this.container && this.container !== this) {
            this.container.visible = showHost;
            if (showHost)
                this.container.show?.();
            else
                this.container.hide?.();
        }
        this.visible = showHost;
        if (showHost)
            this.show();
        else
            this.hide();
    }

    setIdleRevealDuration(ms) {
        this._idleRevealMs = Math.max(0, Number(ms) || 0);
    }

    _hasEmbeddedIndicator() {
        return Boolean(
            this._taskIndicator &&
            this._taskIndicator.visible !== false &&
            !this._taskIndicator._isHidden &&
            this._taskIndicator._placement !== 'standalone' &&
            (!this._taskIndicator._panelViewManaged || Boolean(this._taskIndicator.isHybridMenuActive?.()))
        );
    }

    _isIndicatorActor(source) {
        if (!source || !this._hasEmbeddedIndicator())
            return false;
        const target = this._taskIndicator;
        if (source === target || source === this._taskIndicator._box || source === this._taskIndicator._mediaChip) return true;
        if (typeof target.contains === 'function') {
            try { if (target.contains(source)) return true; } catch (e) {}
        }
        if (this._taskIndicator._box && typeof this._taskIndicator._box.contains === 'function') {
            try { if (this._taskIndicator._box.contains(source)) return true; } catch (e) {}
        }
        if (this._taskIndicator._mediaChip && typeof this._taskIndicator._mediaChip.contains === 'function') {
            try { if (this._taskIndicator._mediaChip.contains(source)) return true; } catch (e) {}
        }
        if (typeof this._taskIndicator.isDescendantOf === 'function') {
            try {
                if (this._taskIndicator.isDescendantOf(source, this._taskIndicator)) return true;
                if (this._taskIndicator._box && this._taskIndicator.isDescendantOf(source, this._taskIndicator._box)) return true;
                if (this._taskIndicator._mediaChip && this._taskIndicator.isDescendantOf(source, this._taskIndicator._mediaChip)) return true;
            } catch (e) {}
        }
        return false;
    }

    _isMediaChipActor(source) {
        const chip = this._taskIndicator?._mediaChip;
        if (!source || !chip) return false;
        if (source === chip) return true;
        try {
            return this._taskIndicator.isDescendantOf(source, chip);
        } catch (e) {
            return false;
        }
    }

    _isIndicatorAtPoint(x, y) {
        if (x < 0 || y < 0 || !this._hasEmbeddedIndicator())
            return false;
        const targets = [];
        if (this._taskIndicator._mediaChip && this._taskIndicator._mediaChip.visible) {
            targets.push(this._taskIndicator._mediaChip);
            if (this._taskIndicator._mediaChip.get_children) {
                try { targets.push(...this._taskIndicator._mediaChip.get_children()); } catch (e) {}
            }
        }
        if (this._taskIndicator._box) targets.push(this._taskIndicator._box);
        targets.push(this._taskIndicator);

        for (const target of targets.filter(t => t && t.visible !== false)) {
            if (typeof target.get_transformed_position === 'function' && typeof target.get_transformed_size === 'function') {
                try {
                    const [tx, ty] = target.get_transformed_position();
                    const [tw, th] = target.get_transformed_size();
                    if (tw > 0 && th > 0 && x >= tx - 6 && x <= tx + tw + 6 && y >= ty - 6 && y <= ty + th + 10) {
                        return true;
                    }
                } catch (e) {}
            }
        }
        return false;
    }

    _ensureIndicatorAtEnd() {
        if (!this._taskIndicator) return;
        const indicatorActor = this._taskIndicator;
        const curParent = (typeof indicatorActor.get_parent === 'function') ? indicatorActor.get_parent() : indicatorActor._parent;
        if (curParent === this._box) {
            if (typeof this._box.set_child_above_sibling === 'function') {
                try {
                    this._box.set_child_above_sibling(indicatorActor, null);
                    return;
                } catch (e) {}
            }
            const children = this._box.get_children ? this._box.get_children() : (this._box.children || []);
            const lastIdx = children.length - 1;
            const curIdx = children.indexOf(indicatorActor);
            if (curIdx !== -1 && curIdx !== lastIdx && lastIdx > 0) {
                if (typeof this._box.set_child_at_index === 'function') {
                    this._box.set_child_at_index(indicatorActor, lastIdx);
                } else if (typeof this._box.insert_child_at_index === 'function') {
                    this._box.insert_child_at_index(indicatorActor, lastIdx);
                }
            }
        }
    }

    vfunc_allocate(box) {
        super.vfunc_allocate(box);
        if (this._progressBar && this._progressBar.visible && (this._progressBar.get_parent() === this || this._progressBar._parent === this)) {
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

    _resolveAppLabel(metaWindow, profile = null, app = null) {
        const isInstancePattern = (str) => !str || /(^|\b|_|-|:)instance[\d\-_() ]*($|\b|_|-|:)/i.test(String(str).trim()) || /^instance[\d\-_()]*$/i.test(String(str).trim());
        const wmClass = metaWindow && metaWindow.get_wm_class ? (metaWindow.get_wm_class() || '') : '';
        const wmInstance = metaWindow && metaWindow.get_wm_class_instance ? (metaWindow.get_wm_class_instance() || '') : '';
        if (wmClass.toLowerCase().includes('antigravity') || wmInstance.toLowerCase().includes('antigravity')) {
            return 'Antigravity';
        }
        if (profile && profile.app_menu && profile.app_menu.label && !isInstancePattern(profile.app_menu.label)) {
            return profile.app_menu.label;
        }
        if (app && app.get_name && !isInstancePattern(app.get_name())) {
            return app.get_name();
        }
        if (metaWindow && metaWindow.get_title && !isInstancePattern(metaWindow.get_title())) {
            return metaWindow.get_title();
        }
        if (wmClass && !isInstancePattern(wmClass)) {
            return wmClass.charAt(0).toUpperCase() + wmClass.slice(1);
        }
        if (wmInstance && !isInstancePattern(wmInstance)) {
            return wmInstance.charAt(0).toUpperCase() + wmInstance.slice(1);
        }
        if (app && typeof app.get_id === 'function') {
            const appId = app.get_id().replace(/\.desktop$/i, '');
            const lastPart = appId.split('.').pop();
            if (lastPart && !isInstancePattern(lastPart)) {
                return lastPart.charAt(0).toUpperCase() + lastPart.slice(1);
            }
        }
        return metaWindow ? _('Application') : _('Desktop');
    }

    clearWindow() {
        if (this._destroyed)
            return;
        this._window = null;
        this._profile = null;
        this._dispatcher = null;

        if (this._icon) {
            try {
                this._box.remove_child(this._icon);
                this._icon.destroy();
            } catch (e) {}
            this._icon = null;
        }

        if (this._label) {
            this._label.set_text('');
            this._label.opacity = 255;
            this._label.visible = false;
            this._label.hide();
        }
        this.accessible_name = _('Application Menu');
        this.menu?.removeAll?.();
        this._syncPanelHostVisibility();
        this._ensureIndicatorAtEnd();
        this.setIdleRevealed(true, { animate: false, force: true });
    }

    updateForWindow(metaWindow, profile = null, dispatcher = null) {
        if (this._destroyed)
            return;
        this._window = metaWindow;
        this._profile = profile;
        this._dispatcher = dispatcher;

        if (this._icon) {
            try {
                this._box.remove_child(this._icon);
                this._icon.destroy();
            } catch (e) {}
            this._icon = null;
        }

        const tracker = Shell.WindowTracker.get_default();
        const app = tracker ? tracker.focus_app : null;

        if (app && metaWindow) {
            try {
                this._icon = app.create_icon_texture(16);
                if (this._icon) this._box.insert_child_at_index(this._icon, 0);
            } catch (e) {
                this._icon = null;
            }
        }

        let appLabel = this._resolveAppLabel(metaWindow, profile, app);

        this.accessible_name = appLabel || _('Application Menu');
        if (this._label) {
            this._label.set_text(appLabel);
            this._label.visible = Boolean(metaWindow);
            if (metaWindow)
                this._label.show();
            else
                this._label.hide();
        }

        if (this.menu) {
            this.menu.removeAll();
        }
        this._buildMenu(appLabel);

        this._syncPanelHostVisibility();
        this._ensureIndicatorAtEnd();

        const usesMenuZoneSharing = !this._taskIndicator?._panelViewManaged || Boolean(this._taskIndicator?.isHybridMenuActive?.());
        if (usesMenuZoneSharing &&
            this._panelView === 'menu' &&
            this._taskIndicator?.hasLiveIndicator?.() &&
            !this._taskIndicator?._isPointerInZone &&
            (this._taskIndicator?._menuIdleHideEnabled ?? true)) {
            this.setIdleRevealed(false, { animate: false, force: true });
        } else {
            this.setIdleRevealed(this._panelView === 'menu', { animate: false, force: true });
        }
    }

    updateTitle(metaWindow) {
        if (this._destroyed || !metaWindow || metaWindow !== this._window) return;
        const tracker = Shell.WindowTracker.get_default();
        const app = tracker ? tracker.focus_app : null;
        let appLabel = this._resolveAppLabel(metaWindow, this._profile, app);

        if (this._label && this._label.get_text() !== appLabel) {
            this._label.set_text(appLabel);
            this.accessible_name = appLabel;
        }
        this._ensureIndicatorAtEnd();

        if (this._label) {
            this._label.opacity = 255;
        }
        if (this._icon) {
            this._icon.opacity = 255;
        }
        this._syncPanelHostVisibility();

        if (this._panelView === 'menu' && !this._taskIndicator?.hasLiveIndicator?.() && !this._idleRevealed) {
            this.setIdleRevealed(true, { animate: false, force: true });
        }
    }

    _triggerAboutAction(appLabel) {
        _triggerAboutAction(this._window, this._dispatcher, appLabel);
    }

    _buildMenu(appLabel) {
        if (!this._window) {
            const itemAbout = new PopupMenu.PopupMenuItem(_('About GNOME…'));
            itemAbout.connect('activate', () => {
                this.menu.close(BoxPointer.PopupAnimation.NONE);
                try {
                    Gio.Subprocess.new(
                        ['gnome-control-center', 'info-overview'],
                        Gio.SubprocessFlags.NONE
                    );
                } catch (e) {
                    console.error(`FUHGlobe: Failed to launch gnome-control-center: ${e}`);
                }
            });
            this.menu.addMenuItem(itemAbout);

            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            const itemSettings = new PopupMenu.PopupMenuItem(_('Preferences…'));
            itemSettings.connect('activate', () => {
                this.menu.close(BoxPointer.PopupAnimation.NONE);
                try {
                    Gio.Subprocess.new(
                        ['gnome-control-center'],
                        Gio.SubprocessFlags.NONE
                    );
                } catch (e) {
                    console.error(`FUHGlobe: Failed to launch settings: ${e}`);
                }
            });
            this.menu.addMenuItem(itemSettings);
            return;
        }

        // Check if profile defines an app_menu
        if (this._profile && this._profile.app_menu && Array.isArray(this._profile.app_menu.items)) {
            for (const item of this._profile.app_menu.items) {
                if (item.type === 'separator') {
                    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                    continue;
                }

                let label = item.label || '';
                if (appLabel && appLabel !== 'Code' && appLabel !== 'Visual Studio Code') {
                    label = label
                        .replace(/Visual Studio Code/g, appLabel)
                        .replace(/\bCode\b/g, appLabel);
                }
                label = label.replace(/\{\{appName\}\}/g, appLabel);

                const menuItem = new PopupMenu.PopupMenuItem(label);

                if (item.shortcut && item.shortcut.trim()) {
                    const shortcutLabel = new St.Label({
                        text: item.shortcut,
                        style_class: 'popup-inactive-menu-item',
                        x_align: Clutter.ActorAlign.END,
                        x_expand: true,
                    });
                    menuItem.add_child(shortcutLabel);
                }

                _wireDeclarativeMenuItem(menuItem, this.menu, this._window, this._dispatcher, item, appLabel);

                this.menu.addMenuItem(menuItem);
            }
            return;
        }

        // Per-app dropdown
        const itemAbout = new PopupMenu.PopupMenuItem(_('About %s…').replace('%s', appLabel));
        itemAbout.connect('activate', () => {
            this.menu.close(BoxPointer.PopupAnimation.NONE);
            this._triggerAboutAction(appLabel);
        });
        this.menu.addMenuItem(itemAbout);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const itemHide = new PopupMenu.PopupMenuItem(_('Hide %s').replace('%s', appLabel));
        itemHide.connect('activate', () => {
            this.menu.close(BoxPointer.PopupAnimation.NONE);
            try { this._window.minimize(); } catch (e) { /* destroyed */ }
        });
        this.menu.addMenuItem(itemHide);

        let isMaximized = false;
        try {
            isMaximized = (typeof this._window.is_maximized === 'function')
                ? this._window.is_maximized()
                : this._window.get_maximized() === Meta.MaximizeFlags.BOTH;
        } catch (e) { /* ignore */ }

        const itemMaximize = new PopupMenu.PopupMenuItem(
            isMaximized ? _('Restore window') : _('Maximize window')
        );
        itemMaximize.connect('activate', () => {
            this.menu.close(BoxPointer.PopupAnimation.NONE);
            try {
                if (isMaximized) {
                    if (typeof this._window.is_maximized === 'function')
                        this._window.unmaximize();
                    else
                        this._window.unmaximize(Meta.MaximizeFlags.BOTH);
                } else {
                    if (typeof this._window.is_maximized === 'function')
                        this._window.maximize();
                    else
                        this._window.maximize(Meta.MaximizeFlags.BOTH);
                }
            } catch (e) { /* destroyed */ }
        });
        this.menu.addMenuItem(itemMaximize);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const itemQuit = new PopupMenu.PopupMenuItem(_('Quit %s').replace('%s', appLabel));
        itemQuit.connect('activate', () => {
            this.menu.close(BoxPointer.PopupAnimation.NONE);
            try { this._window.delete(global.get_current_time()); } catch (e) { /* destroyed */ }
        });
        this.menu.addMenuItem(itemQuit);
    }
});

function _navigateBrowserUrl(win, dispatcher, url, openNewTab = true) {
    if (!win || !url) return;

    try {
        if (typeof win.activate === 'function') {
            const time = (typeof global !== 'undefined' && global.get_current_time)
                ? global.get_current_time()
                : 0;
            win.activate(time);
        }
    } catch (e) {}

    if (!dispatcher || typeof dispatcher.dispatchAccelerator !== 'function') {
        const tracker = Shell ? Shell.WindowTracker.get_default() : null;
        const app = tracker ? tracker.get_window_app(win) : null;
        const appInfo = app ? app.get_app_info() : null;
        if (appInfo && typeof appInfo.launch_uris === 'function') {
            try {
                appInfo.launch_uris([url], null);
                return;
            } catch (e) {}
        }
        return;
    }

    try {
        const clipboard = St.Clipboard.get_default();
        clipboard.get_text(St.ClipboardType.CLIPBOARD, (_clip, originalText) => {
            clipboard.set_text(St.ClipboardType.CLIPBOARD, url);

            const timeoutIds = [];
            let unmanagedId = 0;
            let focusId = 0;
            let clipboardRestored = false;

            const cleanup = () => {
                for (const id of timeoutIds) {
                    GLib.source_remove(id);
                }
                timeoutIds.length = 0;

                if (unmanagedId !== 0 && win) {
                    try { win.disconnect(unmanagedId); } catch (e) {}
                    unmanagedId = 0;
                }
                if (focusId !== 0 && typeof global !== 'undefined' && global.display) {
                    try { global.display.disconnect(focusId); } catch (e) {}
                    focusId = 0;
                }
                if (!clipboardRestored && originalText !== null && originalText !== undefined) {
                    clipboardRestored = true;
                    try { clipboard.set_text(St.ClipboardType.CLIPBOARD, originalText); } catch (e) {}
                }
            };

            if (win && typeof win.connect === 'function') {
                unmanagedId = win.connect('unmanaged', () => cleanup());
            }
            let winHadFocus = false;
            try {
                const initialFocus = typeof global?.display?.get_focus_window === 'function'
                    ? global.display.get_focus_window()
                    : global?.display?.focus_window;
                if (initialFocus === win) winHadFocus = true;
            } catch (e) {}

            if (typeof global !== 'undefined' && global.display) {
                focusId = global.display.connect('notify::focus-window', () => {
                    const currentFocus = typeof global.display.get_focus_window === 'function'
                        ? global.display.get_focus_window()
                        : global.display.focus_window;
                    if (currentFocus === win) {
                        winHadFocus = true;
                    } else if (winHadFocus) {
                        cleanup();
                    }
                });
            }

            const scheduleStep = (delay, callback) => {
                const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                    const idx = timeoutIds.indexOf(id);
                    if (idx !== -1) timeoutIds.splice(idx, 1);
                    callback();
                    return GLib.SOURCE_REMOVE;
                });
                timeoutIds.push(id);
                return id;
            };

            // 1. Open new tab (Ctrl+T) or focus URL bar (Ctrl+L) after menu drops grab
            scheduleStep(80, () => {
                const navKey = openNewTab ? 'Ctrl+T' : 'Ctrl+L';
                dispatcher.dispatchAccelerator(win, navKey, 0);

                // 2. Paste the URL into the focused address bar
                scheduleStep(120, () => {
                    dispatcher.dispatchAccelerator(win, 'Ctrl+V', 0);

                    // 3. Press Return to navigate
                    scheduleStep(80, () => {
                        dispatcher.dispatchAccelerator(win, 'Return', 0);

                        // 4. Restore original clipboard content
                        scheduleStep(300, () => {
                            if (!clipboardRestored && originalText !== null && originalText !== undefined) {
                                clipboardRestored = true;
                                try { clipboard.set_text(St.ClipboardType.CLIPBOARD, originalText); } catch (e) {}
                            }
                            cleanup();
                        });
                    });
                });
            });
        });
    } catch (e) {
        console.warn(`FUHGlobe: Failed to navigate browser URL via clipboard: ${e}`);
    }
}

function _fallbackAboutAction(win, dispatcher, appLabel) {
    if (!win) return;

    const wmClass = (win.get_wm_class ? win.get_wm_class() : '') || '';
    const wmInstance = (win.get_wm_class_instance ? win.get_wm_class_instance() : '') || '';
    const wmClassLower = wmClass.toLowerCase();
    const wmInstanceLower = wmInstance.toLowerCase();

    const tracker = Shell.WindowTracker.get_default();
    const app = tracker ? tracker.get_window_app(win) : null;
    const appInfo = app ? app.get_app_info() : null;
    const appIdLower = (_getWindowGtkAppId(win) || (app && typeof app.get_id === 'function' ? app.get_id() : '') || '').toLowerCase();

    // 1. Brave Browser: open brave://settings/help in active window without new window
    if (wmClassLower.includes('brave') || wmInstanceLower.includes('brave') || appIdLower.includes('brave')) {
        if (dispatcher) {
            _navigateBrowserUrl(win, dispatcher, 'brave://settings/help', true);
            return;
        }
        if (appInfo && typeof appInfo.launch_uris === 'function') {
            try {
                appInfo.launch_uris(['brave://settings/help'], null);
                return;
            } catch (e) {}
        }
        for (const cmd of ['brave-browser', 'brave-browser-stable', 'brave']) {
            try {
                Gio.Subprocess.new([cmd, 'brave://settings/help'], Gio.SubprocessFlags.NONE);
                return;
            } catch (e) {}
        }
    }

    // 2. Google Chrome / Chromium: open chrome://settings/help in active window
    if (wmClassLower.includes('chrome') || wmInstanceLower.includes('chrome') || appIdLower.includes('chrome') ||
        wmClassLower.includes('chromium') || wmInstanceLower.includes('chromium') || appIdLower.includes('chromium')) {
        if (dispatcher) {
            _navigateBrowserUrl(win, dispatcher, 'chrome://settings/help', true);
            return;
        }
        if (appInfo && typeof appInfo.launch_uris === 'function') {
            try {
                appInfo.launch_uris(['chrome://settings/help'], null);
                return;
            } catch (e) {}
        }
        for (const cmd of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
            try {
                Gio.Subprocess.new([cmd, 'chrome://settings/help'], Gio.SubprocessFlags.NONE);
                return;
            } catch (e) {}
        }
    }

    // 3. Other apps: show native About dialog with app metadata
    let cleanLabel = (appLabel || '').replace(/^about\s+/i, '').replace(/…|\.\.\.$/, '').trim();
    if (!cleanLabel && appInfo && typeof appInfo.get_name === 'function') {
        cleanLabel = appInfo.get_name();
    }
    if (!cleanLabel && wmClass) {
        cleanLabel = wmClass;
    }
    const infoTitle = cleanLabel ? _('About %s').replace('%s', cleanLabel) : _('About Application');
    let infoText = '';
    let desktopInfo = null;

    if (appInfo) {
        const name = appInfo.get_name() || cleanLabel || 'Application';
        const desc = appInfo.get_description() || appInfo.get_display_name() || '';
        const exec = appInfo.get_executable() || '';
        infoText = desc ? `${name}\n${desc}` : (exec ? `${name} (${exec})` : name);
    } else {
        const appId = (win.get_gtk_application_id ? win.get_gtk_application_id() : win.gtk_application_id) || '';
        if (appId) {
            try {
                desktopInfo = GioUnix.DesktopAppInfo.new(appId.endsWith('.desktop') ? appId : `${appId}.desktop`);
            } catch (e) {}
        }
        if (desktopInfo) {
            const name = desktopInfo.get_name() || cleanLabel || 'Application';
            const desc = desktopInfo.get_description() || '';
            infoText = desc ? `${name}\n${desc}` : name;
        } else {
            infoText = cleanLabel || wmClass || 'Application';
        }
    }

    try {
        const dialog = new ModalDialog.ModalDialog();
        const content = dialog.contentLayout;
        content.style_class = 'about-dialog-content';
        content.set_style('padding: 24px; spacing: 14px; min-width: 300px;');

        let iconActor = null;
        if (app && typeof app.create_icon_texture === 'function') {
            try {
                iconActor = app.create_icon_texture(64);
            } catch (e) {}
        }
        if (!iconActor) {
            const infoObj = appInfo || desktopInfo;
            const gicon = infoObj && typeof infoObj.get_icon === 'function' ? infoObj.get_icon() : null;
            if (gicon) {
                iconActor = new St.Icon({ gicon, icon_size: 64 });
            }
        }
        if (iconActor) {
            iconActor.x_align = Clutter.ActorAlign.CENTER;
            iconActor.y_align = Clutter.ActorAlign.CENTER;
            content.add_child(iconActor);
        }

        const titleLabel = new St.Label({
            text: cleanLabel || (appInfo ? appInfo.get_name() : null) || wmClass || _('Application'),
            style: 'font-weight: bold; font-size: 14pt;',
            x_align: Clutter.ActorAlign.CENTER,
        });
        content.add_child(titleLabel);

        const descText = (appInfo && (appInfo.get_description() || appInfo.get_display_name())) ||
                         (desktopInfo && desktopInfo.get_description()) ||
                         '';
        if (descText && descText !== titleLabel.text) {
            const descLabel = new St.Label({
                text: descText,
                style: 'font-size: 10pt; color: #888; text-align: center;',
                x_align: Clutter.ActorAlign.CENTER,
            });
            content.add_child(descLabel);
        }

        dialog.addButton({
            label: _('OK'),
            action: () => dialog.close(),
            key: Clutter.KEY_Escape,
            isDefault: true,
        });
        dialog.open();
        return;
    } catch (e) {
        console.warn(`FUHGlobe: Could not show modal About dialog: ${e}`);
        if (typeof Main.notifyError === 'function') {
            Main.notifyError(infoTitle, infoText);
        } else {
            console.log(`FUHGlobe: ${infoTitle}: ${infoText}`);
        }
    }
}

function _getWindowGtkUniqueBusName(win) {
    if (!win) return '';
    return (typeof win.get_gtk_unique_bus_name === 'function' ? win.get_gtk_unique_bus_name() : win.gtk_unique_bus_name) || '';
}

function _getWindowGtkAppId(win) {
    if (!win) return '';
    const raw = (typeof win.get_gtk_application_id === 'function' ? win.get_gtk_application_id() : win.gtk_application_id)
        || (typeof win.get_app_id === 'function' ? win.get_app_id() : win.app_id)
        || (typeof win.get_sandboxed_app_id === 'function' ? win.get_sandboxed_app_id() : win.sandboxed_app_id)
        || '';
    return raw;
}

function _getWindowGtkAppObjectPath(win) {
    if (!win) return '';
    return (typeof win.get_gtk_application_object_path === 'function' ? win.get_gtk_application_object_path() : win.gtk_application_object_path) || '';
}

function _getWindowGtkWindowObjectPath(win) {
    if (!win) return '';
    return (typeof win.get_gtk_window_object_path === 'function' ? win.get_gtk_window_object_path() : win.gtk_window_object_path) || '';
}

function _getWindowGtkMenubarPath(win) {
    if (!win) return '';
    return (typeof win.get_gtk_menubar_object_path === 'function' ? win.get_gtk_menubar_object_path() : win.gtk_menubar_object_path) || '';
}

function _getWindowGtkAppMenuPath(win) {
    if (!win) return '';
    return (typeof win.get_gtk_app_menu_object_path === 'function' ? win.get_gtk_app_menu_object_path() : win.gtk_app_menu_object_path) || '';
}

function _triggerSettingsAction(win, dispatcher, appLabel) {
    if (!win) return;

    const wmClass = (win.get_wm_class ? win.get_wm_class() : '') || '';
    const wmInstance = (win.get_wm_class_instance ? win.get_wm_class_instance() : '') || '';
    const wmClassLower = wmClass.toLowerCase();
    const wmInstanceLower = wmInstance.toLowerCase();

    const tracker = Shell.WindowTracker.get_default();
    const app = tracker ? tracker.get_window_app(win) : null;
    const appInfo = app ? app.get_app_info() : null;
    const appIdLower = (_getWindowGtkAppId(win) || (app && typeof app.get_id === 'function' ? app.get_id() : '') || '').toLowerCase();

    // 1. Brave Browser: open brave://settings/ in active window without new window
    if (wmClassLower.includes('brave') || wmInstanceLower.includes('brave') || appIdLower.includes('brave')) {
        if (dispatcher) {
            _navigateBrowserUrl(win, dispatcher, 'brave://settings/', true);
            return;
        }
        if (appInfo && typeof appInfo.launch_uris === 'function') {
            try {
                appInfo.launch_uris(['brave://settings/'], null);
                return;
            } catch (e) {}
        }
        for (const cmd of ['brave-browser', 'brave-browser-stable', 'brave']) {
            try {
                Gio.Subprocess.new([cmd, 'brave://settings/'], Gio.SubprocessFlags.NONE);
                return;
            } catch (e) {}
        }
    }

    // 2. Google Chrome / Chromium: open chrome://settings/ in active window
    if (wmClassLower.includes('chrome') || wmInstanceLower.includes('chrome') || appIdLower.includes('chrome') ||
        wmClassLower.includes('chromium') || wmInstanceLower.includes('chromium') || appIdLower.includes('chromium')) {
        if (dispatcher) {
            _navigateBrowserUrl(win, dispatcher, 'chrome://settings/', true);
            return;
        }
        if (appInfo && typeof appInfo.launch_uris === 'function') {
            try {
                appInfo.launch_uris(['chrome://settings/'], null);
                return;
            } catch (e) {}
        }
        for (const cmd of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
            try {
                Gio.Subprocess.new([cmd, 'chrome://settings/'], Gio.SubprocessFlags.NONE);
                return;
            } catch (e) {}
        }
    }

    // 3. Firefox: open about:preferences
    if (wmClassLower.includes('firefox') || wmInstanceLower.includes('firefox') || appIdLower.includes('firefox')) {
        if (appInfo && typeof appInfo.launch_uris === 'function') {
            try {
                appInfo.launch_uris(['about:preferences'], null);
                return;
            } catch (e) {}
        }
        for (const cmd of ['firefox', 'firefox-esr']) {
            try {
                Gio.Subprocess.new([cmd, 'about:preferences'], Gio.SubprocessFlags.NONE);
                return;
            } catch (e) {}
        }
    }

    // 4. GTK / Libadwaita preferences actions
    try {
        const busName = _getWindowGtkUniqueBusName(win);
        const appId = _getWindowGtkAppId(win);
        const cleanAppId = appId.replace(/\.desktop$/, '');
        const winPath = _getWindowGtkWindowObjectPath(win);
        const appObjPath = _getWindowGtkAppObjectPath(win) || (cleanAppId ? '/' + cleanAppId.replace(/\./g, '/') : '');
        if (busName) {
            const tryPaths = [appObjPath, winPath].filter(p => p);
            for (const objPath of tryPaths) {
                for (const actionName of ['preferences', 'settings']) {
                    Gio.DBus.session.call(
                        busName,
                        objPath,
                        'org.gtk.Actions',
                        'Activate',
                        GLib.Variant.new('(sava{sv})', [actionName, [], {}]),
                        null,
                        Gio.DBusCallFlags.NONE,
                        -1,
                        null,
                        null
                    );
                }
            }
            return;
        }
    } catch (e) {}

    // 5. Fallback shortcut if available
    if (dispatcher && typeof dispatcher.dispatchAccelerator === 'function') {
        dispatcher.dispatchAccelerator(win, 'Ctrl+,');
    }
}

function _triggerAboutAction(win, dispatcher, appLabel) {
    if (!win) return;

    try {
        const busName = _getWindowGtkUniqueBusName(win);
        const appId = _getWindowGtkAppId(win);
        const cleanAppId = appId.replace(/\.desktop$/, '');
        const winPath = _getWindowGtkWindowObjectPath(win);
        const appObjPath = _getWindowGtkAppObjectPath(win) || (cleanAppId ? '/' + cleanAppId.replace(/\./g, '/') : '');

        if (busName) {
            const tryPaths = [appObjPath, winPath].filter(p => p);
            let tried = 0;

            const tryNext = () => {
                if (tried >= tryPaths.length) {
                    _fallbackAboutAction(win, dispatcher, appLabel);
                    return;
                }
                const objPath = tryPaths[tried++];
                Gio.DBus.session.call(
                    busName,
                    objPath,
                    'org.gtk.Actions',
                    'Activate',
                    GLib.Variant.new('(sava{sv})', ['about', [], {}]),
                    null,
                    Gio.DBusCallFlags.NONE,
                    1000,
                    null,
                    (_conn, res) => {
                        try {
                            Gio.DBus.session.call_finish(res);
                        } catch (e) {
                            tryNext();
                        }
                    }
                );
            };

            tryNext();
            return;
        }
        _fallbackAboutAction(win, dispatcher, appLabel);
    } catch (e) {
        console.error(`FUHGlobe: Failed to show about dialog: ${e}`);
        _fallbackAboutAction(win, dispatcher, appLabel);
    }
}

function _resolveDeclarativeSubItems(profile, menuLabel, item, subItems, isDynamic) {
    let actualSubItems = subItems;
    if (isDynamic && typeof expandDynamicProfileItems === 'function' && profile) {
        try {
            const expanded = expandDynamicProfileItems({
                id: profile.id,
                menus: [{ label: menuLabel, items: [item] }],
            });
            if (expanded && Array.isArray(expanded.menus) && Array.isArray(expanded.menus[0]?.items?.[0]?.items)) {
                actualSubItems = expanded.menus[0].items[0].items;
            }
        } catch (e) {
            console.warn(`FUHGlobe: Error expanding dynamic items: ${e}`);
        }
    }
    return actualSubItems;
}

function _wireDeclarativeMenuItem(menuItem, menuToClose, win, dispatcher, item, actionLabel = '') {
    const resolved = resolveDeclarativeMenuAction(item);
    if (!resolved.sensitive || resolved.type === 'disabled') {
        menuItem.setSensitive(false);
        return resolved;
    }

    const effectiveLabel = actionLabel || item.label || 'Application';
    const closeMenu = () => {
        if (menuToClose && typeof menuToClose.close === 'function') {
            menuToClose.close(BoxPointer.PopupAnimation.NONE);
        }
    };

    if (resolved.type === 'hide') {
        menuItem.connect('activate', () => {
            closeMenu();
            try {
                if (win && typeof win.minimize === 'function') {
                    win.minimize();
                }
            } catch (e) {
                console.warn(`FUHGlobe: Failed to minimize window: ${e}`);
            }
        });
    } else if (resolved.type === 'about') {
        menuItem.connect('activate', () => {
            closeMenu();
            _triggerAboutAction(win, dispatcher, effectiveLabel);
        });
    } else if (resolved.type === 'settings') {
        menuItem.connect('activate', () => {
            closeMenu();
            _triggerSettingsAction(win, dispatcher, effectiveLabel);
        });
    } else if (resolved.type === 'url') {
        menuItem.connect('activate', () => {
            closeMenu();
            _navigateBrowserUrl(win, dispatcher, resolved.url, true);
        });
    } else if (resolved.type === 'shortcut') {
        menuItem.connect('activate', () => {
            closeMenu();
            if (dispatcher && win) {
                dispatcher.dispatchAccelerator(win, resolved.shortcut);
            }
        });
    }

    return resolved;
}

// ── DBusMenu Button (com.canonical.dbusmenu menus) ──────────────────────────

const DBusMenuButton = GObject.registerClass(
class DBusMenuButton extends PanelMenu.Button {
    _init(label, children, proxy, useHoverSubmenus = true) {
        super._init(0.0, `FUHGlobeDBusMenu-${label}`);
        this.add_style_class_name('fuhgawz-panel-button');
        this.accessible_name = label;
        this._useHoverSubmenus = useHoverSubmenus;

        const labelWidget = new St.Label({
            text: _cleanLabel(label),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(labelWidget);

        this._buildSubmenu(this.menu, children, proxy);
    }

    _buildSubmenu(popupMenu, items, proxy) {
        for (const item of items) {
            const props = item.properties || {};
            const label = _cleanLabel(props.label || '');

            if (props.type === 'separator') {
                popupMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            } else if (item.children && item.children.length > 0) {
                if (this._useHoverSubmenus) {
                    const subItem = new HoverSubMenuMenuItem(label, popupMenu);
                    subItem.setLazyPopulate(childMenu => {
                        this._buildSubmenu(childMenu, item.children, proxy);
                    });
                    popupMenu.addMenuItem(subItem);
                } else {
                    const subItem = new PopupMenu.PopupSubMenuMenuItem(label);
                    let subBuilt = false;
                    subItem.menu.isEmpty = () => false;
                    const origSubOpen = subItem.menu.open.bind(subItem.menu);
                    subItem.menu.open = (animate) => {
                        if (!subBuilt) {
                            subBuilt = true;
                            this._buildSubmenu(subItem.menu, item.children, proxy);
                        }
                        return origSubOpen(animate);
                    };
                    subItem.menu.connect('open-state-changed', (_menu, isOpen) => {
                        if (isOpen && !subBuilt) {
                            subBuilt = true;
                            this._buildSubmenu(subItem.menu, item.children, proxy);
                        }
                    });
                    popupMenu.addMenuItem(subItem);
                }
            } else {
                const menuItem = new PopupMenu.PopupMenuItem(label);

                if (props.enabled === false) {
                    menuItem.setSensitive(false);
                }

                if (props['toggle-type'] === 'checkmark' || props['toggle-type'] === 'radio') {
                    if (props['toggle-state'] === 1) {
                        menuItem.label.text = `✓ ${label}`;
                    }
                }

                const itemId = item.id;
                menuItem.connect('activate', () => {
                    try {
                        const time = global.display.get_current_time_roundtrip();
                        proxy.EventRemote(
                            itemId,
                            'clicked',
                            GLib.Variant.new_string(''),
                            time,
                            (_res, err) => {
                                if (err) {
                                    console.error(`FUHGlobe: DBusMenu Event error for id=${itemId}: ${err}`);
                                }
                            }
                        );
                    } catch (e) {
                        console.error(`FUHGlobe: Failed to send DBusMenu Event: ${e}`);
                    }
                });
                popupMenu.addMenuItem(menuItem);
            }
        }
    }
});

// ── Actions Menu Button (org.gtk.Actions-backed) ────────────────────────────
//
// For apps that export actions but no menubar (most libadwaita apps).
// Calls DescribeAll, groups actions into File/Edit/View/Go/Help, and
// dispatches via org.gtk.Actions.Activate.

const ActionsMenuButton = GObject.registerClass(
class ActionsMenuButton extends PanelMenu.Button {
    _init(groupLabel, actionItems, busName, appObjectPath, winObjectPath, metaWindow = null, dispatcher = null) {
        super._init(0.0, `FUHGlobeActionsMenu-${groupLabel}`);
        this.add_style_class_name('fuhgawz-panel-button');
        this.accessible_name = groupLabel;

        const labelWidget = new St.Label({
            text: groupLabel,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(labelWidget);

        this._busName = busName;
        this._appObjectPath = appObjectPath;
        this._winObjectPath = winObjectPath;
        this._metaWindow = metaWindow;
        this._dispatcher = dispatcher;
        this._actionItems = actionItems;
        this._itemsBuilt = false;

        // Override isEmpty so GNOME Shell PanelMenu.Button does not abort menu.toggle()
        if (this.menu) {
            this.menu.isEmpty = () => false;

            const origOpen = this.menu.open.bind(this.menu);
            this.menu.open = (animate) => {
                this._ensureItemsBuilt();
                return origOpen(animate);
            };

            this.menu.connect('open-state-changed', (_menu, isOpen) => {
                if (isOpen) {
                    this._ensureItemsBuilt();
                }
            });
        }
    }

    _ensureItemsBuilt() {
        if (!this._itemsBuilt) {
            this._itemsBuilt = true;
            this._buildItems(this._actionItems);
        }
    }

    vfunc_event(event) {
        const eventType = event ? (typeof event.type === 'function' ? event.type() : event.type) : null;
        if (eventType === Clutter.EventType.BUTTON_PRESS || eventType === Clutter.EventType.TOUCH_BEGIN) {
            this._ensureItemsBuilt();
        }
        return super.vfunc_event(event);
    }

    _buildItems(actionItems) {
        const standardShortcuts = {
            'save': 'Ctrl+S',
            'save-as': 'Ctrl+Shift+S',
            'new': 'Ctrl+N',
            'open': 'Ctrl+O',
            'open-file': 'Ctrl+O',
            'undo': 'Ctrl+Z',
            'redo': 'Ctrl+Shift+Z',
            'cut': 'Ctrl+X',
            'copy': 'Ctrl+C',
            'paste': 'Ctrl+V',
            'select-all': 'Ctrl+A',
            'find': 'Ctrl+F',
            'zoom-in': 'Ctrl++',
            'zoom-out': 'Ctrl+-',
            'zoom-default': 'Ctrl+0',
            'zoom-normal': 'Ctrl+0',
            'fullscreen': 'F11',
        };

        for (const item of actionItems) {
            const menuItem = new PopupMenu.PopupMenuItem(item.label);

            if (!item.enabled) {
                menuItem.setSensitive(false);
            }

            // Show toggle state if applicable
            if (item.state !== null && item.state !== undefined) {
                if (typeof item.state === 'boolean') {
                    menuItem.label.text = (item.state ? '✓ ' : '   ') + item.label;
                }
            }

            menuItem.connect('activate', () => {
                this.menu.close(BoxPointer.PopupAnimation.NONE);
                const fallbackShortcut = standardShortcuts[item.actionName];

                try {
                    // Determine which D-Bus path to call Activate on
                    const objPath = item.isWinAction
                        ? this._winObjectPath
                        : this._appObjectPath;
                    if (!objPath) {
                        if (fallbackShortcut && this._dispatcher && this._metaWindow) {
                            console.log(`FUHGlobe: No object path for action ${item.actionName}, falling back to virtual shortcut ${fallbackShortcut}`);
                            this._dispatcher.dispatchAccelerator(this._metaWindow, fallbackShortcut);
                            return;
                        }
                        console.log(`FUHGlobe: No object path for action ${item.actionName}`);
                        return;
                    }
                    console.log(`FUHGlobe: Activating action "${item.actionName}" on ${this._busName} ${objPath}`);

                    Gio.DBus.session.call(
                        this._busName,
                        objPath,
                        'org.gtk.Actions',
                        'Activate',
                        GLib.Variant.new('(sava{sv})', [
                            item.actionName,
                            [],
                            {},
                        ]),
                        null,
                        Gio.DBusCallFlags.NONE,
                        1000,
                        null,
                        (_conn, res) => {
                            try {
                                Gio.DBus.session.call_finish(res);
                            } catch (e) {
                                console.error(`FUHGlobe: Activate error for ${item.actionName}: ${e}`);
                                if (fallbackShortcut && this._dispatcher && this._metaWindow) {
                                    console.log(`FUHGlobe: D-Bus action activation failed, using virtual shortcut ${fallbackShortcut}`);
                                    this._dispatcher.dispatchAccelerator(this._metaWindow, fallbackShortcut);
                                }
                            }
                        }
                    );
                } catch (e) {
                    console.error(`FUHGlobe: Failed to activate action ${item.actionName}: ${e}`);
                    if (fallbackShortcut && this._dispatcher && this._metaWindow) {
                        this._dispatcher.dispatchAccelerator(this._metaWindow, fallbackShortcut);
                    }
                }
            });
            this.menu.addMenuItem(menuItem);
        }
    }
});

// ── Declarative Menu Button (JSON Profile backed) ───────────────────────────

const DeclarativeMenuButton = GObject.registerClass(
class DeclarativeMenuButton extends PanelMenu.Button {
    _init(groupLabel, items, metaWindow, dispatcher, useHoverSubmenus = true, profile = null) {
        super._init(0.0, `FUHGlobeDeclarativeMenu-${groupLabel}`);
        this.add_style_class_name('fuhgawz-panel-button');
        this.accessible_name = groupLabel;
        this._useHoverSubmenus = useHoverSubmenus;

        const labelWidget = new St.Label({
            text: groupLabel,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(labelWidget);

        this._metaWindow = metaWindow;
        this._dispatcher = dispatcher;
        this._profile = profile;
        this._rawItems = items;
        this._itemsBuilt = false;
        this._lastMtime = 0;

        // Override isEmpty so GNOME Shell PanelMenu.Button does not abort menu.toggle()
        if (this.menu) {
            this.menu.isEmpty = () => false;

            const origOpen = this.menu.open.bind(this.menu);
            this.menu.open = (animate) => {
                if (!this._itemsBuilt) {
                    this._itemsBuilt = true;
                    this._buildCurrentItems();
                }
                return origOpen(animate);
            };
        }

        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (!isOpen) return;

            if (!this._itemsBuilt) {
                this._itemsBuilt = true;
                this._buildCurrentItems();
            } else {
                const isDynamic = this._profile && (
                    this.accessible_name === 'Bookmarks' ||
                    this._rawItems.some(i => i.dynamic || (Array.isArray(i.items) && i.items.some(si => si.dynamic)))
                );

                if (isDynamic) {
                    const currentMtime = typeof getBookmarksCacheMtime === 'function'
                        ? getBookmarksCacheMtime(this._profile.id)
                        : 0;
                    if (currentMtime && currentMtime !== this._lastMtime) {
                        this._lastMtime = currentMtime;
                        this._buildCurrentItems();
                    }
                }
            }
        });
    }

    vfunc_event(event) {
        const eventType = event ? (typeof event.type === 'function' ? event.type() : event.type) : null;
        if (eventType === Clutter.EventType.BUTTON_PRESS || eventType === Clutter.EventType.TOUCH_BEGIN) {
            if (!this._itemsBuilt) {
                this._itemsBuilt = true;
                this._buildCurrentItems();
            }
        }
        return super.vfunc_event(event);
    }

    _buildCurrentItems() {
        if (typeof this.menu.removeAll === 'function') {
            this.menu.removeAll();
        }
        if (typeof getBookmarksCacheMtime === 'function' && this._profile) {
            this._lastMtime = getBookmarksCacheMtime(this._profile.id);
        }
        this._buildItems(this._rawItems);
    }

    _buildItems(items, targetMenu = this.menu) {
        if (!Array.isArray(items)) return;

        for (const item of items) {
            if (item.type === 'separator') {
                targetMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                continue;
            }

            const subItems = item.items || item.submenu || item.children;
            const isDynamic = !!(item.dynamic || (this._profile && (item.label === 'Bookmarks Bar' || item.dynamic === 'bookmarks-bar')));
            if (isDynamic || (Array.isArray(subItems) && subItems.length > 0)) {
                const loadSubItems = () => _resolveDeclarativeSubItems(
                    this._profile,
                    this.accessible_name,
                    item,
                    subItems,
                    isDynamic
                );
                if (this._useHoverSubmenus) {
                    const subMenu = new HoverSubMenuMenuItem(item.label || '', targetMenu);
                    subMenu.setLazyPopulate(childMenu => {
                        this._buildItems(loadSubItems(), childMenu);
                    });
                    targetMenu.addMenuItem(subMenu);
                } else {
                    const subMenu = new PopupMenu.PopupSubMenuMenuItem(item.label || '');
                    let subBuilt = false;
                    subMenu.menu.isEmpty = () => false;
                    const ensureSubBuilt = () => {
                        if (subBuilt) return;
                        subBuilt = true;
                        this._buildItems(loadSubItems(), subMenu.menu);
                    };
                    const origSubOpen = subMenu.menu.open.bind(subMenu.menu);
                    subMenu.menu.open = (animate) => {
                        ensureSubBuilt();
                        return origSubOpen(animate);
                    };
                    subMenu.menu.connect('open-state-changed', (_menu, isOpen) => {
                        if (isOpen) ensureSubBuilt();
                    });
                    targetMenu.addMenuItem(subMenu);
                }
                continue;
            }

            const menuItem = new PopupMenu.PopupMenuItem(item.label || '');

            if (item.shortcut && item.shortcut.trim()) {
                const shortcutLabel = new St.Label({
                    text: item.shortcut,
                    style_class: 'popup-inactive-menu-item',
                    x_align: Clutter.ActorAlign.END,
                    x_expand: true,
                });
                menuItem.add_child(shortcutLabel);
            }

            _wireDeclarativeMenuItem(
                menuItem,
                this.menu,
                this._metaWindow,
                this._dispatcher,
                item,
                item.label || 'Application'
            );

            targetMenu.addMenuItem(menuItem);
        }
    }
});

// ── GTK Menu Model Button (GMenuModel-backed) ───────────────────────────────

const GtkMenuButton = GObject.registerClass(
class GtkMenuButton extends PanelMenu.Button {
    _init(label, menuModel, actionDispatcher, useHoverSubmenus = true) {
        super._init(0.0, `FUHGlobeGtkMenu-${label}`);
        this.add_style_class_name('fuhgawz-panel-button');
        this.accessible_name = label;
        this._useHoverSubmenus = useHoverSubmenus;
        this._menuModel = menuModel;
        this._actionDispatcher = actionDispatcher;
        this._itemsBuilt = false;

        const labelWidget = new St.Label({
            text: _cleanLabel(label),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(labelWidget);

        // Override isEmpty so GNOME Shell PanelMenu.Button does not abort menu.toggle()
        if (this.menu) {
            this.menu.isEmpty = () => false;

            const origOpen = this.menu.open.bind(this.menu);
            this.menu.open = (animate) => {
                this._ensureItemsBuilt();
                return origOpen(animate);
            };

            this.menu.connect('open-state-changed', (_menu, isOpen) => {
                if (isOpen) {
                    this._ensureItemsBuilt();
                }
            });
        }
    }

    _ensureItemsBuilt() {
        if (!this._itemsBuilt) {
            this._itemsBuilt = true;
            this._buildSubmenu(this.menu, this._menuModel, this._actionDispatcher);
        }
    }

    vfunc_event(event) {
        const eventType = event ? (typeof event.type === 'function' ? event.type() : event.type) : null;
        if (eventType === Clutter.EventType.BUTTON_PRESS || eventType === Clutter.EventType.TOUCH_BEGIN) {
            this._ensureItemsBuilt();
        }
        return super.vfunc_event(event);
    }

    _buildSubmenu(popupMenu, model, actionDispatcher) {
        let nItems;
        try {
            nItems = model.get_n_items();
        } catch (e) {
            console.log(`FUHGlobe: GtkMenuButton could not get_n_items: ${e}`);
            return;
        }

        for (let i = 0; i < nItems; i++) {
            const section = model.get_item_link(i, Gio.MENU_LINK_SECTION);
            const submenu = model.get_item_link(i, Gio.MENU_LINK_SUBMENU);

            const labelVal = model.get_item_attribute_value(i, Gio.MENU_ATTRIBUTE_LABEL, null);
            const label = _cleanLabel(labelVal ? labelVal.unpack() : '');

            if (section) {
                this._buildSubmenu(popupMenu, section, actionDispatcher);
                if (i < nItems - 1) {
                    popupMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                }
            } else if (submenu) {
                if (this._useHoverSubmenus) {
                    const subItem = new HoverSubMenuMenuItem(label, popupMenu);
                    subItem.setLazyPopulate(childMenu => {
                        this._buildSubmenu(childMenu, submenu, actionDispatcher);
                    });
                    popupMenu.addMenuItem(subItem);
                } else {
                    const subItem = new PopupMenu.PopupSubMenuMenuItem(label);
                    let subBuilt = false;
                    subItem.menu.isEmpty = () => false;
                    const origSubOpen = subItem.menu.open.bind(subItem.menu);
                    subItem.menu.open = (animate) => {
                        if (!subBuilt) {
                            subBuilt = true;
                            this._buildSubmenu(subItem.menu, submenu, actionDispatcher);
                        }
                        return origSubOpen(animate);
                    };
                    subItem.menu.connect('open-state-changed', (_menu, isOpen) => {
                        if (isOpen && !subBuilt) {
                            subBuilt = true;
                            this._buildSubmenu(subItem.menu, submenu, actionDispatcher);
                        }
                    });
                    popupMenu.addMenuItem(subItem);
                }
            } else {
                const menuItem = new PopupMenu.PopupMenuItem(label);

                const actionVal = model.get_item_attribute_value(i, Gio.MENU_ATTRIBUTE_ACTION, null);
                const actionName = actionVal ? actionVal.unpack() : null;

                const targetVal = model.get_item_attribute_value(i, Gio.MENU_ATTRIBUTE_TARGET, null);

                if (actionName && actionDispatcher) {
                    try {
                        const enabled = actionDispatcher.getActionEnabled(actionName);
                        if (!enabled) {
                            menuItem.setSensitive(false);
                        }
                    } catch (e) {
                        // Action might not exist yet
                    }

                    menuItem.connect('activate', () => {
                        try {
                            actionDispatcher.activateAction(actionName, targetVal || null);
                        } catch (e) {
                            console.error(`FUHGlobe: Failed to activate action ${actionName}: ${e}`);
                        }
                    });
                }
                popupMenu.addMenuItem(menuItem);
            }
        }
    }
});

// ── Persistent Pooled Menu Button ───────────────────────────────────────────
//
// Reusable top panel menu button slot. Kept permanently allocated in Main.panel._leftBox
// to eliminate actor churn, restyling, and relayout jitter during window switches and
// minimize/unmap animations.

const PooledMenuButton = GObject.registerClass(
class PooledMenuButton extends PanelMenu.Button {
    _init(slotIndex) {
        super._init(0.0, `FUHGlobeMenuSlot-${slotIndex}`);
        this.add_style_class_name('fuhgawz-panel-button');
        this.accessible_name = '';

        this._labelWidget = new St.Label({
            text: '',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._labelWidget);

        this._destroyed = false;
        this._mode = null;
        this._itemsBuilt = false;
        this._lastMtime = 0;
        this._metaWindow = null;
        this._dispatcher = null;
        this._profile = null;
        this._rawItems = null;
        this._menuModel = null;
        this._actionDispatcher = null;
        this._children = null;
        this._proxy = null;
        this._actionItems = null;
        this._busName = '';
        this._appObjectPath = '';
        this._winObjectPath = '';
        this._useHoverSubmenus = true;

        if (this.menu) {
            this.menu.isEmpty = () => false;

            const origOpen = this.menu.open.bind(this.menu);
            this.menu.open = (animate) => {
                this._ensureItemsBuilt();
                return origOpen(animate);
            };

            this.menu.connect('open-state-changed', (_menu, isOpen) => {
                if (!isOpen) return;
                if (!this._itemsBuilt) {
                    this._ensureItemsBuilt();
                } else if (this._mode === 'declarative' && this._profile) {
                    const isDynamic = (
                        this.accessible_name === 'Bookmarks' ||
                        (Array.isArray(this._rawItems) && this._rawItems.some(i => i.dynamic || (Array.isArray(i.items) && i.items.some(si => si.dynamic))))
                    );
                    if (isDynamic) {
                        const currentMtime = typeof getBookmarksCacheMtime === 'function'
                            ? getBookmarksCacheMtime(this._profile.id)
                            : 0;
                        if (currentMtime && currentMtime !== this._lastMtime) {
                            this._lastMtime = currentMtime;
                            this._buildCurrentItems();
                        }
                    }
                }
            });
        }

        this.connect('enter-event', () => {
            this._globalMenu?._taskIndicator?.onMenuZoneEnter?.();
        });
        this.connect('leave-event', () => {
            this._globalMenu?._taskIndicator?.onMenuZoneLeave?.();
        });

        this.connect('scroll-event', (_actor, event) => {
            return this._globalMenu?.handlePanelScroll?.(event) ?? Clutter.EVENT_PROPAGATE;
        });
        this.menu?.actor?.connect('scroll-event', (_actor, event) => {
            return this._globalMenu?.handlePanelScroll?.(event) ?? Clutter.EVENT_PROPAGATE;
        });

        this.connect('destroy', () => {
            this._destroyed = true;
            this._globalMenu = null;
            this._metaWindow = null;
            this._dispatcher = null;
            this._profile = null;
            this._proxy = null;
            this._menuModel = null;
            this._actionDispatcher = null;
            this._rawItems = null;
            this._children = null;
            this._actionItems = null;
        });

        this.hide();
        if (this.container && this.container !== this) {
            this.container.visible = false;
            this.container.hide?.();
        }
    }

    vfunc_event(event) {
        const eventType = event ? (typeof event.type === 'function' ? event.type() : event.type) : null;
        if (eventType === Clutter.EventType.BUTTON_PRESS || eventType === Clutter.EventType.TOUCH_BEGIN) {
            this._ensureItemsBuilt();
        }
        return super.vfunc_event(event);
    }

    _applyIdleVisibility() {
        if (this._destroyed)
            return;
        const visibleLabel = String(this._labelWidget?.get_text?.() ?? '').trim();
        if (!visibleLabel) {
            this.reset();
            return;
        }
        if (this._globalMenu?._appMenuButton?._panelView !== 'menu') {
            this.opacity = 0;
            this.visible = false;
            this.hide();
            if (this.container && this.container !== this) {
                this.container.visible = false;
                this.container.hide?.();
            }
            return;
        }
        if (this._globalMenu?._appMenuButton && typeof this._globalMenu._appMenuButton.isIdleRevealed === 'function') {
            const strictIsolatedMenu = Boolean(
                this._globalMenu._taskIndicator?._panelViewManaged &&
                !this._globalMenu._taskIndicator?.isHybridMenuActive?.()
            );
            const revealed = strictIsolatedMenu
                ? true
                : this._globalMenu._appMenuButton.isIdleRevealed();
            this.opacity = revealed ? 255 : 0;
            this.show();
            this.visible = true;
            if (this.container && this.container !== this) {
                this.container.visible = true;
                this.container.show?.();
            }
        } else {
            this.show();
            this.visible = true;
            if (this.container && this.container !== this) {
                this.container.visible = true;
                this.container.show?.();
            }
        }
    }

    setDeclarative(label, items, metaWindow, dispatcher, useHoverSubmenus = true, profile = null) {
        if (this._destroyed) return;
        this._mode = 'declarative';
        this.accessible_name = label;
        this._labelWidget.set_text(_cleanLabel(label));
        this._rawItems = items;
        this._metaWindow = metaWindow;
        this._dispatcher = dispatcher;
        this._useHoverSubmenus = useHoverSubmenus;
        this._profile = profile;
        this._itemsBuilt = false;
        this._lastMtime = 0;
        if (this.menu) {
            this.menu.removeAll();
        }
        this._applyIdleVisibility();
    }

    setGtkMenu(label, menuModel, actionDispatcher, useHoverSubmenus = true) {
        if (this._destroyed) return;
        this._mode = 'gtk';
        this.accessible_name = label;
        this._labelWidget.set_text(_cleanLabel(label));
        this._menuModel = menuModel;
        this._actionDispatcher = actionDispatcher;
        this._useHoverSubmenus = useHoverSubmenus;
        this._itemsBuilt = false;
        if (this.menu) {
            this.menu.removeAll();
        }
        this._applyIdleVisibility();
    }

    setActionsMenu(label, actionItems, busName, appObjectPath, winObjectPath, metaWindow = null, dispatcher = null) {
        if (this._destroyed) return;
        this._mode = 'actions';
        this.accessible_name = label;
        this._labelWidget.set_text(_cleanLabel(label));
        this._actionItems = actionItems;
        this._busName = busName;
        this._appObjectPath = appObjectPath;
        this._winObjectPath = winObjectPath;
        this._metaWindow = metaWindow;
        this._dispatcher = dispatcher;
        this._itemsBuilt = false;
        if (this.menu) {
            this.menu.removeAll();
        }
        this._applyIdleVisibility();
    }

    setDBusMenu(label, children, proxy, useHoverSubmenus = true) {
        if (this._destroyed) return;
        this._mode = 'dbus';
        this.accessible_name = label;
        this._labelWidget.set_text(_cleanLabel(label));
        this._children = children;
        this._proxy = proxy;
        this._useHoverSubmenus = useHoverSubmenus;
        this._itemsBuilt = false;
        if (this.menu) {
            this.menu.removeAll();
        }
        this._applyIdleVisibility();
    }

    reset() {
        if (this._destroyed)
            return;
        this._mode = null;
        this._itemsBuilt = false;
        this._rawItems = null;
        this._menuModel = null;
        this._actionDispatcher = null;
        this._children = null;
        this._proxy = null;
        this._actionItems = null;
        this._metaWindow = null;
        this._dispatcher = null;
        this._profile = null;
        this._lastMtime = 0;
        this.accessible_name = '';
        if (this._labelWidget) {
            this._labelWidget.set_text('');
        }
        if (this.menu) {
            this.menu.removeAll();
        }
        this.visible = false;
        this.hide();
        if (this.container && this.container !== this) {
            this.container.visible = false;
            this.container.hide?.();
        }
    }

    _ensureItemsBuilt() {
        if (this._itemsBuilt) return;
        this._itemsBuilt = true;

        if (this.menu) {
            this.menu.removeAll();
        }

        if (this._mode === 'declarative' && Array.isArray(this._rawItems)) {
            this._buildCurrentItems();
        } else if (this._mode === 'gtk' && this._menuModel) {
            this._buildSubmenu(this.menu, this._menuModel, this._actionDispatcher);
        } else if (this._mode === 'actions' && Array.isArray(this._actionItems)) {
            this._buildItems(this._actionItems);
        } else if (this._mode === 'dbus' && Array.isArray(this._children)) {
            this._buildSubmenu(this.menu, this._children, this._proxy);
        }
    }

    _buildCurrentItems() {
        if (typeof this.menu?.removeAll === 'function') {
            this.menu.removeAll();
        }
        if (typeof getBookmarksCacheMtime === 'function' && this._profile) {
            this._lastMtime = getBookmarksCacheMtime(this._profile.id);
        }
        this._buildItems(this._rawItems, this.menu);
    }

    _buildItems(items, targetMenu = this.menu) {
        if (this._mode === 'actions') {
            return ActionsMenuButton.prototype._buildItems.call(this, items);
        }
        return DeclarativeMenuButton.prototype._buildItems.call(this, items, targetMenu);
    }

    _buildSubmenu(...args) {
        if (this._mode === 'gtk') {
            return GtkMenuButton.prototype._buildSubmenu.apply(this, args);
        } else if (this._mode === 'dbus') {
            return DBusMenuButton.prototype._buildSubmenu.apply(this, args);
        }
    }
});

// ── Action Dispatcher ────────────────────────────────────────────────────────
//
// Splits prefixed action names (app.*, win.*, unity.*, etc.) and dispatches
// to the correct Gio.DBusActionGroup.

class ActionDispatcher {
    constructor(appActionGroup, winActionGroup) {
        this._appActionGroup = appActionGroup;
        this._winActionGroup = winActionGroup;
    }

    _resolve(fullName) {
        if (fullName.startsWith('app.') && this._appActionGroup) {
            return [this._appActionGroup, fullName.substring(4)];
        } else if (fullName.startsWith('win.') && this._winActionGroup) {
            return [this._winActionGroup, fullName.substring(4)];
        } else if (fullName.startsWith('unity.') && this._appActionGroup) {
            return [this._appActionGroup, fullName.substring(6)];
        }
        if (this._appActionGroup) return [this._appActionGroup, fullName];
        return [null, fullName];
    }

    getActionEnabled(fullName) {
        const [group, name] = this._resolve(fullName);
        if (!group) return true;
        try {
            return group.get_action_enabled(name);
        } catch (e) {
            return true;
        }
    }

    activateAction(fullName, target) {
        const [group, name] = this._resolve(fullName);
        if (!group) {
            console.log(`FUHGlobe: No action group for ${fullName}`);
            return;
        }
        console.log(`FUHGlobe: Activating action ${name} on ${fullName.split('.')[0]} group`);
        group.activate_action(name, target);
    }
}

// ── Main Global Menu Manager ─────────────────────────────────────────────────

class FUHGlobeGlobalMenu {
    constructor(settings = null, extensionPath = null, extension = null) {
        this._settings = settings;
        this._extensionPath = extensionPath;
        this._extension = extension;

        this._destroyed = false;
        this._panelView = 'menu';
        this._lastPanelScrollAt = -Infinity;
        this._smoothScrollDy = 0;
        this._lastSmoothScrollAt = -Infinity;
        this._panelScrollSettingsId = 0;
        this._systemMetricsIndicator = null;
        this._metricsProvider = new SystemMetricsProvider();
        this._metricsSensorsSettingsId = 0;
        this._metricsPlacementSettingsId = 0;
        this._metricsMaxSensorsSettingsId = 0;
        this._isMetricsPopoverOpen = false;
        this._latestCatalogDescriptors = null;

        // Monotonically increasing counter for unique status area names
        this._nextId = 0;

        // Active DBusMenu proxy + signal
        this._activeProxy = null;
        this._layoutUpdatedId = 0;

        // Active GTK menu model state
        this._gtkMenuModel = null;
        this._gtkMenuModelChangedId = 0;
        this._appActionGroup = null;
        this._winActionGroup = null;
        this._updateCycleId = 0;

        // Debounce timer for _updateMenu
        this._updatePendingId = 0;

        // Active window tracking
        this._currentWindow = null;
        this._winTitleId = 0;
        this._winUnmanagedId = 0;

        // Fallback chain helpers
        this._virtualKeyboard = new VirtualKeyboardDispatcher();
        this._profileManager = new ProfileManager(this._extensionPath, Shell.WindowTracker.get_default());
        this._profileManager.loadProfiles();
        this._atspiScanner = new AtspiScanner();

        // Headless desktop task ingestion engine. The AT-SPI progress probe
        // runs only inside bin/gm-fileops-probe — never in the shell process.
        this._taskManager = new TaskManager(this._settings, {
            probeScriptPath: GLib.build_filenamev([this._extensionPath, 'bin', 'gm-fileops-probe']),
        });
        this._terminalTaskSource = new TerminalTaskSource(this._taskManager);
        this._mediaManager = new MediaManager(this._settings);
        // Capture before hit testing so wheel cycling works on the empty panel
        // surface even when the optional System Menu logo is disabled.
        this._panelScrollCleanup = bindPanelScrollCapture(
            global.stage,
            event => this.handlePanelScroll(event)
        );

        // Initialize persistent zero-churn button pool
        this._initButtonPool();

        if (this._settings) {
            this._panelScrollSettingsId = this._settings.connect('changed::enable-panel-scroll', () => {
                const enabled = this._settings.get_boolean('enable-panel-scroll');
                if (this._appMenuButton) {
                    this._appMenuButton.tooltip_text = enabled
                        ? _('Scroll to switch between global menu, media, live tasks, and system metrics')
                        : _('Panel view scrolling is disabled in preferences');
                }
                if (!enabled && this._panelView !== 'menu')
                    this.setPanelView('menu');
            });
            if (this._hasSettingsKey('system-metric-sensors')) {
                this._metricsSensorsSettingsId = this._settings.connect('changed::system-metric-sensors', () => {
                    if (this._destroyed)
                        return;
                    const selected = this._getConfiguredMetricSensors();
                    this._systemMetricsIndicator?.setSelectedSensorIds?.(selected);
                    this._syncMetricsProviderConfig();
                });
            }
            if (this._hasSettingsKey('metrics-panel-placement')) {
                this._metricsPlacementSettingsId = this._settings.connect('changed::metrics-panel-placement', () => {
                    if (this._destroyed)
                        return;
                    this._applyMetricsPlacement();
                });
            }
            if (this._hasSettingsKey('metrics-max-sensors')) {
                this._metricsMaxSensorsSettingsId = this._settings.connect('changed::metrics-max-sensors', () => {
                    if (this._destroyed)
                        return;
                    const maxSensors = this._getMetricsMaxSensors();
                    this._systemMetricsIndicator?.setMaxSensors?.(maxSensors);
                    const selected = this._getConfiguredMetricSensors();
                    this._systemMetricsIndicator?.setSelectedSensorIds?.(selected);
                    this._syncMetricsProviderConfig();
                });
            }
            this._panelModeBehaviorSettingsId = 0;
            this._taskIndicatorEnableSettingsId = 0;
            try {
                const schema = this._settings.settings_schema;
                if (!schema || typeof schema.has_key !== 'function' || schema.has_key('panel-mode-behavior')) {
                    this._panelModeBehaviorSettingsId = this._settings.connect('changed::panel-mode-behavior', () => {
                        if (this._destroyed)
                            return;
                        const behavior = this._getPanelModeBehavior();
                        this._taskIndicator?.setPanelModeBehavior?.(behavior);
                        this._appMenuButton?.setPanelView?.(this._panelView);
                        this._terminalTaskSource?.setActive?.(this._shouldTrackTerminalTasks());
                    });
                }
            } catch (e) {}
            try {
                this._taskIndicatorEnableSettingsId = this._settings.connect('changed::enable-task-indicator', () => {
                    if (this._destroyed)
                        return;
                    this._terminalTaskSource?.setActive?.(this._shouldTrackTerminalTasks());
                });
            } catch (e) {}
        }

        // Start the registrar service
        this._registrar = new DBusMenuRegistrar(() => this._scheduleUpdate());

        // Connect focus tracking
        this._focusWindowId = global.display.connect(
            'notify::focus-window',
            () => this._scheduleUpdate()
        );

        // System menu (macOS style) + companion controllers
        this._userSwitcherController = new UserSwitcherController(this._extension);
        this._quickSettingsController = new QuickSettingsActionsController(this._settings);

        this._systemMenu = null;
        this._sysMenuSignalId = 0;
        if (this._settings) {
            this._sysMenuSignalId = this._settings.connect(
                'changed::enable-system-menu',
                () => this._updateSystemMenu()
            );
        }
        this._updateSystemMenu();

        this._log('FUHGlobeGlobalMenu initialized');
        this._updateMenu();
    }

    _initButtonPool() {
        // AppMenuButton allocated permanently at position 1 (after Activities at 0)
        this._appMenuButton = new AppMenuButton(null, null, this._virtualKeyboard);
        this._appMenuButton._globalMenu = this;
        if (this._settings && !this._settings.get_boolean('enable-panel-scroll'))
            this._appMenuButton.tooltip_text = _('Panel view scrolling is disabled in preferences');
        try {
            Main.panel.addToStatusArea('fuhgawz-app-menu', this._appMenuButton, 1, 'left');
        } catch (e) {
            console.error(`FUHGlobe: Failed to register AppMenuButton: ${e}`);
        }

        // Pre-allocated menu button pool (positions 2..11)
        this._buttonPool = [];
        this._POOL_SIZE = 10;
        for (let i = 0; i < this._POOL_SIZE; i++) {
            const slot = new PooledMenuButton(i);
            slot._globalMenu = this;
            this._buttonPool.push(slot);
            try {
                Main.panel.addToStatusArea(`fuhgawz-menu-slot-${i}`, slot, 2 + i, 'left');
            } catch (e) {
                console.error(`FUHGlobe: Failed to register PooledMenuButton ${i}: ${e}`);
            }
        }
        this._activeSlotIndex = 0;
        this._overflowButtons = [];

        // Live activity indicator supports both Strict Isolation and Hybrid Unified behaviors.
        this._taskIndicator = new TaskIndicatorButton(this._settings, this._taskManager, {
            mediaManager: this._mediaManager,
        });
        this._taskIndicator._globalMenu = this;
        if (typeof this._taskIndicator.connect === 'function') {
            try {
                this._taskIndicator.connect('scroll-event', (_actor, event) => {
                    return this.handlePanelScroll(event);
                });
            } catch (e) {}
        }
        if (this._appMenuButton) {
            this._appMenuButton._taskIndicator = this._taskIndicator;
        }
        this._taskIndicator.setPanelView?.('menu');
        this._taskIndicator.bindToAppMenu(this._appMenuButton);
        this._appMenuButton.setPanelView('menu');
        this._terminalTaskSource?.setActive?.(this._shouldTrackTerminalTasks());

        this._applyMetricsPlacement();
    }

    handlePanelScroll(event) {
        if (this._destroyed) {
            this._smoothScrollDy = 0;
            return Clutter.EVENT_PROPAGATE;
        }
        let eventType;
        try { eventType = event?.type?.() ?? event?.type; } catch (e) {}
        if (eventType !== Clutter.EventType.SCROLL)
            return Clutter.EVENT_PROPAGATE;
        if (!this._settings?.get_boolean('enable-panel-scroll')) {
            this._smoothScrollDy = 0;
            return Clutter.EVENT_PROPAGATE;
        }
        if (!this._isPanelScrollZone(event))
            return Clutter.EVENT_PROPAGATE;
        if (this._taskIndicator?.isCardOpen?.()) {
            this._smoothScrollDy = 0;
            return Clutter.EVENT_PROPAGATE;
        }

        const now = GLib.get_monotonic_time();
        const withinDebounce = Number.isFinite(this._lastPanelScrollAt) &&
            (now - this._lastPanelScrollAt) < 120_000;
        let step = 0;
        let direction;
        try { direction = event?.get_scroll_direction?.(); } catch (e) {}
        if (direction === Clutter.ScrollDirection.UP) {
            step = -1;
            this._smoothScrollDy = 0;
        } else if (direction === Clutter.ScrollDirection.DOWN) {
            step = 1;
            this._smoothScrollDy = 0;
        } else if (Clutter.ScrollDirection?.SMOOTH !== undefined && direction === Clutter.ScrollDirection.SMOOTH) {
            let dx = 0;
            let dy = 0;
            try { [dx, dy] = event?.get_scroll_delta?.() ?? [0, 0]; } catch (e) {}
            const absDx = Number.isFinite(dx) ? Math.abs(dx) : 0;
            if (!Number.isFinite(dy) || dy === 0 || Math.abs(dy) <= absDx) {
                this._smoothScrollDy = 0;
                return Clutter.EVENT_PROPAGATE;
            }
            if (withinDebounce) {
                this._smoothScrollDy = 0;
                return Clutter.EVENT_STOP;
            }
            if (!Number.isFinite(this._lastSmoothScrollAt) ||
                (now - this._lastSmoothScrollAt) > 400_000 ||
                (this._smoothScrollDy !== 0 && Math.sign(this._smoothScrollDy) !== Math.sign(dy))) {
                this._smoothScrollDy = 0;
            }
            this._lastSmoothScrollAt = now;
            this._smoothScrollDy += dy;
            if (Math.abs(this._smoothScrollDy) < 1.0)
                return Clutter.EVENT_STOP;
            step = this._smoothScrollDy > 0 ? 1 : -1;
            this._smoothScrollDy = 0;
        } else {
            return Clutter.EVENT_PROPAGATE;
        }

        if (withinDebounce)
            return Clutter.EVENT_STOP;
        this._lastPanelScrollAt = now;

        const activeModes = getActivePanelModes({
            excludeMetrics: this._getMetricsPlacement() === 'right-dock',
        });
        const nextMode = nextPanelMode(this._panelView, step, activeModes);
        this.setPanelView(nextMode);
        return Clutter.EVENT_STOP;
    }

    _isPanelScrollZone(event) {
        let pointerCoordinates = null;
        try {
            const [x, y] = global.get_pointer?.() ?? [];
            if (Number.isFinite(Number(x)) && Number.isFinite(Number(y)))
                pointerCoordinates = [Number(x), Number(y)];
        } catch (e) {}
        return isPanelMenuScrollEvent(Main.panel, event, pointerCoordinates);
    }

    _getPanelModeBehavior() {
        try {
            const schema = this._settings?.settings_schema;
            if (!schema || typeof schema.has_key !== 'function' || schema.has_key('panel-mode-behavior')) {
                const val = this._settings?.get_string?.('panel-mode-behavior');
                if (val === 'strict' || val === 'hybrid')
                    return val;
            }
        } catch (e) {}
        return 'strict';
    }

    _shouldTrackTerminalTasks() {
        if (this._destroyed)
            return false;
        const tasksEnabled = this._settings?.get_boolean?.('enable-task-indicator') ?? true;
        if (!tasksEnabled)
            return false;
        if (this._panelView === 'tasks')
            return true;
        return this._panelView === 'menu' && this._getPanelModeBehavior() === 'hybrid';
    }

    setPanelView(view) {
        if (this._destroyed || !PANEL_MODES.includes(view) || this._panelView === view)
            return;
        if (view === 'metrics' && this._getMetricsPlacement() === 'right-dock')
            return;
        this._closeMenuPopups();
        this._panelView = view;
        if (view === 'menu') {
            this._systemMetricsIndicator?.setPanelView(view);
            this._taskIndicator?.setPanelView?.(view);
            this._appMenuButton?.setPanelView(view);
        } else if (view === 'metrics') {
            this._appMenuButton?.setPanelView(view);
            this._taskIndicator?.setPanelView?.(view);
            this._systemMetricsIndicator?.setPanelView(view);
        } else {
            this._appMenuButton?.setPanelView(view);
            this._systemMetricsIndicator?.setPanelView(view);
            this._taskIndicator?.setPanelView?.(view);
        }
        this._terminalTaskSource?.setActive?.(this._shouldTrackTerminalTasks());

        if (this._shouldRunMetricsProvider()) {
            const isActive = typeof this._metricsProvider?.isActive === 'function'
                ? this._metricsProvider.isActive()
                : Boolean(this._metricsProvider?._active);
            if (!isActive)
                this._startMetricsProvider();
        } else {
            this._metricsProvider?.stop?.();
        }
    }

    _hasSettingsKey(key) {
        if (!this._settings)
            return false;
        try {
            const schema = this._settings.settings_schema;
            return !schema || typeof schema.has_key !== 'function' || schema.has_key(key);
        } catch (e) {
            return false;
        }
    }

    _getMetricsPlacement() {
        try {
            if (this._settings && this._hasSettingsKey('metrics-panel-placement')) {
                const val = this._settings.get_string('metrics-panel-placement');
                if (val === 'left-mode' || val === 'right-dock')
                    return val;
            }
        } catch (e) {}
        return 'left-mode';
    }

    _getMetricsMaxSensors() {
        try {
            if (this._settings && this._hasSettingsKey('metrics-max-sensors')) {
                const raw = this._settings.get_int('metrics-max-sensors');
                if (Number.isFinite(raw))
                    return Math.max(1, Math.min(MAX_CONFIGURABLE_SENSORS, Math.trunc(raw)));
            }
        } catch (e) {}
        return MAX_SELECTED_SENSORS;
    }

    _shouldRunMetricsProvider() {
        if (this._destroyed || !this._systemMetricsIndicator)
            return false;
        if (this._getMetricsPlacement() === 'right-dock')
            return true;
        return this._panelView === 'metrics';
    }

    _getConfiguredMetricSensors(availableIds = null) {
        const maxSensors = this._getMetricsMaxSensors();
        try {
            if (this._settings && this._hasSettingsKey('system-metric-sensors')) {
                const sensors = this._settings.get_strv('system-metric-sensors');
                return normalizeSelectedSensorIds(sensors, availableIds, { maxSensors });
            }
        } catch (e) {}
        return normalizeSelectedSensorIds(DEFAULT_METRIC_SENSOR_IDS, availableIds, { maxSensors });
    }

    _handleMetricPinToggle(sensorId) {
        if (this._destroyed)
            return null;
        const maxSensors = this._getMetricsMaxSensors();
        const available = Array.isArray(this._latestCatalogDescriptors) && this._latestCatalogDescriptors.length > 0
            ? this._latestCatalogDescriptors
            : null;
        const current = this._getConfiguredMetricSensors(available);
        const result = togglePinnedSensor(current, sensorId, maxSensors);
        if (result.changed && this._settings && this._hasSettingsKey('system-metric-sensors')) {
            try {
                this._settings.set_strv('system-metric-sensors', result.ids);
            } catch (e) {}
        }
        return result;
    }

    _applyMetricsPlacement() {
        if (this._destroyed)
            return;
        const placement = this._getMetricsPlacement();
        if (placement === 'right-dock' && this._panelView === 'metrics')
            this.setPanelView('menu');
        this._mountMetricsIndicator();
    }

    _mountMetricsIndicator() {
        this._isMetricsPopoverOpen = false;
        if (this._systemMetricsIndicator) {
            try { this._systemMetricsIndicator.closePopover?.(); } catch (e) {}
        }
        try { this._metricsProvider?.stop?.(); } catch (e) {}

        if (this._systemMetricsIndicator) {
            if (Main?.panel?.statusArea?.['fuhgawz-system-metrics'] === this._systemMetricsIndicator) {
                try { delete Main.panel.statusArea['fuhgawz-system-metrics']; } catch (e) {}
            }
            try { this._systemMetricsIndicator.destroy(); } catch (e) {}
            this._systemMetricsIndicator = null;
        }

        if (this._destroyed)
            return;

        const placement = this._getMetricsPlacement();
        const maxSensors = this._getMetricsMaxSensors();
        const selectedSensorIds = this._getConfiguredMetricSensors();

        const indicator = new SystemMetricsIndicator(this, {
            placement,
            maxSensors,
            selectedSensorIds,
            onPopoverOpenChanged: isOpen => {
                if (this._destroyed)
                    return;
                this._isMetricsPopoverOpen = Boolean(isOpen);
                this._metricsProvider?.setSampleAll?.(this._isMetricsPopoverOpen);
            },
            onTogglePin: sensorId => this._handleMetricPinToggle(sensorId),
            onRefresh: () => {
                if (this._destroyed)
                    return;
                this._metricsProvider?.rescan?.();
            },
            onOpenPreferences: () => {
                if (this._destroyed)
                    return;
                try {
                    this._extension?.openPreferences?.();
                } catch (e) {}
            },
        });
        this._systemMetricsIndicator = indicator;

        try {
            if (Main?.panel?.statusArea?.['fuhgawz-system-metrics'])
                delete Main.panel.statusArea['fuhgawz-system-metrics'];
            if (placement === 'right-dock') {
                Main.panel.addToStatusArea('fuhgawz-system-metrics', indicator, 0, 'right');
            } else {
                const leftChildren = Main.panel?._leftBox?.get_children?.() ?? [];
                Main.panel.addToStatusArea(
                    'fuhgawz-system-metrics',
                    indicator,
                    leftChildren.length,
                    'left'
                );
            }
        } catch (error) {
            console.error(`FUHGlobe: Failed to register system metrics indicator: ${error}`);
        }
        indicator.setPanelView(this._panelView);

        if (this._shouldRunMetricsProvider())
            this._startMetricsProvider();
    }

    _syncMetricsProviderConfig() {
        if (this._destroyed || !this._metricsProvider || !this._systemMetricsIndicator)
            return;
        if (!this._shouldRunMetricsProvider())
            return;

        const maxSensors = this._getMetricsMaxSensors();
        const selected = this._getConfiguredMetricSensors();
        const isActive = typeof this._metricsProvider.isActive === 'function'
            ? this._metricsProvider.isActive()
            : Boolean(this._metricsProvider._active);
        if (isActive && typeof this._metricsProvider.updateConfig === 'function') {
            this._metricsProvider.updateConfig(selected, { maxSensors });
        } else {
            this._startMetricsProvider();
        }
    }

    _startMetricsProvider() {
        if (this._destroyed || !this._metricsProvider || !this._systemMetricsIndicator)
            return;
        const maxSensors = this._getMetricsMaxSensors();
        const selected = this._getConfiguredMetricSensors();
        let callbackCount = 0;
        let receivedReading = false;
        let loggedUnavailable = false;

        this._metricsProvider.start(
            selected,
            readings => {
                if (this._destroyed || !this._shouldRunMetricsProvider() || !this._systemMetricsIndicator)
                    return;
                callbackCount++;
                this._systemMetricsIndicator.setReadings(readings);
                if (Array.isArray(readings) && readings.length > 0) {
                    receivedReading = true;
                    loggedUnavailable = false;
                } else if ((receivedReading || callbackCount > 1) && !loggedUnavailable) {
                    loggedUnavailable = true;
                    console.warn('FUHGlobe: System metrics unavailable: no readable sensors');
                }
            },
            {
                maxSensors,
                onAllReadings: (allReadings, descriptors) => {
                    if (this._destroyed || !this._shouldRunMetricsProvider() || !this._systemMetricsIndicator)
                        return;
                    this._latestCatalogDescriptors = Array.isArray(descriptors) ? descriptors.slice() : [];
                    this._systemMetricsIndicator.setCatalogReadings?.(descriptors, allReadings);
                },
            }
        );

        if (this._isMetricsPopoverOpen)
            this._metricsProvider.setSampleAll?.(true);
    }

    _closeMenuPopups() {
        const buttons = [
            this._systemMenu,
            this._appMenuButton,
            ...(this._buttonPool || []),
            ...(this._overflowButtons || []),
        ];
        for (const button of buttons) {
            if (!button?.menu?.isOpen)
                continue;
            try {
                button.menu.close(BoxPointer.PopupAnimation.NONE);
            } catch (error) {
                // A menu can be destroyed during an app focus change.
            }
        }
    }

    _acquireSlot() {
        if (this._destroyed || !this._buttonPool || !this._overflowButtons)
            return null;
        let slot;
        if (this._activeSlotIndex < this._buttonPool.length) {
            slot = this._buttonPool[this._activeSlotIndex++];
        } else {
            const overflowSlot = new PooledMenuButton(this._activeSlotIndex);
            overflowSlot._globalMenu = this;
            const pos = 2 + this._activeSlotIndex;
            this._activeSlotIndex++;
            this._overflowButtons.push(overflowSlot);
            try {
                Main.panel.addToStatusArea(`fuhgawz-menu-overflow-${this._nextId++}`, overflowSlot, pos, 'left');
            } catch (e) {
                console.error(`FUHGlobe: Failed to add overflow slot: ${e}`);
            }
            slot = overflowSlot;
        }
        if (this._appMenuButton && typeof this._appMenuButton.isIdleRevealed === 'function') {
            const strictIsolatedMenu = Boolean(
                this._taskIndicator?._panelViewManaged &&
                !this._taskIndicator?.isHybridMenuActive?.()
            );
            const revealed = strictIsolatedMenu
                ? true
                : this._appMenuButton.isIdleRevealed();
            if (this._appMenuButton._panelView !== 'menu') {
                slot.opacity = 0;
                slot.visible = false;
                slot.hide?.();
                if (slot.container && slot.container !== slot) {
                    slot.container.visible = false;
                    slot.container.hide?.();
                }
            } else {
                slot.opacity = revealed ? 255 : 0;
                slot.visible = true;
                slot.show?.();
                if (slot.container && slot.container !== slot) {
                    slot.container.visible = true;
                    slot.container.show?.();
                }
            }
        }
        return slot;
    }

    _finalizeSlots() {
        if (this._buttonPool) {
            for (let i = this._activeSlotIndex; i < this._buttonPool.length; i++) {
                this._buttonPool[i].reset();
            }
        }
        if (this._overflowButtons && this._overflowButtons.length > 0) {
            const activeOverflowCount = Math.max(0, this._activeSlotIndex - this._buttonPool.length);
            while (this._overflowButtons.length > activeOverflowCount) {
                const btn = this._overflowButtons.pop();
                try { btn.destroy(); } catch (e) {}
            }
        }
    }

    _resetSlots() {
        this._activeSlotIndex = 0;
        if (this._buttonPool) {
            for (const slot of this._buttonPool) {
                slot.reset();
            }
        }
        if (this._overflowButtons) {
            for (const btn of this._overflowButtons) {
                try { btn.destroy(); } catch (e) {}
            }
            this._overflowButtons = [];
        }
    }

    _untrackCurrentWindow() {
        if (this._currentWindow) {
            if (this._winTitleId) {
                try { this._currentWindow.disconnect(this._winTitleId); } catch (e) {}
                this._winTitleId = 0;
            }
            if (this._winUnmanagedId) {
                try { this._currentWindow.disconnect(this._winUnmanagedId); } catch (e) {}
                this._winUnmanagedId = 0;
            }
            this._currentWindow = null;
        }
    }

    _clearButtons() {
        this._resetSlots();
        this._appMenuButton?.clearWindow?.();
    }

    _removeMenuItemButtons() {
        this._resetSlots();
    }

    _updateSystemMenu() {
        const enabled = this._settings ? this._settings.get_boolean('enable-system-menu') : true;

        if (enabled && !this._systemMenu) {
            this._systemMenu = new SystemMenu(this._settings, this._extensionPath, this._extension, this._taskManager);
            Main.panel.addToStatusArea('FUHGlobeSystemMenuButton', this._systemMenu, 0, 'left');
        } else if (!enabled && this._systemMenu) {
            this._systemMenu.destroy();
            this._systemMenu = null;
        }
    }

    _log(msg) {
        if (this._settings && this._settings.get_boolean('debug-logging')) {
            console.log(`FUHGlobe: ${msg}`);
        }
    }

    // Debounce rapid focus changes (e.g. alt-tab, overview)
    _scheduleUpdate() {
        if (this._destroyed)
            return;
        if (this._updatePendingId) {
            GLib.source_remove(this._updatePendingId);
            this._updatePendingId = 0;
        }
        this._updatePendingId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            this._updatePendingId = 0;
            this._updateMenu();
            return GLib.SOURCE_REMOVE;
        });
    }

    _disconnectSources() {
        if (this._activeProxy && this._layoutUpdatedId) {
            try {
                this._activeProxy.disconnectSignal(this._layoutUpdatedId);
            } catch (e) { /* proxy may be dead */ }
        }
        this._activeProxy = null;
        this._layoutUpdatedId = 0;

        if (this._gtkMenuModel && this._gtkMenuModelChangedId) {
            try {
                this._gtkMenuModel.disconnect(this._gtkMenuModelChangedId);
            } catch (e) { /* model may be dead */ }
        }
        this._gtkMenuModel = null;
        this._gtkMenuModelChangedId = 0;
        this._appActionGroup = null;
        this._winActionGroup = null;
    }

    // ── Helper: detect desktop overlay windows (DING, etc.) ──────────────

    _isDesktopOverlayWindow(win) {
        if (!win) return false;

        // 1. Mutter / Meta window type DESKTOP
        try {
            if (typeof win.get_window_type === 'function') {
                if (win.get_window_type() === Meta.WindowType.DESKTOP) {
                    this._log('Detected desktop overlay by Meta.WindowType.DESKTOP');
                    return true;
                }
            }
        } catch (e) {}

        // 2. Desktop Icons NG (DING) WM class / App ID exact or known variants
        const wmClass = (win.get_wm_class ? (win.get_wm_class() || '') : '').toLowerCase();
        const wmInstance = (win.get_wm_class_instance ? (win.get_wm_class_instance() || '') : '').toLowerCase();
        const appId = (win.gtk_application_id || '').toLowerCase();

        const dingClasses = ['ding', 'desktop-icons', 'com.rastersoft.ding', 'org.gnome.shell.extensions.ding'];
        if (dingClasses.includes(wmClass) || dingClasses.includes(wmInstance) || dingClasses.includes(appId)) {
            this._log(`Detected desktop overlay by WM class/App ID: ${wmClass || wmInstance || appId}`);
            return true;
        }

        // 3. Exact title checks for DING (no loose substring checks like 'ding' which false-positive on 'bindings')
        const titleLower = (win.get_title ? (win.get_title() || '') : '').toLowerCase().trim();
        if (titleLower === 'desktop icons ng' || titleLower === 'ding' || titleLower === 'desktop_icons_ng') {
            this._log(`Detected desktop overlay by exact title: "${titleLower}"`);
            return true;
        }

        return false;
    }

    // ── Core update logic: implements Singularity OS fallback chain ──────

    _updateMenu() {
        if (this._destroyed)
            return;
        this._updateCycleId = (this._updateCycleId || 0) + 1;
        const currentCycle = this._updateCycleId;

        const win = global.display.get_focus_window();

        // Diagnostic info
        if (win) {
            const pid = win.get_pid();
            const busName = _getWindowGtkUniqueBusName(win);
            const menuBarPath = _getWindowGtkMenubarPath(win);
            const appMenuPath = _getWindowGtkAppMenuPath(win);
            const winPath = _getWindowGtkWindowObjectPath(win);
            const appId = _getWindowGtkAppId(win);
            this._log(
                `Focus → "${win.get_title()}" pid=${pid} ` +
                `bus=${busName} menubar=${menuBarPath} ` +
                `appmenu=${appMenuPath} winpath=${winPath} appid=${appId}`
            );
        } else {
            this._log('Focus → Desktop (no window)');
        }

        // 1. If no focused window (desktop) or desktop overlay window (DING), clear & hide
        if (!win || this._isDesktopOverlayWindow(win)) {
            this._log(win ? `Skipping desktop overlay window "${win.get_title()}"` : 'No focused window — hiding global menu');
            this._untrackCurrentWindow();
            this._terminalTaskSource?.setFocusedWindow?.(null);
            this._appMenuButton?.clearWindow?.();
            this._resetSlots();
            this._disconnectSources();
            return;
        }

        this._terminalTaskSource?.setFocusedWindow?.(win);

        // 2. If same window is still focused, only update title if changed and return
        if (win === this._currentWindow) {
            if (this._appMenuButton) {
                this._appMenuButton.updateTitle(win);
            }
            return;
        }

        // 3. New window focused: switch window tracking
        this._untrackCurrentWindow();
        this._currentWindow = win;
        this._winTitleId = win.connect('notify::title', () => {
            if (this._appMenuButton && this._currentWindow === win) {
                this._appMenuButton.updateTitle(win);
            }
        });
        this._winUnmanagedId = win.connect('unmanaged', () => {
            if (this._currentWindow === win) {
                this._scheduleUpdate();
            }
        });

        // 4. Disconnect previous D-Bus / GTK model sources
        this._disconnectSources();
        this._activeSlotIndex = 0;

        // 5. Match declarative profile if available
        const profile = this._profileManager ? this._profileManager.getProfileForWindow(win) : null;
        if (profile) {
            this._log(`Matched Declarative Profile "${profile.id}" for window "${win.get_title()}"`);
        }

        // 6. Update the persistent AppMenuButton for this window
        if (this._appMenuButton) {
            this._appMenuButton.updateForWindow(win, profile, this._virtualKeyboard);
        }

        // ── Fallback 1: GTK menu model (org.gtk.Menus) ──────────────────
        const busName = _getWindowGtkUniqueBusName(win);
        const menuBarPath = _getWindowGtkMenubarPath(win);
        const appMenuPath = _getWindowGtkAppMenuPath(win);

        if (busName && menuBarPath) {
            this._log(`Trying GTK menubar model: bus=${busName} path=${menuBarPath}`);
            this._loadGtkMenu(busName, menuBarPath, win);
            return;
        }

        if (busName && appMenuPath && !profile) {
            this._log(`Trying GTK app menu model: bus=${busName} path=${appMenuPath}`);
            this._loadGtkMenu(busName, appMenuPath, win);
            return;
        }

        // ── Fallback 1b: Probe standard GTK 4 menubar path ─────────────
        const appId = _getWindowGtkAppId(win);
        const cleanAppId = appId.replace(/\.desktop$/, '');
        if (busName && cleanAppId && !profile) {
            const appObjPath = _getWindowGtkAppObjectPath(win) || ('/' + cleanAppId.replace(/\./g, '/'));
            const standardMenubarPath = `${appObjPath}/menus/menubar`;
            this._log(`Probing standard GTK 4 menubar at ${standardMenubarPath}`);
            if (this._probeMenubarPath(busName, standardMenubarPath, win)) {
                return;
            }
        }

        // ── Fallback 2: DBusMenu (com.canonical.dbusmenu) ───────────────
        let entry = null;

        // 2a. Match by PID (Wayland native, Qt 5/6, Zed PR #51321)
        const pid = win.get_pid();
        if (pid > 0) {
            entry = this._registrar.getEntryByPid(pid);
            if (entry) {
                this._log(`DBusMenu match by PID=${pid}: service=${entry.service} path=${entry.path}`);
            }
        }

        // 2b. Match by X11 window ID (XWayland apps, patched VS Code)
        if (!entry) {
            let xid = 0;
            try {
                if (typeof win.get_xwindow === 'function') {
                    xid = win.get_xwindow();
                }
                if (!xid) {
                    const desc = win.get_description();
                    if (desc) {
                        const match = desc.match(/0x[0-9a-fA-F]+/);
                        if (match) xid = parseInt(match[0], 16);
                    }
                }
            } catch (e) { /* purely native Wayland — no xid */ }

            if (xid > 0) {
                entry = this._registrar.getEntryByWindowId(xid);
                if (entry) {
                    this._log(`DBusMenu match by XID=0x${xid.toString(16)}: service=${entry.service} path=${entry.path}`);
                }
            }
        }

        if (entry) {
            this._loadDBusMenu(entry.service, entry.path);
            return;
        }

        // ── Fallback 3: Declarative Application Profiles (JSON) ─────────
        const enableDeclarative = !this._settings || this._settings.get_boolean('enable-declarative-profiles');
        if (enableDeclarative && profile) {
            this._log(`Rendering Declarative Profile: ${profile.id} for "${win.get_title()}"`);
            if (this._loadDeclarativeProfile(profile, win)) {
                return;
            }
        }

        // ── Fallback 4: GTK Actions (org.gtk.Actions.DescribeAll) ───────
        // For modern libadwaita apps that export actions without traditional menubar
        const enableGtkActions = !this._settings || this._settings.get_boolean('enable-gtk-actions');
        if (enableGtkActions && (busName || cleanAppId)) {
            const effectiveBus = busName || cleanAppId;
            const appObjPath = _getWindowGtkAppObjectPath(win) || (cleanAppId ? '/' + cleanAppId.replace(/\./g, '/') : '');
            if (appObjPath) {
                this._log(`Trying GTK Actions fallback: bus=${effectiveBus} appObj=${appObjPath}`);
                this._loadGtkActions(effectiveBus, appObjPath, win, profile, currentCycle);
                return;
            }
        }

        // ── Fallback 5: Restricted AT-SPI Accessibility Scanner ─────────
        if (this._atspiScanner && !this._atspiScanner.isBlacklisted(win)) {
            this._log(`Attempting restricted AT-SPI query for "${win.get_title()}"`);
            this._atspiScanner.getMenuBar(win).then(atspiBar => {
                if (this._destroyed || this._updateCycleId !== currentCycle) return;
                if (atspiBar && this._activeSlotIndex === 0) {
                    this._log('Found legacy AT-SPI menu bar');
                }
            }).catch(() => {});
        }

        // ── Fallback 6: built-in (app name only, hide menu slots) ───────
        this._finalizeSlots();
        this._log('Using built-in fallback menu (no GTK model, DBusMenu, profile, or GTK actions found)');
    }

    // ── Load Declarative Menu Profile ──────────────────────────────────────────

    _loadDeclarativeProfile(profile, win) {
        if (this._destroyed || !profile || !Array.isArray(profile.menus)) return false;

        // Pre-warm bookmarks cache asynchronously in background for browser profiles
        if (profile.id) {
            const pid = profile.id.toLowerCase();
            if (pid.includes('brave') || pid.includes('chrome') || pid.includes('chromium')) {
                loadBrowserBookmarksAsync(pid).catch(() => {});
            }
        }

        const useHover = !this._settings || this._settings.get_boolean('enable-hover-submenus');
        let addedAny = false;
        this._activeSlotIndex = 0;

        for (const menuDef of profile.menus) {
            if (!menuDef.label || !Array.isArray(menuDef.items) || menuDef.items.length === 0) {
                continue;
            }
            const slot = this._acquireSlot();
            if (!slot) break;
            slot.setDeclarative(
                menuDef.label,
                menuDef.items,
                win,
                this._virtualKeyboard,
                useHover,
                profile
            );
            addedAny = true;
        }

        this._finalizeSlots();
        return addedAny;
    }

    // ── Probe a standard menubar path for GMenuModel ────────────────────────

    _probeMenubarPath(busName, menuPath, win) {
        try {
            const model = Gio.DBusMenuModel.get(
                Gio.DBus.session, busName, menuPath
            );

            // Check if the model has any items
            const nItems = model.get_n_items();
            if (nItems > 0) {
                console.log(`FUHGlobe: Found GMenuModel at ${menuPath} with ${nItems} items`);
                // Successfully found a menu model — load it directly with the obtained model
                this._loadGtkMenu(busName, menuPath, win, model);
                return true;
            }
            console.log(`FUHGlobe: GMenuModel at ${menuPath} has no items`);
            return false;
        } catch (e) {
            console.log(`FUHGlobe: Failed to probe menubar at ${menuPath}: ${e}`);
            return false;
        }
    }

    // ── GTK Menu Model loading ───────────────────────────────────────────

    _loadGtkMenu(busName, menuPath, win, existingModel = null) {
        if (this._destroyed) return;
        try {
            this._gtkMenuModel = existingModel || Gio.DBusMenuModel.get(
                Gio.DBus.session, busName, menuPath
            );

            let appObjectPath = _getWindowGtkAppObjectPath(win);
            if (!appObjectPath) {
                const appId = _getWindowGtkAppId(win);
                const cleanAppId = appId.replace(/\.desktop$/, '');
                if (cleanAppId) {
                    appObjectPath = '/' + cleanAppId.replace(/\./g, '/');
                } else {
                    appObjectPath = '/org/gtk/Application/anonymous';
                }
            }

            this._appActionGroup = Gio.DBusActionGroup.get(
                Gio.DBus.session, busName, appObjectPath
            );
            console.log(`FUHGlobe: GTK app action group at ${appObjectPath}`);

            const winPath = _getWindowGtkWindowObjectPath(win);
            if (winPath) {
                this._winActionGroup = Gio.DBusActionGroup.get(
                    Gio.DBus.session, busName, winPath
                );
                console.log(`FUHGlobe: GTK win action group at ${winPath}`);
            }

            this._gtkMenuModelChangedId = this._gtkMenuModel.connect(
                'items-changed',
                () => {
                    if (this._destroyed) return;
                    console.log('FUHGlobe: GTK menu model items-changed, reloading');
                    this._reloadGtkMenu(win);
                }
            );

            this._reloadGtkMenu(win);
        } catch (e) {
            console.error(`FUHGlobe: Error loading GTK menu model: ${e}`);
        }
    }

    _reloadGtkMenu(win = null) {
        if (this._destroyed || !this._gtkMenuModel) return;

        const nItems = this._gtkMenuModel.get_n_items();
        console.log(`FUHGlobe: GTK menu model has ${nItems} top-level items`);

        const actionDispatcher = new ActionDispatcher(
            this._appActionGroup,
            this._winActionGroup
        );

        this._activeSlotIndex = 0;
        let addedCount = 0;
        for (let i = 0; i < nItems; i++) {
            const submenu = this._gtkMenuModel.get_item_link(i, Gio.MENU_LINK_SUBMENU);
            const labelVal = this._gtkMenuModel.get_item_attribute_value(
                i, Gio.MENU_ATTRIBUTE_LABEL, null
            );
            const label = labelVal ? labelVal.unpack() : '';

            if (label && submenu) {
                const useHover = !this._settings || this._settings.get_boolean('enable-hover-submenus');
                const slot = this._acquireSlot();
                if (!slot) break;
                slot.setGtkMenu(label, submenu, actionDispatcher, useHover);
                addedCount++;
            }
        }

        this._finalizeSlots();
        console.log(`FUHGlobe: Added ${addedCount} GTK menu buttons`);

        if (addedCount === 0) {
            console.log('FUHGlobe: 0 GTK menu buttons added from model, attempting declarative profile fallback');
            const targetWin = win || (typeof global !== 'undefined' && global.display?.get_focus_window ? global.display.get_focus_window() : null);
            const profile = (this._profileManager && targetWin) ? this._profileManager.getProfileForWindow(targetWin) : null;
            const enableDeclarative = !this._settings || this._settings.get_boolean('enable-declarative-profiles');
            if (enableDeclarative && profile && targetWin) {
                this._loadDeclarativeProfile(profile, targetWin);
            }
        }
    }

    // ── GTK Actions loading (org.gtk.Actions.DescribeAll) ────────────────
    //
    // For apps that export actions but no menubar (most libadwaita apps).
    // Dispatches app and window DescribeAll in parallel and caches discovered paths.

    _loadGtkActions(busName, appObjectPath, win, profile = null, cycleId = 0) {
        if (this._destroyed) return;
        let winObjectPath = _getWindowGtkWindowObjectPath(win);

        if (!winObjectPath && this._discoveredWinPaths && this._discoveredWinPaths.has(appObjectPath)) {
            winObjectPath = this._discoveredWinPaths.get(appObjectPath);
        }

        console.log(`FUHGlobe: Loading GTK Actions from bus=${busName} app=${appObjectPath} win=${winObjectPath}`);

        const fetchParallel = (targetWinPath, preloadedWinActions = null) => {
            if (this._destroyed) return;
            let appActions = null;
            let winActions = preloadedWinActions;
            let finished = false;

            const checkDone = () => {
                if (this._destroyed) return;
                if (appActions !== null && winActions !== null && !finished) {
                    finished = true;
                    if (cycleId && this._updateCycleId !== cycleId) {
                        console.log(`FUHGlobe: GTK Actions cycle ${cycleId} superseded by ${this._updateCycleId}, ignoring`);
                        return;
                    }
                    if (global.display && typeof global.display.get_focus_window === 'function') {
                        if (global.display.get_focus_window() !== win) {
                            console.log('FUHGlobe: Window focus changed before GTK actions arrived, ignoring');
                            return;
                        }
                    }
                    if (targetWinPath && appObjectPath) {
                        if (!this._discoveredWinPaths) this._discoveredWinPaths = new Map();
                        this._discoveredWinPaths.set(appObjectPath, targetWinPath);
                    }
                    this._buildActionsMenu(appActions, winActions, busName, appObjectPath, targetWinPath, win, profile, cycleId);
                }
            };

            // Call DescribeAll on the app object
            Gio.DBus.session.call(
                busName,
                appObjectPath,
                'org.gtk.Actions',
                'DescribeAll',
                null,
                GLib.VariantType.new('(a{s(bgav)})'),
                Gio.DBusCallFlags.NONE,
                1000,
                null,
                (_conn, appResult) => {
                    if (this._destroyed) return;
                    try {
                        const result = Gio.DBus.session.call_finish(appResult);
                        appActions = result.deepUnpack()[0] || {};
                    } catch (e) {
                        console.log(`FUHGlobe: DescribeAll on app path failed: ${e}`);
                        appActions = {};
                    }
                    checkDone();
                }
            );

            // Call DescribeAll on window path in parallel if not already preloaded
            if (targetWinPath && winActions === null) {
                Gio.DBus.session.call(
                    busName,
                    targetWinPath,
                    'org.gtk.Actions',
                    'DescribeAll',
                    null,
                    GLib.VariantType.new('(a{s(bgav)})'),
                    Gio.DBusCallFlags.NONE,
                    1000,
                    null,
                    (_conn2, winResult) => {
                        if (this._destroyed) return;
                        try {
                            const result2 = Gio.DBus.session.call_finish(winResult);
                            winActions = result2.deepUnpack()[0] || {};
                        } catch (e) {
                            console.log(`FUHGlobe: DescribeAll on win path failed: ${e}`);
                            winActions = {};
                        }
                        checkDone();
                    }
                );
            } else if (!targetWinPath) {
                winActions = {};
                checkDone();
            } else {
                checkDone();
            }
        };

        if (winObjectPath) {
            fetchParallel(winObjectPath);
        } else {
            this._discoverWindowPath(busName, appObjectPath, (discoveredWinPath, discoveredActions) => {
                if (this._destroyed) return;
                if (cycleId && this._updateCycleId !== cycleId) return;
                if (global.display && typeof global.display.get_focus_window === 'function') {
                    if (global.display.get_focus_window() !== win) return;
                }
                if (discoveredWinPath) {
                    console.log(`FUHGlobe: Discovered window path: ${discoveredWinPath}`);
                    fetchParallel(discoveredWinPath, discoveredActions);
                } else {
                    console.log('FUHGlobe: No window path found, using app actions only');
                    fetchParallel('');
                }
            });
        }
    }

    // Discover window child nodes under /app/path/window/
    _discoverWindowPath(busName, appObjectPath, callback) {
        if (this._destroyed) return;
        const windowBasePath = appObjectPath + '/window';

        // Check /window/1 directly first (GTK window IDs start at 1)
        this._tryWindowPath(busName, `${windowBasePath}/1`, (win1Path, win1Actions) => {
            if (this._destroyed) return;
            if (win1Path) {
                callback(win1Path, win1Actions);
                return;
            }

            // Introspect /window base path to find any other window node numbers
            Gio.DBus.session.call(
                busName,
                windowBasePath,
                'org.freedesktop.DBus.Introspectable',
                'Introspect',
                null,
                GLib.VariantType.new('(s)'),
                Gio.DBusCallFlags.NONE,
                1000,
                null,
                (_conn, result) => {
                    if (this._destroyed) return;
                    try {
                        const xmlStr = Gio.DBus.session.call_finish(result).deepUnpack()[0];
                        const nodeMatches = xmlStr.match(/node\s+name="(\d+)"/g);
                        if (nodeMatches && nodeMatches.length > 0) {
                            const nums = nodeMatches.map(m => {
                                const n = m.match(/name="(\d+)"/);
                                return n ? parseInt(n[1]) : 0;
                            }).sort((a, b) => b - a);
                            this._tryWindowPath(busName, `${windowBasePath}/${nums[0]}`, callback);
                        } else {
                            this._tryWindowPath(busName, `${windowBasePath}/0`, callback);
                        }
                    } catch (e) {
                        this._tryWindowPath(busName, `${windowBasePath}/0`, callback);
                    }
                }
            );
        });
    }

    // Probe a specific window path to check if it exports actions
    _tryWindowPath(busName, windowPath, callback) {
        if (this._destroyed) return;
        Gio.DBus.session.call(
            busName,
            windowPath,
            'org.gtk.Actions',
            'DescribeAll',
            null,
            GLib.VariantType.new('(a{s(bgav)})'),
            Gio.DBusCallFlags.NONE,
            1000,
            null,
            (_conn, result) => {
                if (this._destroyed) return;
                try {
                    const res = Gio.DBus.session.call_finish(result);
                    const actions = res.deepUnpack()[0] || {};
                    console.log(`FUHGlobe: Window path ${windowPath} has actions`);
                    callback(windowPath, actions);
                } catch (e) {
                    console.log(`FUHGlobe: Window path ${windowPath} has no actions: ${e}`);
                    callback(null, null);
                }
            }
        );
    }

    _buildActionsMenu(appActions, winActions, busName, appObjectPath, winObjectPath, win = null, profile = null, cycleId = 0) {
        if (this._destroyed) return;
        if (cycleId && this._updateCycleId !== cycleId) {
            console.log(`FUHGlobe: Aborting _buildActionsMenu for superseded cycle ${cycleId}`);
            return;
        }
        if (global.display && typeof global.display.get_focus_window === 'function') {
            if (global.display.get_focus_window() !== win) {
                console.log('FUHGlobe: Window changed before building actions menu, aborting');
                return;
            }
        }
        console.log(`FUHGlobe: Building actions menu — app actions: ${Object.keys(appActions).length}, win actions: ${Object.keys(winActions).length}`);

        // Merge all actions with metadata
        const allActions = [];

        for (const [name, desc] of Object.entries(appActions)) {
            const unpacked = desc.deepUnpack ? desc.deepUnpack() : desc;
            // desc is (bgav): (enabled, paramType, state)
            const enabled = unpacked[0];
            const paramType = unpacked[1]; // parameter signature string
            let state = null;
            if (unpacked[2] && unpacked[2].length > 0) {
                try {
                    const stateVariant = unpacked[2][0];
                    state = stateVariant.deepUnpack ? stateVariant.deepUnpack() : stateVariant;
                } catch (e) { /* ignore */ }
            }
            // Skip actions that require complex parameters (we can't provide them from a menu click)
            // Allow simple string parameters (s) as they often have sensible defaults
            if (paramType && paramType !== '' && paramType !== 's') {
                console.log(`FUHGlobe: Skipping parameterized app action "${name}" (param=${paramType})`);
                continue;
            }
            allActions.push({ actionName: name, enabled, state, isWinAction: false });
        }

        for (const [name, desc] of Object.entries(winActions)) {
            const unpacked = desc.deepUnpack ? desc.deepUnpack() : desc;
            const enabled = unpacked[0];
            const paramType = unpacked[1];
            let state = null;
            if (unpacked[2] && unpacked[2].length > 0) {
                try {
                    const stateVariant = unpacked[2][0];
                    state = stateVariant.deepUnpack ? stateVariant.deepUnpack() : stateVariant;
                } catch (e) { /* ignore */ }
            }
            if (paramType && paramType !== '' && paramType !== 's') {
                console.log(`FUHGlobe: Skipping parameterized win action "${name}" (param=${paramType})`);
                continue;
            }
            allActions.push({ actionName: name, enabled, state, isWinAction: true });
        }

        // Classify each action into a group
        const grouped = {};
        const ungrouped = [];

        for (const action of allActions) {
            // Check if this action should be hidden
            if (ACTION_LABELS.hasOwnProperty(action.actionName) && ACTION_LABELS[action.actionName] === null) {
                continue;
            }

            // Find which group this action belongs to
            let found = false;
            for (const group of ACTION_GROUPS) {
                if (group.actions.includes(action.actionName)) {
                    if (!grouped[group.label]) {
                        grouped[group.label] = [];
                    }
                    const label = ACTION_LABELS[action.actionName] || this._humanizeActionName(action.actionName);
                    grouped[group.label].push({ ...action, label });
                    found = true;
                    break;
                }
            }

            if (!found) {
                // Try to categorize by action name heuristics
                const heuristicGroup = this._categorizeByHeuristic(action.actionName);
                if (heuristicGroup) {
                    if (!grouped[heuristicGroup]) {
                        grouped[heuristicGroup] = [];
                    }
                    const label = ACTION_LABELS[action.actionName] || this._humanizeActionName(action.actionName);
                    grouped[heuristicGroup].push({ ...action, label });
                } else {
                    // Put unknown actions into a generic "App" group
                    const label = ACTION_LABELS[action.actionName] || this._humanizeActionName(action.actionName);
                    if (label) {
                        ungrouped.push({ ...action, label });
                    }
                }
            }
        }

        // If there are ungrouped actions, add them to a generic menu
        if (ungrouped.length > 0) {
            if (!grouped['App']) {
                grouped['App'] = [];
            }
            grouped['App'].push(...ungrouped);
        }

        this._activeSlotIndex = 0;
        const groupOrder = ['File', 'Edit', 'View', 'Go', 'Media', 'Tools', 'App', 'Help'];
        let addedCount = 0;

        for (const groupName of groupOrder) {
            const items = grouped[groupName];
            if (!items || items.length === 0) continue;

            const slot = this._acquireSlot();
            if (!slot) break;
            slot.setActionsMenu(
                groupName, items, busName, appObjectPath, winObjectPath, win, this._virtualKeyboard
            );
            addedCount++;
        }

        this._finalizeSlots();
        console.log(`FUHGlobe: Added ${addedCount} action-based menu buttons`);
        const profileToUse = profile || (this._profileManager && win ? this._profileManager.getProfileForWindow(win) : null);
        const enableDeclarative = !this._settings || this._settings.get_boolean('enable-declarative-profiles');
        if (addedCount === 0 || (addedCount < 3 && !grouped['File'] && profileToUse)) {
            console.log('FUHGlobe: GTK actions empty or incomplete, falling back to declarative profile');
            if (enableDeclarative && profileToUse && win) {
                this._loadDeclarativeProfile(profileToUse, win);
            }
        }
    }

    // Categorize actions by heuristic name patterns
    _categorizeByHeuristic(actionName) {
        // Strip common prefixes (page., settings., etc.)
        const stripped = actionName.replace(/^[a-z]+\./, '');

        // File-like actions
        if (/^(save|open|new|close|print|revert|discard)/.test(stripped)) {
            return 'File';
        }
        // Edit-like actions
        if (/^(undo|redo|cut|copy|paste|select|find|replace)/.test(stripped)) {
            return 'Edit';
        }
        // View-like actions
        if (/^(zoom|show|hide|toggle|highlight|word-wrap|line-num)/.test(stripped)) {
            return 'View';
        }
        // Navigate-like actions
        if (/^(go-|back|forward|home|reload|refresh)/.test(stripped)) {
            return 'Go';
        }
        // Help-like actions
        if (/^(about|help|shortcuts|keyboard)/.test(stripped)) {
            return 'Help';
        }

        return null;
    }

    // Convert action names like "new-window" → "New Window"
    _humanizeActionName(name) {
        if (!name) return '';
        // Skip actions that look internal (contain dots but aren't in our known list)
        if (name.includes('.') && !ACTION_LABELS.hasOwnProperty(name)) {
            // Strip non-standard prefixes (page., settings., etc.) for display
            const stripped = name.replace(/^[a-z]+\./, '');
            if (stripped && !stripped.includes('.')) {
                return stripped
                    .replace(/[-_]/g, ' ')
                    .replace(/\b\w/g, c => c.toUpperCase());
            }
            return '';
        }
        return name
            .replace(/[-_]/g, ' ')
            .replace(/\b\w/g, c => c.toUpperCase());
    }

    // ── DBusMenu loading ─────────────────────────────────────────────────

    _loadDBusMenu(service, path) {
        if (this._destroyed) return;
        try {
            this._activeProxy = new DBusMenuProxy(Gio.DBus.session, service, path);

            this._layoutUpdatedId = this._activeProxy.connectSignal(
                'LayoutUpdated',
                (_proxy, _sender, _params) => {
                    if (this._destroyed) return;
                    console.log('FUHGlobe: DBusMenu LayoutUpdated signal received');
                    this._reloadDBusMenu();
                }
            );

            this._reloadDBusMenu();
        } catch (e) {
            console.error(`FUHGlobe: Error creating DBusMenu proxy: ${e}`);
        }
    }

    _reloadDBusMenu() {
        if (this._destroyed || !this._activeProxy) return;

        const cycleId = this._updateCycleId;
        const proxy = this._activeProxy;
        proxy.GetLayoutRemote(0, -1, [], (result, error) => {
            if (this._destroyed || this._updateCycleId !== cycleId || this._activeProxy !== proxy)
                return;
            if (error || !result) {
                console.error(`FUHGlobe: GetLayout error: ${error}`);
                return;
            }

            const [_revision, layoutVariant] = result;
            const root = this._parseLayout(layoutVariant);

            if (!root || !root.children || root.children.length === 0) {
                console.log('FUHGlobe: DBusMenu layout is empty');
                this._resetSlots();
                return;
            }

            console.log(`FUHGlobe: DBusMenu root has ${root.children.length} top-level items`);

            this._activeSlotIndex = 0;
            let addedCount = 0;
            for (const topItem of root.children) {
                const props = topItem.properties || {};
                const label = props.label || '';

                if (label && topItem.children && topItem.children.length > 0) {
                    const useHover = !this._settings || this._settings.get_boolean('enable-hover-submenus');
                    const slot = this._acquireSlot();
                    if (!slot) break;
                    slot.setDBusMenu(label, topItem.children, this._activeProxy, useHover);
                    addedCount++;
                }
            }

            this._finalizeSlots();
            console.log(`FUHGlobe: Added ${addedCount} DBusMenu buttons`);
        });
    }

    // ── DBusMenu layout parser ───────────────────────────────────────────

    _parseLayout(variant) {
        try {
            const unpacked = variant.recursiveUnpack();
            return this._parseLayoutNode(unpacked);
        } catch (e) {
            console.error(`FUHGlobe: _parseLayout recursiveUnpack failed, trying deepUnpack: ${e}`);
            try {
                const unpacked = variant.deepUnpack();
                return this._parseLayoutNodeDeep(unpacked);
            } catch (e2) {
                console.error(`FUHGlobe: _parseLayout deepUnpack also failed: ${e2}`);
                return null;
            }
        }
    }

    _parseLayoutNode(arr) {
        const id = arr[0];
        const rawProps = arr[1] || {};
        const rawChildren = arr[2] || [];

        const properties = {};
        for (const key in rawProps) {
            properties[key] = rawProps[key];
        }

        const children = [];
        for (const child of rawChildren) {
            children.push(this._parseLayoutNode(child));
        }

        return { id, properties, children };
    }

    _parseLayoutNodeDeep(val) {
        const id = val[0];
        const rawProps = val[1] || {};
        const rawChildren = val[2] || [];

        const properties = {};
        for (const key in rawProps) {
            const v = rawProps[key];
            try {
                properties[key] = (v && typeof v.deepUnpack === 'function')
                    ? v.deepUnpack()
                    : v;
            } catch (e) {
                properties[key] = v;
            }
        }

        const children = [];
        for (let child of rawChildren) {
            try {
                if (child && typeof child.deepUnpack === 'function') {
                    child = child.deepUnpack();
                }
            } catch (e) { /* use as-is */ }
            children.push(this._parseLayoutNodeDeep(child));
        }

        return { id, properties, children };
    }

    // ── Teardown ─────────────────────────────────────────────────────────

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._updateCycleId = (this._updateCycleId || 0) + 1;
        this._panelScrollCleanup?.();
        this._panelScrollCleanup = null;
        if (this._settings && this._panelScrollSettingsId) {
            this._settings.disconnect(this._panelScrollSettingsId);
            this._panelScrollSettingsId = 0;
        }
        if (this._settings && this._panelModeBehaviorSettingsId) {
            try { this._settings.disconnect(this._panelModeBehaviorSettingsId); } catch (e) {}
            this._panelModeBehaviorSettingsId = 0;
        }
        if (this._settings && this._taskIndicatorEnableSettingsId) {
            try { this._settings.disconnect(this._taskIndicatorEnableSettingsId); } catch (e) {}
            this._taskIndicatorEnableSettingsId = 0;
        }

        if (this._updatePendingId) {
            GLib.source_remove(this._updatePendingId);
            this._updatePendingId = 0;
        }

        this._untrackCurrentWindow();
        this._disconnectSources();

        if (this._taskIndicator) {
            try { this._taskIndicator.destroy(); } catch (e) {}
            this._taskIndicator = null;
        }
        if (this._mediaManager) {
            try { this._mediaManager.destroy(); } catch (e) {}
            this._mediaManager = null;
        }
        if (Main?.panel?.statusArea?.['fuhgawz-task-indicator']) {
            try { delete Main.panel.statusArea['fuhgawz-task-indicator']; } catch (e) {}
        }

        this._isMetricsPopoverOpen = false;
        this._latestCatalogDescriptors = null;
        if (this._settings && this._metricsSensorsSettingsId) {
            try { this._settings.disconnect(this._metricsSensorsSettingsId); } catch (e) {}
            this._metricsSensorsSettingsId = 0;
        }
        if (this._settings && this._metricsPlacementSettingsId) {
            try { this._settings.disconnect(this._metricsPlacementSettingsId); } catch (e) {}
            this._metricsPlacementSettingsId = 0;
        }
        if (this._settings && this._metricsMaxSensorsSettingsId) {
            try { this._settings.disconnect(this._metricsMaxSensorsSettingsId); } catch (e) {}
            this._metricsMaxSensorsSettingsId = 0;
        }
        if (this._systemMetricsIndicator) {
            try { this._systemMetricsIndicator.closePopover?.(); } catch (e) {}
            if (Main?.panel?.statusArea?.['fuhgawz-system-metrics'] === this._systemMetricsIndicator) {
                try { delete Main.panel.statusArea['fuhgawz-system-metrics']; } catch (e) {}
            }
            try { this._systemMetricsIndicator.destroy(); } catch (e) {}
            this._systemMetricsIndicator = null;
        }
        if (this._metricsProvider) {
            try { this._metricsProvider.destroy(); } catch (e) {}
            this._metricsProvider = null;
        }

        if (this._appMenuButton) {
            try { this._appMenuButton.destroy(); } catch (e) {}
            this._appMenuButton = null;
        }

        if (this._buttonPool) {
            for (const slot of this._buttonPool) {
                try { slot.destroy(); } catch (e) {}
            }
            this._buttonPool = [];
        }

        if (this._overflowButtons) {
            for (const btn of this._overflowButtons) {
                try { btn.destroy(); } catch (e) {}
            }
            this._overflowButtons = [];
        }

        if (this._userSwitcherController) {
            this._userSwitcherController.destroy();
            this._userSwitcherController = null;
        }

        if (this._quickSettingsController) {
            this._quickSettingsController.destroy();
            this._quickSettingsController = null;
        }

        if (this._systemMenu) {
            this._systemMenu.destroy();
            this._systemMenu = null;
        }

        if (this._settings && this._sysMenuSignalId) {
            this._settings.disconnect(this._sysMenuSignalId);
            this._sysMenuSignalId = 0;
        }

        if (this._registrar) {
            this._registrar.destroy();
            this._registrar = null;
        }

        if (this._focusWindowId) {
            global.display.disconnect(this._focusWindowId);
            this._focusWindowId = 0;
        }

        if (this._virtualKeyboard) {
            this._virtualKeyboard.destroy();
            this._virtualKeyboard = null;
        }

        if (this._profileManager) {
            this._profileManager.destroy();
            this._profileManager = null;
        }

        if (this._atspiScanner) {
            this._atspiScanner.destroy();
            this._atspiScanner = null;
        }

        if (this._terminalTaskSource) {
            try { this._terminalTaskSource.destroy(); } catch (e) {}
            this._terminalTaskSource = null;
        }
        if (this._taskManager) {
            try { this._taskManager.destroy(); } catch (e) {}
            this._taskManager = null;
        }

        if (this._discoveredWinPaths) {
            this._discoveredWinPaths.clear?.();
            this._discoveredWinPaths = null;
        }
        this._settings = null;
        this._extension = null;

        console.log('FUHGlobe: FUHGlobeGlobalMenu destroyed');
    }
}

// ── Extension Entry Point ────────────────────────────────────────────────────

export default class FUHGlobeGlobalMenuExtension extends Extension {
    enable() {
        console.log('FUHGlobe: Extension enabling');
        this._settings = this.getSettings();
        this._menu = new FUHGlobeGlobalMenu(this._settings, this.path, this);
    }

    disable() {
        console.log('FUHGlobe: Extension disabling');
        if (this._menu) {
            this._menu.destroy();
            this._menu = null;
        }
        this._settings = null;
    }
}
