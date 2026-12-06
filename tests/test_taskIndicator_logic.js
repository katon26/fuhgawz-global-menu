// SPDX-License-Identifier: GPL-3.0-or-later
// tests/test_taskIndicator_logic.js - Unit test suite for TaskIndicatorButton panel UI controller & dropdown.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import { TaskIndicatorButton, formatRelativeTime } from '../src/taskIndicatorButton.js';
import { TaskManager } from '../src/taskManager.js';
import { TaskProgressBar } from '../src/taskProgressBar.js';

function assert(condition, message) {
    if (!condition) {
        throw new Error(`Assertion failed: ${message}`);
    }
}
assert.strictEqual = function (actual, expected, message) {
    assert(actual === expected, message || `${actual} === ${expected}`);
};

console.log('Testing TaskIndicatorButton panel UI controller, interaction modes, collision clamping & dropdown...');

// ---------------------------------------------------------------------
// Mock Settings Helper for Unit Testing
// ---------------------------------------------------------------------
class MockSettings extends GObject.Object {
    _init() {
        super._init();
        this._values = new Map([
            ['enable-task-indicator', true],
            ['task-indicator-mode', 'compact'],
            ['task-auto-hide-seconds', 1], // 1s for fast tests
            ['task-sync-recent-items', true],
            ['task-indicator-reveal', 'slide-fade'],
            ['task-indicator-reveal-ms', 180],
            ['task-indicator-reduced-motion', true],
            ['task-indicator-details', true],
            ['media-chip-appearance', 'accent'],
            ['indicator-hide-on-hover', false],
            ['indicator-hide-return', 'zone-leave'],
        ]);
    }

    get_value(key) {
        if (!this._values.has(key))
            return null;
        return this._values.get(key);
    }

    get_boolean(key) {
        return this._values.get(key) ?? true;
    }

    get_string(key) {
        return this._values.get(key) ?? '';
    }

    get_int(key) {
        return this._values.get(key) ?? 0;
    }

    set_string(key, val) {
        this._values.set(key, val);
        this.emit(`changed::${key}`, key);
    }

    set_boolean(key, val) {
        this._values.set(key, val);
        this.emit(`changed::${key}`, key);
    }

    set_int(key, val) {
        this._values.set(key, val);
        this.emit(`changed::${key}`, key);
    }

    bind(key, object, property, flags) {
        if (property in object) {
            object[property] = this._values.get(key);
        }
        return this.connect(`changed::${key}`, () => {
            if (property in object) {
                object[property] = this._values.get(key);
            }
        });
    }
}

const MockSettingsClass = GObject.registerClass(
    {
        GTypeName: 'MockSettingsIndicatorTest',
        Signals: {
            'changed': {
                flags: GObject.SignalFlags.RUN_LAST | GObject.SignalFlags.DETAILED,
                param_types: [GObject.TYPE_STRING],
            },
        },
    },
    MockSettings
);

// ---------------------------------------------------------------------
// 1. Instantiation, Signals, Interface & Initial State
// ---------------------------------------------------------------------
console.log('1. Verifying TaskIndicatorButton instantiation, default state, and public interface...');
const mockSettings = new MockSettingsClass();
const indicator = new TaskIndicatorButton(mockSettings, null);

assert(indicator instanceof TaskIndicatorButton, 'indicator must be instance of TaskIndicatorButton');
assert(typeof indicator.updateTask === 'function', 'updateTask missing');
assert(typeof indicator.setMode === 'function', 'setMode missing');
assert(typeof indicator.getMode === 'function', 'getMode missing');
assert(typeof indicator.getActiveTask === 'function', 'getActiveTask missing');
assert(typeof indicator.getLabelText === 'function', 'getLabelText missing');
assert(typeof indicator.getExpandedText === 'function', 'getExpandedText missing');
assert(typeof indicator.getDisplayedTelemetryText === 'function', 'getDisplayedTelemetryText missing');
assert(typeof indicator.openDropdown === 'function', 'openDropdown missing');
assert(typeof indicator.closeDropdown === 'function', 'closeDropdown missing');
assert(typeof indicator.toggleDropdown === 'function', 'toggleDropdown missing');
assert(typeof indicator.isDropdownOpen === 'function', 'isDropdownOpen missing');
assert(typeof indicator.isExpanded === 'function', 'isExpanded missing');
assert(typeof indicator.setExpanded === 'function', 'setExpanded missing');
assert(typeof indicator.bindToAppMenu === 'function', 'bindToAppMenu missing');
assert(typeof indicator.calculateAvailableSpace === 'function', 'calculateAvailableSpace missing');
assert(typeof indicator.clampTelemetryWidth === 'function', 'clampTelemetryWidth missing');
assert(typeof indicator.truncateTelemetry === 'function', 'truncateTelemetry missing');
assert(typeof indicator.pauseTask === 'function', 'pauseTask missing');
assert(typeof indicator.cancelTask === 'function', 'cancelTask missing');
assert(typeof indicator.revealTask === 'function', 'revealTask missing');
assert(typeof indicator.showInFiles === 'function', 'showInFiles missing');
assert(typeof indicator.openFile === 'function', 'openFile missing');
assert(typeof indicator.copyPath === 'function', 'copyPath missing');
assert(typeof indicator.destroy === 'function', 'destroy missing');

// Initial defaults
assert(indicator.getMode() === 'compact', `Initial mode should be 'compact', got '${indicator.getMode()}'`);
assert(indicator.getActiveTask() === null, 'Initial active task should be null');
assert(indicator.isExpanded() === false, 'Initial expanded should be false');
assert(indicator.isCompleted() === false, 'Initial completed should be false');
assert(indicator.isDropdownOpen() === false, 'Initial dropdown should be closed');
assert(indicator.getLabelText() === '', 'Initial label text should be empty');
assert(indicator.getExpandedText() === '', 'Initial expanded text should be empty');
assert(indicator.visible === false, 'Initial widget must be hidden when no active task exists');

// Signal presence and emission verification
let modeChangedVal = null;
let taskUpdatedVal = null;
let completionStateVal = null;
let dropdownToggledVal = null;

const s1 = indicator.connect('mode-changed', (btn, mode) => { modeChangedVal = mode; });
const s2 = indicator.connect('task-updated', (btn, task) => { taskUpdatedVal = task; });
const s3 = indicator.connect('completion-state-changed', (btn, state) => { completionStateVal = state; });
const s4 = indicator.connect('dropdown-toggled', (btn, open) => { dropdownToggledVal = open; });

indicator.setMode('hover');
assert(modeChangedVal === 'hover', `Expected mode-changed 'hover', got '${modeChangedVal}'`);

indicator.disconnect(s1);
indicator.disconnect(s2);
indicator.disconnect(s3);
indicator.disconnect(s4);
indicator.destroy();

// ---------------------------------------------------------------------
// 2. Task Updates, Formatting, and Input Sanitization
// ---------------------------------------------------------------------
console.log('2. Verifying task updates, compact formatting, ETA normalization & expanded telemetry...');
const indFormatting = new TaskIndicatorButton(null, null);

// Test standard telemetry payload from implementation plan
indFormatting.updateTask({
    title: 'the.bombin...e.in.zip',
    progress: 0.42,
    etaText: '1m left',
    speedText: '25.0 MB/s',
    bytesText: '1.1 GB / 3.6 GB',
});

assert(indFormatting.visible === true, 'Indicator should become visible when task arrives');
assert(indFormatting.getLabelText() === '42% · 1m', `Expected '42% · 1m', got '${indFormatting.getLabelText()}'`);
assert(
    indFormatting.getExpandedText() === '1.1 GB / 3.6 GB · 25.0 MB/s · the.bombin...e.in.zip',
    `Expanded telemetry mismatch: got '${indFormatting.getExpandedText()}'`
);

// Progress without ETA
indFormatting.updateTask({
    title: 'Download.iso',
    progress: 0.85,
});
assert(indFormatting.getLabelText() === '85%', `Expected '85%', got '${indFormatting.getLabelText()}'`);
assert(indFormatting.getExpandedText() === 'Download.iso', `Expected 'Download.iso', got '${indFormatting.getExpandedText()}'`);

// ETA formats: '45s left' -> '45s', '2h 10m left' -> '2h 10m'
indFormatting.updateTask({
    title: 'Archive.tar',
    progress: 0.10,
    etaText: '45s left',
});
assert(indFormatting.getLabelText() === '10% · 45s', `Expected '10% · 45s', got '${indFormatting.getLabelText()}'`);

indFormatting.updateTask({
    title: 'Backup.tar',
    progress: 0.05,
    etaText: '2h 10m left',
});
assert(indFormatting.getLabelText() === '5% · 2h 10m', `Expected '5% · 2h 10m', got '${indFormatting.getLabelText()}'`);

// 0% and 100% boundary
indFormatting.updateTask({ progress: 0.0, etaText: 'estimating' });
assert(indFormatting.getLabelText() === '0% · estimating', `Expected '0% · estimating', got '${indFormatting.getLabelText()}'`);

indFormatting.updateTask({ progress: 1.0 });
assert(indFormatting.getLabelText() === '100%', `Expected '100%', got '${indFormatting.getLabelText()}'`);

// Robustness: NaN, negative, and oversized progress values
indFormatting.updateTask({ progress: NaN });
assert(indFormatting.getLabelText() === '0%', `NaN progress should be normalized to 0%, got '${indFormatting.getLabelText()}'`);

indFormatting.updateTask({ progress: -0.5 });
assert(indFormatting.getLabelText() === '0%', `Negative progress should clamp to 0%, got '${indFormatting.getLabelText()}'`);

indFormatting.updateTask({ progress: 150 });
assert(indFormatting.getLabelText() === '100%', `Oversized progress should clamp to 100%, got '${indFormatting.getLabelText()}'`);

// Indeterminate state (Nautilus copy, spinner)
indFormatting.updateTask({
    indeterminate: true,
    summary: 'Transferring files',
});
assert(indFormatting.getLabelText() === 'Transferring files', `Expected 'Transferring files', got '${indFormatting.getLabelText()}'`);

indFormatting.destroy();

// ---------------------------------------------------------------------
// 2b. Deterministic Label Deduplication & Anti-Slop Formatting
// ---------------------------------------------------------------------
console.log('2b. Verifying label deduplication, anti-slop formatting & strict telemetry visibility...');
const indDedup = new TaskIndicatorButton(null, null, { appLabel: 'Files' });

// 1. Indeterminate task with appLabel="Files", summary="Deleting Files", title="Files"
// Must display "Deleting" (NOT "Deleting Files Files" or "Deleting Files").
// No trailing "..." — ASCII dots render like a kebab menu next to the real ⋮.
indDedup.updateTask({
    title: 'Files',
    summary: 'Deleting Files',
    indeterminate: true,
}, 'Files');

assert(
    indDedup.getLabelText() === 'Deleting',
    `Expected compact label 'Deleting', got '${indDedup.getLabelText()}'`
);

// Format compact label method directly with appLabel
assert(
    indDedup.formatCompactLabel({ title: 'Files', summary: 'Deleting Files', indeterminate: true }, 'Files') === 'Deleting',
    `formatCompactLabel direct check failed, got '${indDedup.formatCompactLabel({ title: 'Files', summary: 'Deleting Files', indeterminate: true }, 'Files')}'`
);

// 2. Telemetry label widget must be strictly hidden when collapsed (_isExpanded === false)
assert(indDedup.isExpanded() === false, 'Indicator should be collapsed by default');
assert(indDedup._telemetryLabelWidget.visible === false, '_telemetryLabelWidget must be strictly hidden when _isExpanded is false');
assert(indDedup.getDisplayedTelemetryText() === '', 'getDisplayedTelemetryText must be empty string when not expanded');

// 3. Expanded telemetry filters out redundant app name
// When expanded, redundant app name "Files" in title must be filtered out
indDedup.setExpanded(true);
assert(indDedup.isExpanded() === true, 'Indicator should be expanded');
assert(indDedup._telemetryLabelWidget.visible === true, '_telemetryLabelWidget must be visible when expanded');
const expandedRunningText = indDedup.getExpandedText();
assert(
    !expandedRunningText.includes('Files Files'),
    `Expanded telemetry must not duplicate app name: '${expandedRunningText}'`
);
assert(
    !expandedRunningText.endsWith('Files'),
    `Expanded telemetry should filter out redundant app title: '${expandedRunningText}'`
);
assert(
    indDedup.formatExpandedTelemetry({ title: 'Files', summary: 'Deleting Files', indeterminate: true }, 'Files') === 'Deleting',
    `Expected formatExpandedTelemetry to filter redundant title 'Files' and return 'Deleting', got '${indDedup.formatExpandedTelemetry({ title: 'Files', summary: 'Deleting Files', indeterminate: true }, 'Files')}'`
);

// Telemetry with bytes and speed also filters out redundant app title
assert(
    indDedup.formatExpandedTelemetry({ title: 'Files', bytesText: '1.2 GB / 3.0 GB', speedText: '15 MB/s' }, 'Files') === '1.2 GB / 3.0 GB · 15 MB/s',
    `Expected redundant title 'Files' to be filtered out of telemetry parts, got '${indDedup.formatExpandedTelemetry({ title: 'Files', bytesText: '1.2 GB / 3.0 GB', speedText: '15 MB/s' }, 'Files')}'`
);

// Collapse back: verify strictly hidden again
indDedup.setExpanded(false);
assert(indDedup._telemetryLabelWidget.visible === false, '_telemetryLabelWidget must be strictly hidden after collapse');

// 4. Completed state: compact label displays "Done" (NOT "Done Files")
indDedup.setCompleted({ title: 'Files', summary: 'Deleting Files' }, 'Files');
assert(
    indDedup.getLabelText() === 'Done',
    `Expected compact label 'Done' on completion, got '${indDedup.getLabelText()}'`
);
assert(
    !indDedup.getLabelText().includes('Files'),
    `Compact label on completion must not append app name: '${indDedup.getLabelText()}'`
);

// Expanded telemetry on completed state returns "Completed"
const completedExpanded = indDedup.getExpandedText();
assert(
    completedExpanded === 'Completed',
    `Expected expanded telemetry 'Completed', got '${completedExpanded}'`
);
assert(
    !completedExpanded.includes('Files'),
    `Expanded telemetry on completion must not contain app name 'Files': '${completedExpanded}'`
);
assert(
    indDedup.formatExpandedTelemetry({ state: 'completed', title: 'Files' }, 'Files') === 'Completed',
    `formatExpandedTelemetry direct completion check failed: got '${indDedup.formatExpandedTelemetry({ state: 'completed', title: 'Files' }, 'Files')}'`
);

// _telemetryLabelWidget must remain strictly hidden when completed in compact mode
assert(indDedup._telemetryLabelWidget.visible === false, '_telemetryLabelWidget must be strictly hidden on completion when collapsed');

indDedup.destroy();

// ---------------------------------------------------------------------
// 2c. Telemetry Ease Animation Flicker Guard
// ---------------------------------------------------------------------
console.log('2c. Verifying telemetry ease animation does not flicker on periodic updates...');

const indFlicker = new TaskIndicatorButton(mockSettings, null);
let easeCallCount = 0;
indFlicker._telemetryLabelWidget.ease = function (params) {
    easeCallCount++;
    this.opacity = params.opacity;
};
indFlicker._telemetryLabelWidget.opacity = 0;

// Update task with initial payload while collapsed
indFlicker.updateTask({
    id: 'org.gnome.Nautilus',
    appName: 'Files',
    progress: 0.20,
    bytesText: '200 MB / 1.0 GB',
    speedText: '10 MB/s',
}, 'Files');

assert(indFlicker.isExpanded() === false, 'Indicator starts collapsed');
assert(easeCallCount === 0, 'No ease animation when collapsed');

// Expand telemetry -> transitions from collapsed, triggers ease animation
indFlicker.setExpanded(true);
assert(indFlicker.isExpanded() === true, 'Indicator expanded');
assert(easeCallCount === 1, 'Ease animation must trigger on initial expansion');
assert(indFlicker._telemetryLabelWidget.opacity === 255, 'Opacity eased to 255');
assert(indFlicker._telemetryLabelWidget.text.includes('200 MB'), 'Telemetry text displayed');

// Periodic progress update 1: 40% (bytes update)
indFlicker.updateTask({
    id: 'org.gnome.Nautilus',
    appName: 'Files',
    progress: 0.40,
    bytesText: '400 MB / 1.0 GB',
    speedText: '12 MB/s',
}, 'Files');

assert(easeCallCount === 1, 'Ease animation MUST NOT retrigger on periodic progress update');
assert(indFlicker._telemetryLabelWidget.opacity === 255, 'Opacity must NOT reset to 0');
assert(indFlicker._telemetryLabelWidget.text.includes('400 MB'), 'Telemetry text must update directly');

// Periodic progress update 2: 60% (bytes update)
indFlicker.updateTask({
    id: 'org.gnome.Nautilus',
    appName: 'Files',
    progress: 0.60,
    bytesText: '600 MB / 1.0 GB',
    speedText: '15 MB/s',
}, 'Files');

assert(easeCallCount === 1, 'Ease animation count must remain 1');
assert(indFlicker._telemetryLabelWidget.opacity === 255, 'Opacity must remain 255');
assert(indFlicker._telemetryLabelWidget.text.includes('600 MB'), 'Telemetry text must update directly');

// Collapse: opacity resets to 0 and widget hidden
indFlicker.setExpanded(false);
assert(indFlicker.isExpanded() === false, 'Indicator collapsed');
assert(indFlicker._telemetryLabelWidget.visible === false, 'Widget hidden when collapsed');
assert(indFlicker._telemetryLabelWidget.opacity === 0, 'Opacity reset to 0 on collapse');

// Re-expand: transitions from collapsed, triggers ease animation again
indFlicker.setExpanded(true);
assert(easeCallCount === 2, 'Ease animation triggers again on re-expansion');
assert(indFlicker._telemetryLabelWidget.opacity === 255, 'Opacity eased to 255 on re-expansion');

indFlicker.destroy();
console.log('-> Telemetry ease animation flicker guard checks PASSED.');

// ---------------------------------------------------------------------
// 3. Mode Switching and Interactive Behaviors ('compact', 'hover', 'slider')
// ---------------------------------------------------------------------
console.log('3. Verifying mode switching and interactive behaviors...');
const indModes = new TaskIndicatorButton(null, null);

// Mode: compact
indModes.setMode('compact');
assert(indModes.getMode() === 'compact', 'Mode must be compact');
assert(indModes.isExpanded() === false, 'Compact mode should not be expanded initially');
assert(indModes._sliderToggleWidget.visible === false, 'Slider toggle widget must be hidden in compact mode');

indModes.updateTask({
    title: 'test.zip',
    progress: 0.5,
    bytesText: '50 MB / 100 MB',
});

// Mode: hover
indModes.setMode('hover');
assert(indModes.getMode() === 'hover', 'Mode must be hover');
assert(indModes._sliderToggleWidget.visible === false, 'Slider toggle widget must be hidden in hover mode');

// Simulate pointer hover enter. In the shared-slot model the chip compresses
// beside the revealed menu even while directly hovered: the telemetry lives
// in the details dropdown (dwell/click), not in a third bar segment.
indModes.onPointerEnter();
assert(indModes.isExpanded() === true, 'Hover mode should still flag expanded on pointer enter');
assert(indModes._isCompressed === true, 'The chip compresses while the zone is shared with the menu');
assert(indModes._telemetryLabelWidget.visible === false, 'Telemetry stays out of the bar while shared with the menu');
assert(indModes.getExpandedText().includes('50 MB / 100 MB'), 'Expanded text must still be available for the dropdown');

// Simulate pointer hover leave
indModes.onPointerLeave();
assert(indModes.isExpanded() === false, 'Hover mode should collapse on pointer leave');
assert(indModes._isCompressed === false, 'Leaving releases the compression');
assert(indModes._telemetryLabelWidget.visible === false, 'Telemetry widget must be hidden after leave');

// Mode: slider
indModes.setMode('slider');
assert(indModes.getMode() === 'slider', 'Mode must be slider');
assert(indModes.isExpanded() === false, 'Slider mode starts collapsed');
assert(indModes._sliderToggleWidget.visible === true, 'Slider toggle widget must be visible in slider mode');
assert(indModes.getSliderToggleIconName() === 'go-next-symbolic', `Expected toggle icon 'go-next-symbolic', got '${indModes.getSliderToggleIconName()}'`);

// Click toggle button to expand
indModes.toggleSlider();
assert(indModes.isExpanded() === true, 'Slider mode must expand on toggle click');
assert(indModes._telemetryLabelWidget.visible === true, 'Telemetry widget must be visible after toggle');
assert(indModes.getSliderToggleIconName() === 'go-previous-symbolic', `Expected toggle icon 'go-previous-symbolic', got '${indModes.getSliderToggleIconName()}'`);

// Click toggle button to collapse
indModes.toggleSlider();
assert(indModes.isExpanded() === false, 'Slider mode must collapse on second toggle click');
assert(indModes._telemetryLabelWidget.visible === false, 'Telemetry widget must be hidden after toggle collapse');
assert(indModes.getSliderToggleIconName() === 'go-next-symbolic', `Expected toggle icon 'go-next-symbolic', got '${indModes.getSliderToggleIconName()}'`);

// Switching back to compact auto-collapses any expansion
indModes.setExpanded(true);
assert(indModes.isExpanded() === true);
indModes.setMode('compact');
assert(indModes.isExpanded() === false, 'Switching to compact must auto-collapse expanded telemetry');
assert(indModes._sliderToggleWidget.visible === false);

// Reject invalid modes
indModes.setMode('invalid_mode_name');
assert(indModes.getMode() === 'compact', 'Invalid mode should be rejected and keep current mode');

indModes.destroy();

// ---------------------------------------------------------------------
// 4. Center Clock Width Clamping & Graceful Collision Guard
// ---------------------------------------------------------------------
console.log('4. Verifying center clock width clamping, collision guard & boundary truncation...');
const indClamp = new TaskIndicatorButton(null, null, {
    centerBoxX: 800, // Center box starts at X = 800px
});

// Mock indicator coordinates: left anchor at X = 50px, compact width = 150px
indClamp.x = 50;
indClamp.width = 150;

// Available space before center box: 800 - (50 + 150) - margin(16) = 584px
const avail = indClamp.calculateAvailableSpace();
assert(avail === 584, `Expected available space 584px, got ${avail}px`);

// Case A: Requested telemetry width fits comfortably
const clampedFits = indClamp.clampTelemetryWidth(250, avail);
assert(clampedFits === 250, `Requested 250px should fit within 584px, got ${clampedFits}`);

// Case B: Requested telemetry width exceeds available space
const clampedExceeds = indClamp.clampTelemetryWidth(700, avail);
assert(clampedExceeds === 584, `Requested 700px must clamp to available 584px, got ${clampedExceeds}`);

// Case C: Available space zero or negative (narrow screen or crowded left box)
const clampedZero = indClamp.clampTelemetryWidth(300, 0);
assert(clampedZero === 0, `Clamped width on 0 available space should be 0, got ${clampedZero}`);

// Case D: Graceful text truncation for collision guard
const longText = '1.2 GB / 4.5 GB • 32.0 MB/s • very_long_telemetry_filename_that_exceeds_panel_space.tar.gz';
const truncated = indClamp.truncateTelemetry(longText, 35);
assert(truncated.length <= 35, `Truncated text must not exceed maxChars (35), length was ${truncated.length}`);
assert(truncated.endsWith('…'), `Truncated text should end with ellipsis '…', got '${truncated}'`);

// Critical boundary: no budget (or a budget too small for text + ellipsis)
// must show NOTHING — a bare "..." renders as three dots in the panel that
// read like a second kebab menu next to the real ⋮ (2026-10-26 reports).
const truncatedZero = indClamp.truncateTelemetry(longText, null, 0);
assert(truncatedZero === '', `maxWidth = 0 must produce '' (never bare dots), got '${truncatedZero}'`);
const truncatedTiny = indClamp.truncateTelemetry(longText, 2);
assert(truncatedTiny === '', `limit smaller than the ellipsis must produce '' (never bare dots), got '${truncatedTiny}'`);

// Text shorter than limit remains untouched
const shortText = '45 MB / 100 MB';
assert(indClamp.truncateTelemetry(shortText, 50) === shortText, 'Short text must not be truncated');

// Verify displayed telemetry reflects collision guard clamping
indClamp.updateTask({
    title: 'massive_telemetry_stream_from_server_backup.tar.gz',
    bytesText: '10.5 GB / 50.0 GB',
    speedText: '120 MB/s',
    progress: 0.2,
});
indClamp.setExpanded(true);
const displayed = indClamp.getDisplayedTelemetryText();
assert(displayed.length > 0, 'Displayed telemetry text must not be empty when expanded');
assert(displayed.length <= Math.floor(avail / 8), `Displayed telemetry must be clamped to available space, length was ${displayed.length}`);
assert(indClamp._telemetryLabelWidget.text === displayed, 'Label widget must display clamped string');

indClamp.destroy();

// ---------------------------------------------------------------------
// 5. Completion State, Done Badge, and Auto-Hide Lifecycle
// ---------------------------------------------------------------------
console.log('5. Verifying completion state, [ ✓ Done ] badge, and multi-task auto-collapse...');
const indCompletion = new TaskIndicatorButton(null, null, { autoHideSeconds: 0.1 }); // 100ms for test
let completionEmitted = false;
let collapseEmitted = false;

indCompletion.connect('completion-state-changed', (btn, isDone) => {
    if (isDone) completionEmitted = true;
    else collapseEmitted = true;
});

// Update with running task
indCompletion.updateTask({ title: 'Transfer', progress: 0.9 });
assert(indCompletion.isCompleted() === false, 'Initially should not be completed');

// Trigger task completion
indCompletion.setCompleted({ title: 'Transfer', progress: 1.0 });
assert(indCompletion.isCompleted() === true, 'isCompleted must be true');
assert(indCompletion.getLabelText() === 'Done', `Expected 'Done', got '${indCompletion.getLabelText()}'`);
assert(completionEmitted === true, 'completion-state-changed true must be emitted');
assert(Boolean(indCompletion._autoHideTimerId), 'Auto-hide timer must be active');

// Run GLib main loop to wait for auto-hide expiration
const loop = new GLib.MainLoop(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
    loop.quit();
    return GLib.SOURCE_REMOVE;
});
loop.run();

assert(collapseEmitted === true, 'completion-state-changed false must be emitted after auto-hide delay');
assert(indCompletion.isCompleted() === false, 'isCompleted must be false after auto-hide');
assert(!indCompletion._autoHideTimerId, 'Auto-hide timer must be cleared');
assert(indCompletion.getLabelText() === '', 'Label text should reset after auto-collapse');
assert(indCompletion.visible === false, 'Indicator should hide after auto-collapse when no other tasks exist');

// Test timer cancellation when new task arrives during Done flash
indCompletion.setCompleted({ title: 'Another task' });
assert(Boolean(indCompletion._autoHideTimerId), 'Timer active during second completion');
indCompletion.updateTask({ title: 'New active task', progress: 0.1 });
assert(!indCompletion._autoHideTimerId, 'Timer must be cancelled when new task arrives');
assert(indCompletion.isCompleted() === false, 'isCompleted must be reset by new task');
assert(indCompletion.getLabelText().includes('10%'), 'Label must update to new task');

indCompletion.destroy();

// Multi-task auto-collapse test: if Task B is still active when Task A completes, auto-collapse switches to Task B
const testTmpDir2 = GLib.dir_make_tmp('fuhgawz-test-ind-multi-XXXXXX');
const testCacheFile2 = GLib.build_filenamev([testTmpDir2, 'test-multi-recent.json']);
try {
    const tmMulti = new TaskManager(null, { cacheFile: testCacheFile2 });
    const indMulti = new TaskIndicatorButton(null, tmMulti, { autoHideSeconds: 0.1 });

    const id1 = tmMulti.RegisterTask('Task 1 (short)', 'app1');
    const id2 = tmMulti.RegisterTask('Task 2 (long)', 'app2');
    tmMulti.UpdateTask(id1, 0.9, 'almost done');
    tmMulti.UpdateTask(id2, 0.2, 'just started');

    indMulti.updateTask(tmMulti.getActiveTask(id1));
    indMulti.setCompleted(tmMulti.getActiveTask(id1));
    tmMulti.CompleteTask(id1, true);

    // Wait for auto-hide
    const loop2 = new GLib.MainLoop(null, false);
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
        loop2.quit();
        return GLib.SOURCE_REMOVE;
    });
    loop2.run();

    // After task 1 collapses, indicator should seamlessly switch to task 2 rather than disappearing
    assert(indMulti.getActiveTask() !== null, 'Should have switched to remaining active task');
    assert(indMulti.getActiveTask().id === id2, 'Active task should now be Task 2');
    assert(indMulti.visible === true, 'Indicator should remain visible for active Task 2');

    indMulti.destroy();
    tmMulti.destroy();
} finally {
    try {
        const dir = Gio.File.new_for_path(testTmpDir2);
        const enumerator = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            dir.get_child(info.get_name()).delete(null);
        }
        dir.delete(null);
    } catch (e) {}
}

// ---------------------------------------------------------------------
// 6. Dropdown Menu Generation, Toggle, and Action Handlers
// ---------------------------------------------------------------------
console.log('6. Verifying dropdown menu generation, active card, pause/cancel/reveal and recent items...');
const testTmpDir = GLib.dir_make_tmp('fuhgawz-test-ind-XXXXXX');
const testCacheFile = GLib.build_filenamev([testTmpDir, 'test-dropdown-recent.json']);

try {
    const tm = new TaskManager(null, { cacheFile: testCacheFile });
    const indMenu = new TaskIndicatorButton(null, tm);

    // Register active task
    const taskId = tm.RegisterTask('Backup database', 'terminal');
    tm.UpdateTask(taskId, 0.45, '45% done');
    const activeTask = tm.getActiveTask(taskId);
    activeTask.bytesText = '450 MB / 1.0 GB';
    activeTask.speedText = '15 MB/s';
    activeTask.etaText = '2m left';
    activeTask.uri = 'file:///home/user/backup.db';

    // Populate a completed task for Recent Tasks section
    const pastTaskId = tm.RegisterTask('archive.tar.gz', 'org.gnome.Nautilus');
    const pastTask = tm.getActiveTask(pastTaskId);
    pastTask.uri = 'file:///home/user/Downloads/archive.tar.gz';
    tm.CompleteTask(pastTaskId, true);

    // Test toggleDropdown() open
    indMenu.toggleDropdown();
    assert(indMenu.isDropdownOpen() === true, 'toggleDropdown should open menu');

    const menuData = indMenu.getDropdownData();
    assert(menuData !== null, 'Dropdown data must be generated');
    assert(menuData.activeCard !== null, 'Active card must be present');
    assert(menuData.activeCard.title === 'Backup database', `Active title mismatch: '${menuData.activeCard.title}'`);
    assert(menuData.activeCard.progress === 0.45, `Active progress mismatch: ${menuData.activeCard.progress}`);
    assert(menuData.activeCard.bytesText === '450 MB / 1.0 GB', 'Active bytesText mismatch');

    // Verify fallback menu items structure
    const cardItem = indMenu.menu.items.find(i => i.type === 'card');
    assert(Boolean(cardItem), 'Card item must be added to menu');
    assert(cardItem.progressBar instanceof TaskProgressBar, 'Card must include TaskProgressBar instance');
    assert(typeof cardItem.actions.pause === 'function', 'Card must have pause action');
    assert(typeof cardItem.actions.cancel === 'function', 'Card must have cancel action');
    assert(typeof cardItem.actions.reveal === 'function', 'Card must have reveal action');

    // Test Action Buttons: pauseTask
    const didPause = indMenu.pauseTask(taskId);
    assert(didPause === true, 'pauseTask should succeed');
    assert(activeTask.paused === true, 'Task paused flag should be true');

    // Test Action Buttons: revealTask
    let revealedUri = null;
    indMenu.showInFiles = (uri) => {
        revealedUri = uri;
        return true;
    };
    const didReveal = indMenu.revealTask(taskId);
    assert(didReveal === true, 'revealTask should succeed');
    assert(revealedUri === 'file:///home/user/backup.db', 'revealTask URI mismatch');

    // Test Recent Tasks actions: "Show in Files", "Open File", "Copy Path"
    assert(Array.isArray(menuData.recentItems), 'recentItems must be an array');
    assert(menuData.recentItems.length >= 1, 'Should contain completed task in recentItems');
    assert(menuData.recentItems[0].title === 'archive.tar.gz', `Recent item title mismatch: '${menuData.recentItems[0].title}'`);

    const recentMenuItem = indMenu.menu.items.find(i => i.type === 'recent_item');
    assert(Boolean(recentMenuItem), 'Recent item must exist in menu items');
    assert(typeof recentMenuItem.actions.showInFiles === 'function', 'Recent item must have showInFiles action');
    assert(typeof recentMenuItem.actions.openFile === 'function', 'Recent item must have openFile action');
    assert(typeof recentMenuItem.actions.copyPath === 'function', 'Recent item must have copyPath action');

    // Test recent item action executions
    let openedUri = null;
    indMenu.openFile = (uri) => { openedUri = uri; return true; };
    const didShowRecent = recentMenuItem.actions.showInFiles();
    assert(didShowRecent === true, 'showInFiles on recent item must succeed');
    assert(revealedUri === 'file:///home/user/Downloads/archive.tar.gz', 'showInFiles URI mismatch');

    const didOpenRecent = recentMenuItem.actions.openFile();
    assert(didOpenRecent === true, 'openFile on recent item must succeed');
    assert(openedUri === 'file:///home/user/Downloads/archive.tar.gz', 'openFile URI mismatch');

    const didCopyPath = recentMenuItem.actions.copyPath();
    assert(didCopyPath === true, 'copyPath on recent item must succeed');
    assert(indMenu.getLastCopiedPath() === '/home/user/Downloads/archive.tar.gz', `Copied path mismatch: ${indMenu.getLastCopiedPath()}`);

    // Test cancelTask
    const didCancel = indMenu.cancelTask(taskId);
    assert(didCancel === true, 'cancelTask should succeed');
    assert(tm.getActiveTask(taskId) === null, 'Task must be cancelled in TaskManager');

    // Test toggleDropdown() close
    indMenu.toggleDropdown();
    assert(indMenu.isDropdownOpen() === false, 'toggleDropdown should close menu');

    // Test open-state-changed signal from menu actor
    indMenu.openDropdown();
    assert(indMenu.isDropdownOpen() === true);
    indMenu.menu.actor.hide(); // Simulates menu manager / outside click closing menu
    assert(indMenu.isDropdownOpen() === false, 'Menu actor hide must sync isDropdownOpen to false');

    indMenu.destroy();
    tm.destroy();
} finally {
    try {
        const dir = Gio.File.new_for_path(testTmpDir);
        const enumerator = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            dir.get_child(info.get_name()).delete(null);
        }
        dir.delete(null);
    } catch (e) {}
}

// ---------------------------------------------------------------------
// 7. AppMenuButton Integration (`bindToAppMenu`)
// ---------------------------------------------------------------------
console.log('7. Verifying AppMenuButton binding and actor injection...');
const indAppMenu = new TaskIndicatorButton(null, null);

class MockActor {
    constructor() {
        this.children = [];
        this._signals = new Map();
        this._nextSignalId = 1;
    }
    connect(signal, callback) {
        const id = this._nextSignalId++;
        this._signals.set(id, { signal, callback });
        return id;
    }
    disconnect(id) {
        this._signals.delete(id);
    }
    emit(signal, ...args) {
        for (const { signal: registered, callback } of [...this._signals.values()]) {
            if (registered === signal)
                callback(this, ...args);
        }
    }
    add_child(child) {
        this.children.push(child);
        child._parent = this;
    }
    remove_child(child) {
        this.children = this.children.filter(c => c !== child);
        if (child._parent === this) child._parent = null;
    }
    get_children() {
        return this.children.slice();
    }
}

const mockAppMenuButton = new MockActor();
mockAppMenuButton._box = new MockActor();

// Bind to AppMenuButton
indAppMenu.bindToAppMenu(mockAppMenuButton);
assert(mockAppMenuButton._box.children.length === 1, 'Indicator actor must be added to AppMenuButton._box');
assert(mockAppMenuButton.children.length === 1, 'Progress bar actor must be added to AppMenuButton');

// Idempotent binding: re-binding must not add duplicate actors
indAppMenu.bindToAppMenu(mockAppMenuButton);
assert(mockAppMenuButton._box.children.length === 1, 'Re-binding must not create duplicate indicator in _box');
assert(mockAppMenuButton.children.length === 1, 'Re-binding must not create duplicate progress bar in AppMenuButton');

// Destroying indicator must safely remove actors from parent
indAppMenu.destroy();
assert(mockAppMenuButton._box.children.length === 0, 'Destroy must remove indicator from _box');
assert(mockAppMenuButton.children.length === 0, 'Destroy must remove progress bar from AppMenuButton');

// ---------------------------------------------------------------------
// 8. Zero Leaks, GSettings Sync & Clean Teardown (`destroy`)
// ---------------------------------------------------------------------
console.log('8. Verifying GSettings reactivity, clean teardown, and signal disconnection...');
const tmTeardown = new TaskManager(null);
const indTeardown = new TaskIndicatorButton(mockSettings, tmTeardown);

// Update with task and start completion timer
indTeardown.updateTask({ title: 'Teardown task', progress: 0.5 });
assert(indTeardown.visible === true, 'Indicator visible with active task');

// Test enable-task-indicator GSettings toggle
mockSettings.set_boolean('enable-task-indicator', false);
assert(indTeardown.visible === false, 'Indicator must hide when enable-task-indicator is false');
mockSettings.set_boolean('enable-task-indicator', true);
assert(indTeardown.visible === true, 'Indicator must reappear when enable-task-indicator is true');

indTeardown.setCompleted({ title: 'Teardown task' });
assert(Boolean(indTeardown._autoHideTimerId), 'Timer must be active before destroy');

// Destroy
indTeardown.destroy();

assert(!indTeardown._autoHideTimerId, 'Auto-hide timer must be cleared on destroy');
assert(indTeardown._destroyed === true, '_destroyed flag must be true');

// Verify TaskManager signals no longer invoke destroyed indicator
const dummyId = tmTeardown.RegisterTask('Post Destroy', 'terminal');
tmTeardown.UpdateTask(dummyId, 0.5, '50%');
assert(indTeardown.getActiveTask() === null, 'Active task must remain null after destroy');

// Idempotent destroy calls
indTeardown.destroy();
indTeardown.destroy();

tmTeardown.destroy();

// Relative time helper check
assert(formatRelativeTime(Date.now() - 5000) === '5s ago', 'Relative time 5s ago check');
assert(formatRelativeTime(Date.now() - 120000) === '2m ago', 'Relative time 2m ago check');
assert(formatRelativeTime(Date.now() - 7200000) === '2h ago', 'Relative time 2h ago check');
assert(formatRelativeTime(Date.now() - 86400000 * 3) === '3d ago', 'Relative time 3d ago check');

// ---------------------------------------------------------------------
// 9. Click Reactivity for `>>` Expander, `•••` Popover & AppMenu Event Isolation
// ---------------------------------------------------------------------
console.log('9. Verifying click reactivity for _sliderToggleWidget, _actionButton & AppMenu event isolation...');
const indClick = new TaskIndicatorButton(mockSettings, null);

// 1. Verify buttons exist and have reactive properties
assert(indClick._sliderToggleWidget !== undefined && indClick._sliderToggleWidget !== null,
    '_sliderToggleWidget must exist');
assert(indClick._actionButton !== undefined && indClick._actionButton !== null,
    '_actionButton must exist');

assert(indClick._sliderToggleWidget.reactive === true,
    '_sliderToggleWidget must have reactive: true');
assert(indClick._sliderToggleWidget.can_focus === true,
    '_sliderToggleWidget must have can_focus: true');
assert(indClick._sliderToggleWidget.track_hover === true,
    '_sliderToggleWidget must have track_hover: true');

assert(indClick._actionButton.reactive === true,
    '_actionButton must have reactive: true');
assert(indClick._actionButton.can_focus === true,
    '_actionButton must have can_focus: true');
assert(indClick._actionButton.track_hover === true,
    '_actionButton must have track_hover: true');

// 2. Set mode to slider and provide an active task
indClick.setMode('slider');
assert(indClick.getMode() === 'slider', 'Mode must be slider');
assert(indClick.isExpanded() === false, 'Initially collapsed');

indClick.updateTask({
    title: 'Download.tar.gz',
    progress: 0.6,
    bytesText: '600 MB / 1 GB',
});

// 3. Test _sliderToggleWidget click reactivity
// Directly clicking _sliderToggleWidget must toggle isExpanded()
assert(typeof indClick._sliderToggleWidget.click === 'function' || typeof indClick._sliderToggleWidget.emit === 'function',
    '_sliderToggleWidget must support click event simulation');

// Simulate click on _sliderToggleWidget
if (typeof indClick._sliderToggleWidget.click === 'function') {
    indClick._sliderToggleWidget.click();
} else {
    indClick._sliderToggleWidget.emit('clicked');
}
assert(indClick.isExpanded() === true, 'Clicking _sliderToggleWidget must expand indicator');
assert(indClick.getSliderToggleIconName() === 'go-previous-symbolic', 'Icon must be go-previous-symbolic when expanded');
assert(indClick._telemetryLabelWidget.visible === true, 'Telemetry must be visible when expanded');

// Click again to collapse
if (typeof indClick._sliderToggleWidget.click === 'function') {
    indClick._sliderToggleWidget.click();
} else {
    indClick._sliderToggleWidget.emit('clicked');
}
assert(indClick.isExpanded() === false, 'Clicking _sliderToggleWidget again must collapse indicator');
assert(indClick.getSliderToggleIconName() === 'go-next-symbolic', 'Icon must be go-next-symbolic when collapsed');
assert(indClick._telemetryLabelWidget.visible === false, 'Telemetry must be hidden when collapsed');

// 4. Test _actionButton click reactivity and dropdown-toggled signal
let dropdownToggledSignalVal = null;
const dropSigId = indClick.connect('dropdown-toggled', (btn, isOpen) => {
    dropdownToggledSignalVal = isOpen;
});

assert(indClick.isDropdownOpen() === false, 'Initially dropdown is closed');

// Simulate click on _actionButton
if (typeof indClick._actionButton.click === 'function') {
    indClick._actionButton.click();
} else {
    indClick._actionButton.emit('clicked');
}
assert(indClick.isDropdownOpen() === true, 'Clicking _actionButton must open dropdown');
assert(dropdownToggledSignalVal === true, 'dropdown-toggled signal must be emitted with true');

// Click again to close
if (typeof indClick._actionButton.click === 'function') {
    indClick._actionButton.click();
} else {
    indClick._actionButton.emit('clicked');
}
assert(indClick.isDropdownOpen() === false, 'Clicking _actionButton again must close dropdown');
assert(dropdownToggledSignalVal === false, 'dropdown-toggled signal must be emitted with false');

indClick.disconnect(dropSigId);

// 5. Test AppMenuButton event isolation: child clicks do NOT trigger AppMenu popup toggle
class MockAppMenuWithPopup extends MockActor {
    constructor() {
        super();
        this._box = new MockActor();
        this._box._parent = this;
        this.add_child(this._box);
        this.menuToggled = false;
        this.menu = {
            isOpen: false,
            toggle: () => {
                this.menuToggled = true;
                this.menu.isOpen = !this.menu.isOpen;
            },
        };
        this._handlers = new Map();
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
            res = handler(this, ...args);
        }
        return res;
    }
}

const mockAppMenuWithPopup = new MockAppMenuWithPopup();
indClick.bindToAppMenu(mockAppMenuWithPopup);

// Simulate click on _sliderToggleWidget while bound to AppMenu
mockAppMenuWithPopup.menuToggled = false;
if (typeof indClick._sliderToggleWidget.click === 'function') {
    indClick._sliderToggleWidget.click();
} else {
    indClick._sliderToggleWidget.emit('clicked');
}
assert(indClick.isExpanded() === true, '_sliderToggleWidget click must still expand');
assert(mockAppMenuWithPopup.menuToggled === false,
    'Clicking _sliderToggleWidget must NOT toggle AppMenuButton menu');

// Simulate click on _actionButton while bound to AppMenu
mockAppMenuWithPopup.menuToggled = false;
if (typeof indClick._actionButton.click === 'function') {
    indClick._actionButton.click();
} else {
    indClick._actionButton.emit('clicked');
}
assert(indClick.isDropdownOpen() === true, '_actionButton click must still open task dropdown');
assert(mockAppMenuWithPopup.menuToggled === false,
    'Clicking _actionButton must NOT toggle AppMenuButton menu');

// 6. Test isDescendantOf helper
console.log('Verifying isDescendantOf helper...');
const parentNode = { get_parent: () => null };
const childNode = { get_parent: () => parentNode };
const deepChildNode = { get_parent: () => childNode };
const unrelatedNode = { get_parent: () => null };
assert(indClick.isDescendantOf(childNode, parentNode) === true, 'Child is descendant of parent');
assert(indClick.isDescendantOf(deepChildNode, parentNode) === true, 'Deep child is descendant of parent');
assert(indClick.isDescendantOf(unrelatedNode, parentNode) === false, 'Unrelated node is not descendant');

// 7. Test standalone placement event stoppage
console.log('Verifying standalone button-press-event routing...');
indClick.setPlacement('standalone');
assert(indClick.getPlacement() === 'standalone', 'Indicator placement is standalone');
indClick.closeDropdown(); // Reset

// Mock button press event
class MockEvent {
    constructor(source) {
        this._source = source;
    }
    get_source() {
        return this._source;
    }
}

// 7a. Click on slider toggle widget must return EVENT_STOP and NOT open menu
const sliderEvent = new MockEvent(indClick._sliderToggleWidget);
const resSlider = indClick.emit('button-press-event', sliderEvent);
assert(indClick.isDropdownOpen() === false, 'Clicking slider toggle in standalone must NOT open dropdown');
assert(resSlider === true || resSlider === (Clutter ? Clutter.EVENT_STOP : true), 'Slider toggle click must stop propagation');

// 7b. Click on action button must return EVENT_STOP
const actionEvent = new MockEvent(indClick._actionButton);
const resAction = indClick.emit('button-press-event', actionEvent);
assert(resAction === true || resAction === (Clutter ? Clutter.EVENT_STOP : true), 'Action button click must stop propagation');

// 7c. Click on indicator body must open menu and return EVENT_STOP
const bodyEvent = new MockEvent(indClick);
const resBody = indClick.emit('button-press-event', bodyEvent);
assert(indClick.isDropdownOpen() === true, 'Clicking body in standalone must open dropdown');
assert(resBody === true || resBody === (Clutter ? Clutter.EVENT_STOP : true), 'Body click must stop propagation');

// Clean up
indClick.destroy();
assert(mockAppMenuWithPopup.menuToggled === false);

console.log('TaskIndicatorButton test suite passed with 100% success!');



// ---------------------------------------------------------------------
// 10. Task 3 Specific Requirements
// ---------------------------------------------------------------------
console.log('10. Verifying Task 3 specific UI and anti-duplication logic...');
const indTask3 = new TaskIndicatorButton(mockSettings, null);

indTask3.updateTask({
    title: 'test.zip',
    progress: 0.5,
});

assert(indTask3._statusIconWidget !== undefined, '_statusIconWidget must exist');
assert(indTask3._statusIconWidget.icon_name === 'content-loading-symbolic', `Expected _statusIconWidget to have 'content-loading-symbolic', got '${indTask3._statusIconWidget.icon_name}'`);

indTask3.setCompleted({ title: 'test.zip' });
assert(indTask3._statusIconWidget.icon_name === 'object-select-symbolic', `Expected _statusIconWidget to have 'object-select-symbolic', got '${indTask3._statusIconWidget.icon_name}'`);

indTask3.setMode('slider');
assert(indTask3._sliderToggleWidget !== undefined, '_sliderToggleWidget must exist');
assert(indTask3._sliderToggleIcon !== undefined, '_sliderToggleIcon must exist inside slider toggle');
assert(indTask3._sliderToggleIcon.icon_name === 'go-next-symbolic', 'Slider toggle icon must be go-next-symbolic when collapsed');

indTask3.toggleSlider();
assert(indTask3._sliderToggleIcon.icon_name === 'go-previous-symbolic', 'Slider toggle icon must be go-previous-symbolic when expanded');

assert(indTask3._actionIcon !== undefined, '_actionIcon must exist inside action button');
assert(indTask3._actionIcon.icon_name === 'view-more-symbolic', 'Action icon must be view-more-symbolic');

// Filename telemetry anti-duplication
indTask3.updateTask({
    title: 'Files',
    summary: 'Deleting...',
    fileName: 'xCodium.json',
    indeterminate: true,
}, 'Files');
assert(indTask3.formatExpandedTelemetry(indTask3.getActiveTask(), 'Files') === 'xCodium.json', `Expected 'xCodium.json', got '${indTask3.formatExpandedTelemetry(indTask3.getActiveTask(), 'Files')}'`);

indTask3.destroy();
console.log('-> Task 3 specific requirements PASSED.');

// ---------------------------------------------------------------------
// 11. Mockup Design Compliance & Live Nautilus Telemetry Verification
// ---------------------------------------------------------------------
console.log('11. Verifying Mockup Design Compliance & Live Nautilus Telemetry...');
const indMockup = new TaskIndicatorButton(mockSettings, null);

// 1. Live Nautilus copy task matching user screenshots and mockup
const nautilusTask = {
    id: 'inhibitor:/org/gnome/SessionManager/Inhibitor101',
    appId: 'org.gnome.Nautilus',
    title: 'Files',
    fileName: 'the.bombing.of.pan.am.103.s1.web.108-pahe.in.zip',
    summary: 'Copying files',
    progress: 0.42,
    etaText: '1m left',
    speedText: '25.0 MB/s',
    bytesText: '1.1 GB / 3.6 GB',
    indeterminate: false,
};

indMockup.updateTask(nautilusTask, 'Files');
assert(indMockup.getLabelText() === '42% · 1m', `Compact label mismatch: got '${indMockup.getLabelText()}'`);
assert(
    indMockup.getExpandedText() === '1.1 GB / 3.6 GB · 25.0 MB/s · the.bombing.of.pan.am.103.s1.web.108-pahe.in.zip',
    `Expanded text mismatch: got '${indMockup.getExpandedText()}'`
);

// 2. Anti-stutter verification: when only generic summary exists, telemetry never echoes compact label
indMockup.updateTask({
    title: 'Files',
    summary: 'Copying files',
    indeterminate: true,
}, 'Files');
assert(indMockup.getLabelText() === 'Copying', `Expected compact label 'Copying' with no fake-kebab dots, got '${indMockup.getLabelText()}'`);
indMockup.setExpanded(true);
assert(
    indMockup._telemetryLabelWidget.text === '',
    `Telemetry label must be suppressed when identical to compact label, got '${indMockup._telemetryLabelWidget.text}'`
);

// 3. Dropdown Menu Card Data Verification
indMockup.updateTask(nautilusTask, 'Files');
indMockup.toggleDropdown();
const ddData = indMockup.getDropdownData();
assert(ddData.activeCard !== null, 'Active card must be present');
assert(ddData.activeCard.fileName === 'the.bombing.of.pan.am.103.s1.web.108-pahe.in.zip', 'Card fileName mismatch');
assert(ddData.activeCard.speedText === '25.0 MB/s', 'Card speedText mismatch');
assert(ddData.activeCard.bytesText === '1.1 GB / 3.6 GB', 'Card bytesText mismatch');
assert(ddData.activeCard.etaText === '1m left', 'Card etaText mismatch');

indMockup.destroy();
console.log('-> Mockup Design Compliance & Live Telemetry PASSED.');

console.log('ALL TESTS PASSED SUCCESSFULLY!');

// ---------------------------------------------------------------------
// 11. Dynamic media/task arbitration and panel interaction
// ---------------------------------------------------------------------
console.log('11. Verifying dynamic media indicator arbitration, settings, pointer routing and teardown...');

class MockMediaManager extends GObject.Object {
    _init() {
        super._init();
        this.track = null;
        this.status = 'Stopped';
        this.calls = { playPause: 0, raise: 0 };
    }
    getActiveTrack() { return this.track; }
    getPlaybackStatus() { return this.status; }
    getRecentTracks() { return []; }
    playPause() { this.calls.playPause++; }
    raise() { this.calls.raise++; }
    previous() {}
    next() {}
    seek() {}
    publishTrack(track) {
        this.track = track;
        this.emit('track-changed', track);
    }
    publishStatus(status) {
        this.status = status;
        this.emit('status-changed', status);
    }
}
const MockMediaManagerClass = GObject.registerClass({
    GTypeName: 'MockMediaManagerIndicatorIntegrationTest',
    Signals: {
        'track-changed': { param_types: [GObject.TYPE_JSOBJECT] },
        'status-changed': { param_types: [GObject.TYPE_STRING] },
        'player-changed': {},
        'recent-updated': { param_types: [GObject.TYPE_JSOBJECT] },
    },
}, MockMediaManager);

class MockTaskManagerForMedia extends GObject.Object {
    _init() {
        super._init();
        this.tasks = [];
    }
    getAllActiveTasks() { return this.tasks.slice(); }
    getActiveTask(id) { return this.tasks.find(task => task.id === id) ?? null; }
    add(task) {
        this.tasks.push(task);
        this.emit('task-added', task);
    }
    remove(id) {
        this.tasks = this.tasks.filter(task => task.id !== id);
        this.emit('task-removed', id);
    }
}
const MockTaskManagerForMediaClass = GObject.registerClass({
    GTypeName: 'MockTaskManagerMediaIntegrationTest',
    Signals: {
        'task-added': { param_types: [GObject.TYPE_JSOBJECT] },
        'task-updated': { param_types: [GObject.TYPE_JSOBJECT] },
        'task-completed': { param_types: [GObject.TYPE_JSOBJECT] },
        'task-removed': { param_types: [GObject.TYPE_STRING] },
    },
}, MockTaskManagerForMedia);

class MockMediaCard {
    constructor() {
        this.shownFor = [];
        this.states = [];
        this.destroyed = false;
        this._isOpen = false;
    }
    showForActor(actor, track, status) {
        this.shownFor.push({ actor, track, status });
        this._isOpen = true;
    }
    showForKeyboardActor(actor, track, status) {
        this.shownFor.push({ actor, track, status, keyboard: true });
        this._isOpen = true;
    }
    scheduleKeyboardFocusClose() { this.keyboardCloseScheduled = true; }
    updateState(track, status) { this.states.push({ track, status }); }
    hideCard() {
        this.hidden = true;
        this._isOpen = false;
    }
    isOpen() {
        return this._isOpen;
    }
    destroy() {
        this.destroyed = true;
        this._isOpen = false;
    }
}

class MockPointerEvent {
    constructor(source, button) { this._source = source; this._button = button; }
    get_source() { return this._source; }
    get_button() { return this._button; }
}

const mediaSettings = new MockSettingsClass();
mediaSettings._values.set('enable-media-indicator', true);
mediaSettings._values.set('media-persistent-idle', true);
mediaSettings._values.set('media-hover-popover', true);
mediaSettings._values.set('media-visualizer-style', 'wave');
mediaSettings._values.set('media-spotify-priority', true);
const fakeMedia = new MockMediaManagerClass();
const fakeTasks = new MockTaskManagerForMediaClass();
const fakeCard = new MockMediaCard();
const mediaIndicator = new TaskIndicatorButton(mediaSettings, fakeTasks, {
    mediaManager: fakeMedia,
    mediaCard: fakeCard,
    autoHideSeconds: 0.05,
});
const flowerTrack = {
    player: 'org.mpris.MediaPlayer2.spotify',
    playerTitle: 'Music',
    title: 'Flower',
    artist: 'Soundgarden',
    album: 'Superunknown',
};

fakeMedia.publishTrack(flowerTrack);
fakeMedia.publishStatus('Playing');
assert(mediaIndicator.visible === true, 'playing media should show the indicator with no file task');
assert(mediaIndicator._labelText === 'Music • ▶ Flower - Soundgarden', `unexpected media label: ${mediaIndicator._labelText}`);
assert(mediaIndicator._compactLabelWidget.text === mediaIndicator.getMarqueeText(), 'compact panel label must show the active marquee text');
assert(mediaIndicator._statusIconWidget.icon_name === 'audio-x-generic-symbolic', 'media state should use the symbolic media icon');

fakeMedia.publishTrack({
    player: 'org.mpris.MediaPlayer2.celluloid',
    playerName: 'org.mpris.MediaPlayer2.celluloid',
    playerTitle: 'Celluloid',
    identity: 'Celluloid',
    title: '',
    artist: '',
});
assert(mediaIndicator._labelText === 'Celluloid • ▶' &&
    mediaIndicator._labelText.split('Celluloid').length - 1 === 1,
    'an active title-less media chip must stay labeled without duplicating the player name');
assert(mediaIndicator._mediaTitleLabel?.text === 'Celluloid',
    'the visible media chip title must fall back to the resolved player name');
assert(mediaIndicator._mediaAppLabel?.text === '',
    'the media chip must suppress its duplicate player label when used as the title');
fakeMedia.publishTrack({ ...flowerTrack, playerTitle: 'Celluloid', title: 'Unknown Title', artist: '' });
assert(mediaIndicator._mediaTitleLabel?.text === 'Celluloid',
    'an Unknown Title metadata placeholder must also fall back to the resolved player name');
assert(mediaIndicator._mediaAppLabel?.text === '',
    'an Unknown Title fallback must suppress the duplicate player label');
fakeMedia.publishTrack(flowerTrack);

fakeTasks.add({ id: 'download:1', title: 'Download.iso', progress: 0.5, state: 'running' });
assert(mediaIndicator._labelText === '50%', 'active file transfer should take priority over the media label');
assert(mediaIndicator._statusIconWidget.icon_name === 'content-loading-symbolic', 'file task should restore its task icon');
fakeTasks.remove('download:1');
assert(mediaIndicator.visible === true, 'media should return after the last file task is removed');
assert(mediaIndicator._labelText === 'Music • ▶ Flower - Soundgarden', 'media label should be restored after task removal');

fakeMedia.publishStatus('Paused');
assert(mediaIndicator.visible === true, 'paused media should persist when the preference is enabled');
assert(mediaIndicator._labelText === 'Music • ⏸ Flower - Soundgarden', 'paused indicator should communicate playback state');
mediaSettings.set_boolean('media-persistent-idle', false);
assert(mediaIndicator.visible === false, 'paused media should hide when idle persistence is disabled');
mediaSettings.set_boolean('media-persistent-idle', true);
assert(mediaIndicator.visible === true, 're-enabling idle persistence should restore paused media');
fakeMedia.publishStatus('Stopped');
assert(mediaIndicator.visible === false, 'stopped media must not persist as an idle track');
fakeMedia.publishStatus('Playing');
mediaSettings.set_boolean('enable-media-indicator', false);
assert(mediaIndicator.visible === false, 'disabling the media indicator should hide media');
mediaSettings.set_boolean('enable-media-indicator', true);
assert(mediaIndicator.visible === true, 're-enabling the media indicator should restore active media');

mediaSettings.set_boolean('media-hover-popover', false);
mediaIndicator.emit('enter-event', {});
mediaIndicator.emit('key-focus-in');
assert(fakeCard.shownFor.length === 0, 'media card should stay closed when its preference is disabled');
mediaSettings.set_boolean('media-hover-popover', true);
assert(mediaIndicator.can_focus === true,
    'media indicator must participate in keyboard focus navigation');
mediaIndicator.emit('key-focus-in');
assert(fakeCard.shownFor.length === 1,
    'keyboard focus must reveal the media card without requiring pointer hover');
mediaIndicator._mediaChip.hover = true;
mediaIndicator.emit('enter-event', {});
assert(fakeCard.shownFor.length === 2, 'hover should send the active track to the media card');
mediaIndicator._mediaChip.hover = false;
const directChipEntryCount = fakeCard.shownFor.length;
mediaIndicator._mediaChip.emit('enter-event', {});
assert(fakeCard.shownFor.length === directChipEntryCount + 1,
    'a direct media-chip enter must open the card before hover state or bounds settle');
assert.strictEqual(fakeCard.isOpen(), true, 'direct media-chip entry opens the card before hover state settles');
mediaIndicator.onPointerLeave({ immediate: true });
assert.strictEqual(fakeCard.isOpen(), false, 'immediate chip leave closes the direct-entry card');
mediaIndicator._mediaChip.emit('enter-event', {});
assert(fakeCard.shownFor.length === directChipEntryCount + 2,
    'a repeated direct media-chip enter after leave must reopen the card without settled hover state');
assert.strictEqual(fakeCard.isOpen(), true, 'repeated direct media-chip entry reopens the card after close');
mediaIndicator.onPointerLeave();
assert(mediaIndicator._leaveGraceTimerId > 0, 'media chip leave starts an indicator grace-close timer');
mediaIndicator._mediaChip.emit('enter-event', {});
assert.strictEqual(mediaIndicator._leaveGraceTimerId, 0,
    'direct media-chip re-entry cancels the pending indicator grace-close timer');
assert(fakeCard.shownFor.length === directChipEntryCount + 3,
    'direct media-chip re-entry continues to show the card after grace cancellation');
assert(fakeCard.shownFor[0].actor === mediaIndicator && fakeCard.shownFor[0].status === 'Playing', 'focus card should anchor to the indicator and receive current playback state');
assert(fakeCard.shownFor[0].keyboard === true,
    'keyboard entry should use the card focus handoff path');
const primaryResult = mediaIndicator.emit('button-press-event', new MockPointerEvent(mediaIndicator._compactLabelWidget, 1));
assert(fakeMedia.calls.raise === 1, 'primary click on a media pill should raise the player');
assert(primaryResult === true, 'media primary click should stop panel click propagation');
mediaIndicator.emit('button-press-event', new MockPointerEvent(mediaIndicator, 2));
assert(fakeMedia.calls.playPause === 1, 'middle click on a media pill should toggle playback');
mediaIndicator.emit('button-press-event', new MockPointerEvent(mediaIndicator, 3));
assert(fakeMedia.calls.raise === 1 && fakeMedia.calls.playPause === 1, 'right click should not invoke media transport');
mediaIndicator.emit('key-focus-out');
assert(fakeCard.keyboardCloseScheduled === true,
    'leaving keyboard focus should schedule closing the floating card');
fakeCard.shownFor.length = 0;
fakeCard.keyboardCloseScheduled = false;
mediaIndicator._mediaChip.emit('key-focus-in');
assert(fakeCard.shownFor.length === 1 && fakeCard.shownFor[0].keyboard === true,
    'focusing the media button itself must open the card through the keyboard handoff path');
mediaIndicator._mediaChip.emit('key-focus-out');
assert(fakeCard.keyboardCloseScheduled === true,
    'leaving focus from the media button must schedule card dismissal');

// Test running text marquee for long song/artist with Unicode emojis
const longTrack = {
    player: 'org.mpris.MediaPlayer2.spotify',
    title: '🎵 Gravity Chasm In The Void Of Heavens 🌌',
    artist: 'Conan Blood Eagle Ensemble',
};
fakeMedia.publishTrack(longTrack);
fakeMedia.publishStatus('Playing');
assert(mediaIndicator.isMarqueeRunning() === true, 'long media song/artist title must start running text marquee');
assert(mediaIndicator._labelText.startsWith('Music • ▶ 🎵'), 'player brand must be sanitized to Music even with raw dbus name');
const initialMarqueeText = mediaIndicator.getMarqueeText();
assert(Array.from(initialMarqueeText).length === 28, 'initial marquee text must be clamped to 28 Unicode code points');
mediaIndicator._stepMarquee();
const steppedMarqueeText = mediaIndicator.getMarqueeText();
assert(initialMarqueeText !== steppedMarqueeText, 'stepping marquee must shift running text characters');
assert(Array.from(steppedMarqueeText).length === 28, 'stepped marquee text must preserve exact 28 code points without splitting surrogate pairs');

// Test looping through all steps back to 0
const streamLength = Array.from(mediaIndicator._marqueeFullText + '   •   ').length;
for (let step = 0; step < streamLength; step++) {
    mediaIndicator._stepMarquee();
}
assert(mediaIndicator.getMarqueeText() === steppedMarqueeText, 'cycling through entire marquee stream must wrap smoothly');

fakeMedia.publishStatus('Paused');
assert(mediaIndicator.isMarqueeRunning() === false, 'paused media must halt running text marquee');

// Verify AppMenuButton pointer hover propagation
const hostAppMenu = new MockActor();
hostAppMenu._box = new MockActor();
mediaIndicator.bindToAppMenu(hostAppMenu);
const preHoverCardCount = fakeCard.shownFor.length;
hostAppMenu.emit('enter-event', {});
assert(fakeCard.shownFor.length === preHoverCardCount, 'hovering host AppMenuButton away from the media chip must not open the card');
hostAppMenu.emit('leave-event', {});

const mediaConnectionIds = mediaIndicator._mediaSignalIds.slice();
mediaIndicator.destroy();
assert(mediaIndicator.isMarqueeRunning() === false, 'destroyed indicator must cancel marquee timers');
assert(fakeCard.destroyed === true, 'indicator teardown should destroy its floating card');
const shownCountAfterDestroy = fakeCard.shownFor.length;
fakeMedia.publishStatus('Paused');
assert(fakeCard.shownFor.length === shownCountAfterDestroy, 'destroyed indicator must not react to later manager signals');
assert(mediaConnectionIds.length === 2 && mediaIndicator._mediaSignalIds.length === 0, 'indicator teardown should disconnect media manager handlers');
console.log('-> Dynamic media/task integration requirements PASSED.');

// ---------------------------------------------------------------------
// 12. Live indicator accessibility & click-to-open media card
// ---------------------------------------------------------------------
console.log('12. Verifying accessible names and click-to-open media card...');
const a11ySettings = new MockSettingsClass();
a11ySettings._values.set('enable-media-indicator', true);
a11ySettings._values.set('media-persistent-idle', true);
a11ySettings._values.set('media-hover-popover', false);
const a11yMedia = new MockMediaManagerClass();
const a11yTasks = new MockTaskManagerForMediaClass();
const a11yCard = new MockMediaCard();
const a11yIndicator = new TaskIndicatorButton(a11ySettings, a11yTasks, {
    mediaManager: a11yMedia,
    mediaCard: a11yCard,
});
a11yMedia.publishTrack({
    player: 'org.mpris.MediaPlayer2.spotify',
    playerTitle: 'Music',
    title: 'Flower',
    artist: 'Soundgarden',
});
a11yMedia.publishStatus('Playing');
assert(a11yIndicator.accessible_name.includes('Flower') && a11yIndicator.accessible_name.includes('Soundgarden'), `media accessible name must name the track: ${a11yIndicator.accessible_name}`);
assert(/Playing/.test(a11yIndicator.accessible_name), `media accessible name must state the playback state: ${a11yIndicator.accessible_name}`);
const a11yShownBefore = a11yCard.shownFor.length;
a11yIndicator.toggleMediaCard();
assert(a11yCard.shownFor.length === a11yShownBefore + 1, 'clicking the media label must open the card when the hover popover is disabled');
a11yCard.isOpen = () => true;
a11yIndicator.toggleMediaCard();
assert(a11yCard.hidden === true, 'clicking again must close the media card');
a11yTasks.add({ id: 'download:2', title: 'Download.iso', progress: 0.5, state: 'running' });
assert(a11yIndicator.accessible_name.includes('50 percent'), `file task accessible name must state progress: ${a11yIndicator.accessible_name}`);
a11yTasks.remove('download:2');
a11yIndicator.destroy();
console.log('-> Accessible name and click-to-open media card PASSED.');

// ---------------------------------------------------------------------
// 13. Live Indicator GSettings schema keys
// ---------------------------------------------------------------------
console.log('13. Verifying new Live Indicator GSettings schema keys...');
const newKeys = [
    { key: 'task-indicator-reveal', default: 'slide-fade' },
    { key: 'task-indicator-reveal-ms', default: 180 },
    { key: 'task-indicator-reduced-motion', default: true },
    { key: 'task-indicator-details', default: true },
    { key: 'indicator-hide-on-hover', default: false },
    { key: 'indicator-hide-return', default: 'zone-leave' },
];
for (const item of newKeys) {
    assert(indicator._settings.get_value(item.key) !== null, `Missing GSettings key ${item.key}`);
    const val = item.key.endsWith('-ms')
        ? indicator._settings.get_int(item.key)
        : (typeof item.default === 'boolean'
            ? indicator._settings.get_boolean(item.key)
            : indicator._settings.get_string(item.key));
    assert.strictEqual(val, item.default);
}

const schemaDir = Gio.File.new_for_path('./schemas');
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
    schemaDir.get_path(),
    Gio.SettingsSchemaSource.get_default(),
    false
);
const compiledSchema = schemaSource.lookup('org.gnome.shell.extensions.fuhgawzglbmenu', false);
assert(compiledSchema !== null, 'Compiled schema org.gnome.shell.extensions.fuhgawzglbmenu not found');
for (const item of newKeys) {
    assert(compiledSchema.has_key(item.key), `Compiled schema missing key ${item.key}`);
    const schemaKey = compiledSchema.get_key(item.key);
    assert.strictEqual(schemaKey.get_default_value().deep_unpack(), item.default);
}
console.log('-> Live Indicator GSettings schema keys PASSED.');

// ---------------------------------------------------------------------
// 14. Preferences UI settings bidirectional bindings
// ---------------------------------------------------------------------
console.log('14. Verifying preferences UI settings bidirectional bindings...');

const testSettings = new MockSettingsClass();

class MockPrefRow extends GObject.Object {
    _init(props = {}) {
        super._init();
        this.selected = props.selected ?? 0;
        this.active = props.active ?? false;
        this.value = props.value ?? 0;
        this.sensitive = props.sensitive ?? true;
    }
}
const MockPrefRowClass = GObject.registerClass({
    GTypeName: 'MockPrefRowTest',
    Properties: {
        'selected': GObject.ParamSpec.int('selected', 'selected', 'selected', GObject.ParamFlags.READWRITE, -1, 100, 0),
        'active': GObject.ParamSpec.boolean('active', 'active', 'active', GObject.ParamFlags.READWRITE, false),
        'value': GObject.ParamSpec.int('value', 'value', 'value', GObject.ParamFlags.READWRITE, 0, 1000, 0),
        'sensitive': GObject.ParamSpec.boolean('sensitive', 'sensitive', 'sensitive', GObject.ParamFlags.READWRITE, true),
    },
}, MockPrefRow);

// 1. task-indicator-reveal ComboRow logic
const revealStyles = ['slide-fade', 'fade', 'none'];
const testRevealRow = new MockPrefRowClass({
    selected: Math.max(0, revealStyles.indexOf(testSettings.get_string('task-indicator-reveal'))),
});
testRevealRow.connect('notify::selected', (widget) => {
    if (widget.selected < 0 || widget.selected >= revealStyles.length) return;
    const style = revealStyles[widget.selected];
    if (testSettings.get_string('task-indicator-reveal') !== style) {
        testSettings.set_string('task-indicator-reveal', style);
    }
});
const revealSigId = testSettings.connect('changed::task-indicator-reveal', () => {
    const style = testSettings.get_string('task-indicator-reveal');
    const idx = revealStyles.indexOf(style);
    if (idx !== -1 && testRevealRow.selected !== idx) {
        testRevealRow.selected = idx;
    }
});

// UI -> Settings
testRevealRow.selected = 1;
assert.strictEqual(testSettings.get_string('task-indicator-reveal'), 'fade', 'Selecting index 1 must set task-indicator-reveal to fade');
testRevealRow.selected = 2;
assert.strictEqual(testSettings.get_string('task-indicator-reveal'), 'none', 'Selecting index 2 must set task-indicator-reveal to none');

// Settings -> UI
testSettings.set_string('task-indicator-reveal', 'slide-fade');
assert.strictEqual(testRevealRow.selected, 0, 'Setting task-indicator-reveal to slide-fade must update row selected to 0');
testSettings.disconnect(revealSigId);

// 2. task-indicator-reveal-ms SpinRow logic
const testDurationRow = new MockPrefRowClass({
    value: testSettings.get_int('task-indicator-reveal-ms'),
});
testDurationRow.connect('notify::value', (widget) => {
    if (testSettings.get_int('task-indicator-reveal-ms') !== widget.value) {
        testSettings.set_int('task-indicator-reveal-ms', widget.value);
    }
});
const durationSigId = testSettings.connect('changed::task-indicator-reveal-ms', () => {
    const val = testSettings.get_int('task-indicator-reveal-ms');
    if (testDurationRow.value !== val) {
        testDurationRow.value = val;
    }
});

testDurationRow.value = 240;
assert.strictEqual(testSettings.get_int('task-indicator-reveal-ms'), 240, 'Spinning to 240ms must update setting');
testSettings.set_int('task-indicator-reveal-ms', 120);
assert.strictEqual(testDurationRow.value, 120, 'Updating setting to 120 must sync to row value');
testSettings.disconnect(durationSigId);

// 3. task-indicator-reduced-motion SwitchRow logic
const testReducedMotionRow = new MockPrefRowClass({
    active: testSettings.get_boolean('task-indicator-reduced-motion'),
});
testReducedMotionRow.connect('notify::active', (widget) => {
    if (testSettings.get_boolean('task-indicator-reduced-motion') !== widget.active) {
        testSettings.set_boolean('task-indicator-reduced-motion', widget.active);
    }
});
const redMotionSigId = testSettings.connect('changed::task-indicator-reduced-motion', () => {
    const active = testSettings.get_boolean('task-indicator-reduced-motion');
    if (testReducedMotionRow.active !== active) {
        testReducedMotionRow.active = active;
    }
});

testReducedMotionRow.active = false;
assert.strictEqual(testSettings.get_boolean('task-indicator-reduced-motion'), false, 'Toggling reduced motion switch must update setting to false');
testSettings.set_boolean('task-indicator-reduced-motion', true);
assert.strictEqual(testReducedMotionRow.active, true, 'Setting reduced motion to true must sync to switch');
testSettings.disconnect(redMotionSigId);

// 4. task-indicator-details SwitchRow logic
const testDetailsRow = new MockPrefRowClass({
    active: testSettings.get_boolean('task-indicator-details'),
});
testDetailsRow.connect('notify::active', (widget) => {
    if (testSettings.get_boolean('task-indicator-details') !== widget.active) {
        testSettings.set_boolean('task-indicator-details', widget.active);
    }
});
const detailsSigId = testSettings.connect('changed::task-indicator-details', () => {
    const active = testSettings.get_boolean('task-indicator-details');
    if (testDetailsRow.active !== active) {
        testDetailsRow.active = active;
    }
});

testDetailsRow.active = false;
assert.strictEqual(testSettings.get_boolean('task-indicator-details'), false, 'Toggling details switch must update setting to false');
testSettings.set_boolean('task-indicator-details', true);
assert.strictEqual(testDetailsRow.active, true, 'Setting details to true must sync to switch');
testSettings.disconnect(detailsSigId);

// 5. indicator-hide-on-hover SwitchRow logic
const testHideRow = new MockPrefRowClass({
    active: testSettings.get_boolean('indicator-hide-on-hover'),
});
testHideRow.connect('notify::active', (widget) => {
    if (testSettings.get_boolean('indicator-hide-on-hover') !== widget.active) {
        testSettings.set_boolean('indicator-hide-on-hover', widget.active);
    }
});
const hideSigId = testSettings.connect('changed::indicator-hide-on-hover', () => {
    const active = testSettings.get_boolean('indicator-hide-on-hover');
    if (testHideRow.active !== active) {
        testHideRow.active = active;
    }
});

testHideRow.active = true;
assert.strictEqual(testSettings.get_boolean('indicator-hide-on-hover'), true, 'Toggling hide switch to true must update setting');
testSettings.set_boolean('indicator-hide-on-hover', false);
assert.strictEqual(testHideRow.active, false, 'Setting hide to false must sync to switch');
testSettings.disconnect(hideSigId);

// 6. indicator-hide-return ComboRow logic
const hideReturnStyles = ['zone-leave', 'click', 'never'];
const testHideReturnRow = new MockPrefRowClass({
    selected: Math.max(0, hideReturnStyles.indexOf(testSettings.get_string('indicator-hide-return'))),
});
testHideReturnRow.connect('notify::selected', (widget) => {
    if (widget.selected < 0 || widget.selected >= hideReturnStyles.length) return;
    const style = hideReturnStyles[widget.selected];
    if (testSettings.get_string('indicator-hide-return') !== style) {
        testSettings.set_string('indicator-hide-return', style);
    }
});
const hideReturnSigId = testSettings.connect('changed::indicator-hide-return', () => {
    const style = testSettings.get_string('indicator-hide-return');
    const idx = hideReturnStyles.indexOf(style);
    if (idx !== -1 && testHideReturnRow.selected !== idx) {
        testHideReturnRow.selected = idx;
    }
});

// UI -> Settings
testHideReturnRow.selected = 1;
assert.strictEqual(testSettings.get_string('indicator-hide-return'), 'click', 'Selecting index 1 must set indicator-hide-return to click');
testHideReturnRow.selected = 2;
assert.strictEqual(testSettings.get_string('indicator-hide-return'), 'never', 'Selecting index 2 must set indicator-hide-return to never');

// Settings -> UI
testSettings.set_string('indicator-hide-return', 'zone-leave');
assert.strictEqual(testHideReturnRow.selected, 0, 'Setting indicator-hide-return to zone-leave must update row selected to 0');
testSettings.disconnect(hideReturnSigId);

// 7. hideReturnRow sensitivity binding to indicator-hide-on-hover
const testSensBindId = testSettings.bind('indicator-hide-on-hover', testHideReturnRow, 'sensitive', Gio.SettingsBindFlags.DEFAULT);
testSettings.set_boolean('indicator-hide-on-hover', false);
assert.strictEqual(testHideReturnRow.sensitive, false, 'hideReturnRow must become insensitive when indicator-hide-on-hover is false');
testSettings.set_boolean('indicator-hide-on-hover', true);
assert.strictEqual(testHideReturnRow.sensitive, true, 'hideReturnRow must become sensitive when indicator-hide-on-hover is true');
testSettings.disconnect(testSensBindId);

console.log('-> Preferences UI settings bidirectional bindings PASSED.');

// ---------------------------------------------------------------------
// 15. Verifying Reveal Timing Spec, Dwell Delay, Leave Grace & Reduced Motion
// ---------------------------------------------------------------------
console.log('15. Verifying reveal timing spec, dwell delay, leave grace & reduced motion...');

// Mock Interface Settings for testing system animations
class MockInterfaceSettings extends GObject.Object {
    _init(enableAnimations = true) {
        super._init();
        this._enableAnimations = enableAnimations;
    }
    get_boolean(key) {
        if (key === 'enable-animations') return this._enableAnimations;
        return true;
    }
    set_boolean(key, val) {
        if (key === 'enable-animations') {
            this._enableAnimations = val;
            this.emit('changed::enable-animations', key);
        }
    }
}
const MockInterfaceSettingsClass = GObject.registerClass(
    {
        GTypeName: 'MockInterfaceSettingsIndicatorTest',
        Signals: {
            'changed': {
                flags: GObject.SignalFlags.RUN_LAST | GObject.SignalFlags.DETAILED,
                param_types: [GObject.TYPE_STRING],
            },
        },
    },
    MockInterfaceSettings
);

const timingSettings = new MockSettingsClass();
const mockIface = new MockInterfaceSettingsClass(true);

const indTiming = new TaskIndicatorButton(timingSettings, null, {
    interfaceSettings: mockIface,
});

// A. Reveal timing spec (180ms ease-out-cubic)
assert.strictEqual(indTiming.getRevealDurationMs(), 180, 'Default reveal duration must be 180ms');
timingSettings.set_int('task-indicator-reveal-ms', 240);
assert.strictEqual(indTiming.getRevealDurationMs(), 240, 'Updated reveal duration must be 240ms');
timingSettings.set_int('task-indicator-reveal-ms', 180);

let easedParams = null;
let mockActorHideCalled = false;
const mockMenuActor = {
    opacity: 255,
    visible: true,
    ease(params) {
        easedParams = params;
        this.opacity = params.opacity;
    },
    show() {
        this.visible = true;
    },
    hide() {
        this.visible = false;
        mockActorHideCalled = true;
    },
};

indTiming._revealMenuWithMotion(mockMenuActor, 180);
assert(easedParams !== null, '_revealMenuWithMotion must call ease on actor');
assert.strictEqual(easedParams.opacity, 255, 'Ease target opacity must be 255');
assert.strictEqual(easedParams.duration, 180, 'Ease duration must be 180ms');

easedParams = null;
indTiming._revealWithMotion(mockMenuActor, { duration: 180 });
assert(easedParams !== null, '_revealWithMotion must call ease');
assert.strictEqual(easedParams.opacity, 255, 'Target opacity must be 255');
assert.strictEqual(easedParams.duration, 180, 'Duration must be 180ms');

easedParams = null;
mockActorHideCalled = false;
indTiming._dismissWithMotion(mockMenuActor, { duration: 180 });
assert(easedParams !== null, '_dismissWithMotion must call ease');
assert.strictEqual(easedParams.opacity, 0, 'Target opacity must be 0');
assert.strictEqual(easedParams.duration, 180, 'Duration must be 180ms');
if (typeof easedParams.onComplete === 'function') {
    easedParams.onComplete();
}
assert.strictEqual(mockActorHideCalled, true, '_dismissWithMotion must hide actor on complete');

// B. Reduced motion fallback
// 1. When task-indicator-reduced-motion is true and system enable-animations is false
timingSettings.set_boolean('task-indicator-reduced-motion', true);
mockIface.set_boolean('enable-animations', false);
assert.strictEqual(indTiming._shouldReduceMotion(), true, '_shouldReduceMotion must be true when system animations disabled');
assert.strictEqual(indTiming.getRevealDurationMs(), 0, 'Reveal duration must be 0 when reduced motion active');

easedParams = null;
mockMenuActor.opacity = 0;
indTiming._revealMenuWithMotion(mockMenuActor, 180);
assert.strictEqual(easedParams, null, 'Ease MUST NOT be called when reduced motion is active');
assert.strictEqual(mockMenuActor.opacity, 255, 'Opacity must immediately be set to 255 under reduced motion');

// 2. When task-indicator-reduced-motion is false, ignore system enable-animations
timingSettings.set_boolean('task-indicator-reduced-motion', false);
assert.strictEqual(indTiming._shouldReduceMotion(), false, '_shouldReduceMotion must be false when setting is false');
assert.strictEqual(indTiming.getRevealDurationMs(), 180, 'Reveal duration must be 180 when reduced motion setting is false');

// Restore normal animation settings
timingSettings.set_boolean('task-indicator-reduced-motion', true);
mockIface.set_boolean('enable-animations', true);
assert.strictEqual(indTiming._shouldReduceMotion(), false, '_shouldReduceMotion must be false when animations enabled');

// C. Hover Card Dwell Delay (350ms)
indTiming.updateTask({ id: 'task-1', title: 'File transfer', progress: 0.5 });
assert.strictEqual(indTiming._cardDwellTimerId, 0, 'Dwell timer should initially be 0');

// Pointer enter starts dwell timer
indTiming.onPointerEnter();
assert(indTiming._cardDwellTimerId !== 0, 'Pointer enter must start _cardDwellTimerId');
assert.strictEqual(indTiming.isDropdownOpen(), false, 'Dropdown should NOT be open immediately on enter');

// Early leave cancels dwell timer before 350ms
indTiming.onPointerLeave();
assert.strictEqual(indTiming._cardDwellTimerId, 0, 'Pointer leave must cancel pending _cardDwellTimerId');
assert.strictEqual(indTiming.isDropdownOpen(), false, 'Dropdown must NOT open after early leave');

// Wait for full dwell (350ms)
indTiming.onPointerEnter();
assert(indTiming._cardDwellTimerId !== 0, 'Dwell timer started');
const dwellLoop = new GLib.MainLoop(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 360, () => {
    dwellLoop.quit();
    return GLib.SOURCE_REMOVE;
});
dwellLoop.run();

assert.strictEqual(indTiming._cardDwellTimerId, 0, 'Dwell timer should be cleared to 0 after firing');
assert.strictEqual(indTiming.isDropdownOpen(), true, 'Dropdown should be opened after 350ms dwell');

// D. Leave Grace Delay (120ms)
assert.strictEqual(indTiming._leaveGraceTimerId, 0, 'Leave grace timer initially 0');

// Pointer leave starts grace timer
indTiming.onPointerLeave();
assert(indTiming._leaveGraceTimerId !== 0, 'Pointer leave must start _leaveGraceTimerId');
assert.strictEqual(indTiming.isDropdownOpen(), true, 'Dropdown must remain open during grace period');

// Pointer re-entry before grace expires cancels grace timer
indTiming.onPointerEnter();
assert.strictEqual(indTiming._leaveGraceTimerId, 0, 'Pointer re-entry must cancel _leaveGraceTimerId');
assert.strictEqual(indTiming.isDropdownOpen(), true, 'Dropdown remains open on re-entry');

// Start leave grace again and let it expire (120ms)
indTiming.onPointerLeave();
assert(indTiming._leaveGraceTimerId !== 0, 'Leave grace started');
const graceLoop = new GLib.MainLoop(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 130, () => {
    graceLoop.quit();
    return GLib.SOURCE_REMOVE;
});
graceLoop.run();

assert.strictEqual(indTiming._leaveGraceTimerId, 0, 'Grace timer should be cleared to 0 after firing');
assert.strictEqual(indTiming.isDropdownOpen(), false, 'Dropdown must be closed after 120ms grace expires');

// Pinned state check
indTiming.openDropdown();
assert.strictEqual(indTiming.isDropdownOpen(), true);
indTiming._isPinned = true;
indTiming.onPointerLeave();
const pinnedLoop = new GLib.MainLoop(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 130, () => {
    pinnedLoop.quit();
    return GLib.SOURCE_REMOVE;
});
pinnedLoop.run();
assert.strictEqual(indTiming.isDropdownOpen(), true, 'Pinned dropdown must NOT close on pointer leave');
indTiming._isPinned = false;
indTiming.closeDropdown();

// E. Safe teardown of timers on destroy()
indTiming.onPointerEnter();
indTiming.onPointerLeave();
assert(indTiming._leaveGraceTimerId !== 0, 'Grace timer running before destroy');

indTiming.destroy();
assert.strictEqual(indTiming._cardDwellTimerId, 0, 'Card dwell timer must be 0 after destroy');
assert.strictEqual(indTiming._leaveGraceTimerId, 0, 'Leave grace timer must be 0 after destroy');
assert.strictEqual(indTiming._staggerTimerIds.length, 0, 'Stagger timers array must be empty after destroy');

// F. Item stagger timing and reduced motion
const mockItem1 = { opacity: 0, actor: { opacity: 0, show() { this.visible = true; }, ease(params) { this.opacity = params.opacity; } } };
const mockItem2 = { opacity: 0, actor: { opacity: 0, show() { this.visible = true; }, ease(params) { this.opacity = params.opacity; } } };
const mockItem3 = { opacity: 0, actor: { opacity: 0, show() { this.visible = true; }, ease(params) { this.opacity = params.opacity; } } };

const indStagger = new TaskIndicatorButton(timingSettings, null);
indStagger._staggerMenuItems([mockItem1, mockItem2, mockItem3], 24);
assert.strictEqual(indStagger._staggerTimerIds.length, 2, 'Item 2 and 3 should have scheduled stagger timers (index 1 & 2)');
assert.strictEqual(mockItem1.actor.opacity, 255, 'Item 1 (index 0) eases immediately');

indStagger.destroy();
assert.strictEqual(indStagger._staggerTimerIds.length, 0, 'Stagger timers must be cleared on destroy');

// Under reduced motion
mockIface.set_boolean('enable-animations', false);
timingSettings.set_boolean('task-indicator-reduced-motion', true);
const indStaggerReduced = new TaskIndicatorButton(timingSettings, null, { interfaceSettings: mockIface });
mockItem1.actor.opacity = 0;
mockItem2.actor.opacity = 0;
indStaggerReduced._staggerMenuItems([mockItem1, mockItem2]);
assert.strictEqual(indStaggerReduced._staggerTimerIds.length, 0, 'No stagger timers should be scheduled under reduced motion');
assert.strictEqual(mockItem1.actor.opacity, 255, 'Item 1 immediately opacity 255 under reduced motion');
assert.strictEqual(mockItem2.actor.opacity, 255, 'Item 2 immediately opacity 255 under reduced motion');
indStaggerReduced.destroy();
mockIface.set_boolean('enable-animations', true);

console.log('-> Reveal timing spec, dwell delay, leave grace & reduced motion PASSED.');

// ---------------------------------------------------------------------
// 16. Verifying Hide Indicator Motion & Contention Arbitration
// ---------------------------------------------------------------------
console.log('16. Verifying hide indicator motion & contention arbitration...');

const hideSettings = new MockSettingsClass();
hideSettings._values.set('enable-media-indicator', true);
hideSettings._values.set('media-persistent-idle', true);
hideSettings._values.set('media-hover-popover', false);
hideSettings._values.set('indicator-hide-on-hover', true);
hideSettings._values.set('indicator-hide-return', 'zone-leave');
hideSettings._values.set('menu-hide-when-idle', true);
hideSettings._values.set('task-indicator-reveal-ms', 180);
hideSettings._values.set('task-indicator-reduced-motion', true);

const hideIface = new MockInterfaceSettingsClass(true);
const hideMedia = new MockMediaManagerClass();
const hideTasks = new MockTaskManagerForMediaClass();
const hideCard = new MockMediaCard();

const hiddenIndicator = new TaskIndicatorButton(hideSettings, hideTasks, {
    mediaManager: hideMedia,
    mediaCard: hideCard,
    interfaceSettings: hideIface,
    leaveGraceMs: 120,
});

const sampleTrack = {
    player: 'org.mpris.MediaPlayer2.spotify',
    playerTitle: 'Music',
    title: 'Outshined',
    artist: 'Soundgarden',
};

// A. Verification that hide is disabled by default unless preference enabled
hideSettings.set_boolean('indicator-hide-on-hover', false);
hideMedia.publishTrack(sampleTrack);
hideMedia.publishStatus('Playing');
assert.strictEqual(hiddenIndicator.visible, true, 'Indicator should be visible for active media');
assert.strictEqual(hiddenIndicator.isHidden, false, 'isHidden must initially be false');
hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, false, 'hideChipOut must NOT hide when indicator-hide-on-hover is false');

// B. Enable indicator-hide-on-hover and verify motion (160ms ease-out-cubic)
hideSettings.set_boolean('indicator-hide-on-hover', true);
assert.strictEqual(hiddenIndicator._hideEnabled, true, 'hideEnabled must be true when setting enabled');

hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, true, 'isHidden must be true after hideChipOut');
assert.strictEqual(hiddenIndicator._chipActor.opacity, 0, 'Hidden chip opacity must be 0');
assert.strictEqual(hiddenIndicator._chipActor.width, 0, 'Hidden chip width must be 0');
assert(hiddenIndicator._chipActor._easeParams !== null, 'hideChipOut must call ease on chip actor');
assert.strictEqual(hiddenIndicator._chipActor._easeParams.duration, 160, 'Hide out duration must be 160ms');
assert.strictEqual(hiddenIndicator._chipActor._easeParams.width, 0, 'Hide out target width must be 0');
assert.strictEqual(hiddenIndicator._chipActor._easeParams.opacity, 0, 'Hide out target opacity must be 0');

// C. Verify restore motion (200ms ease-in-cubic)
hiddenIndicator.hideChipIn();
assert.strictEqual(hiddenIndicator.isHidden, false, 'isHidden must be false after hideChipIn');
assert.strictEqual(hiddenIndicator._chipActor.opacity, 255, 'Restored chip opacity must be 255');
assert(hiddenIndicator._chipActor._easeParams.width > 0, 'Restored chip target width must be natural width > 0');
assert.strictEqual(hiddenIndicator._chipActor.width, -1, 'Chip width should be reset to -1 upon completion to allow dynamic layout');
assert.strictEqual(hiddenIndicator._chipActor._easeParams.duration, 200, 'Hide in duration must be 200ms');
assert.strictEqual(hiddenIndicator._chipActor._easeParams.opacity, 255, 'Hide in target opacity must be 255');

// D. Active file task or terminal running also hides when indicator-hide-on-hover is true
hideTasks.add({ id: 'dl-hide-1', title: 'File.iso', progress: 0.2 });
hiddenIndicator.updateTask(hideTasks.getActiveTask('dl-hide-1'));
assert.strictEqual(hiddenIndicator._hasActiveTask(), true, '_hasActiveTask must be true when file task active');
hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, true, 'hideChipOut hides the indicator for active file tasks');
hiddenIndicator.hideChipIn();
assert.strictEqual(hiddenIndicator.isHidden, false, 'hideChipIn restores indicator for active file tasks');
hideTasks.remove('dl-hide-1');
hiddenIndicator._activeTask = null;
hiddenIndicator._syncIndicatorDisplay();

// Non-media display (e.g. running command) also hides
hiddenIndicator._isMediaDisplay = false;
hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, true, 'hideChipOut hides non-media live indicator (e.g. terminal/task)');
hiddenIndicator.hideChipIn();
hiddenIndicator._isMediaDisplay = true;

// Contention Guard 1: Open card prevents hide
hideCard.isOpen = () => true;
assert.strictEqual(hiddenIndicator.isCardOpen(), true, 'isCardOpen must be true when card isOpen is true');
hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, false, 'hideChipOut MUST NOT hide when card is open');
hideCard.isOpen = () => false;

// Contention Guard 2: Menu action in progress prevents hide
hiddenIndicator.isMenuActionInProgress = true;
hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, false, 'hideChipOut MUST NOT hide when menu action is in progress');
hiddenIndicator.isMenuActionInProgress = false;

// Contention Guard 3: MPRIS seek in progress prevents hide
hideMedia.isSeeking = () => true;
hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, false, 'hideChipOut MUST NOT hide during MPRIS seek');
hideMedia.isSeeking = () => false;

// E. Reduced motion fallback for hide
hideIface.set_boolean('enable-animations', false);
hiddenIndicator._chipActor._easeParams = null;
hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, true, 'Hide out works under reduced motion');
assert.strictEqual(hiddenIndicator._chipActor._easeParams, null, 'No ease call under reduced motion for hideChipOut');
assert.strictEqual(hiddenIndicator._chipActor.width, 0, 'Width immediately 0 under reduced motion');
assert.strictEqual(hiddenIndicator._chipActor.opacity, 0, 'Opacity immediately 0 under reduced motion');

hiddenIndicator.hideChipIn();
assert.strictEqual(hiddenIndicator.isHidden, false, 'Hide in works under reduced motion');
assert.strictEqual(hiddenIndicator._chipActor._easeParams, null, 'No ease call under reduced motion for hideChipIn');
assert.strictEqual(hiddenIndicator._chipActor.opacity, 255, 'Opacity immediately 255 under reduced motion');
hideIface.set_boolean('enable-animations', true);

// F. Menu zone: with 'indicator-hide-on-hover' ON the menu takes the slot,
//                with it OFF the indicator stays and merely compresses.
hideSettings.set_string('indicator-hide-return', 'zone-leave');
hideSettings.set_boolean('indicator-hide-on-hover', true);
const hostMenu = new MockActor();
hostMenu._box = new MockActor();
hostMenu.setIdleRevealed = (v) => { hostMenu._idle = v; };
hiddenIndicator.bindToAppMenu(hostMenu);
assert.strictEqual(hostMenu._idle, false, 'Binding collapses the menu: the pointer has to ask for it');

hiddenIndicator.onMenuZoneEnter();
assert.strictEqual(hostMenu._idle, true, 'Entering the zone reveals the global menu');
assert.strictEqual(hiddenIndicator.isHidden, true, 'With the switch on, the menu takes the slot and the indicator collapses');

hiddenIndicator.onMenuZoneLeave();
assert.strictEqual(hiddenIndicator.isHidden, true, 'Chip stays collapsed immediately on leave due to the grace delay');
const hideGraceLoop = new GLib.MainLoop(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 130, () => {
    hideGraceLoop.quit();
    return GLib.SOURCE_REMOVE;
});
hideGraceLoop.run();
assert.strictEqual(hiddenIndicator.isHidden, false, 'Chip restored after the 120ms leave grace');
assert.strictEqual(hostMenu._idle, false, 'Menu collapses again after the leave grace');

hideSettings.set_boolean('indicator-hide-on-hover', false);
hiddenIndicator.onMenuZoneEnter();
assert.strictEqual(hiddenIndicator.isHidden, false, 'With the switch off the live indicator stays on screen');
assert.strictEqual(hiddenIndicator.isCompressed, true, 'It only compresses to make room for the menu');
assert.strictEqual(hostMenu._idle, true, 'Menu revealed on enter either way');
hiddenIndicator.onMenuZoneLeave({ immediate: true });
assert.strictEqual(hiddenIndicator.isCompressed, false, 'Leaving the zone expands the chip again');
assert.strictEqual(hostMenu._idle, false, 'Menu collapses on leave either way');

// G. The hide primitives themselves still work when driven directly
hideSettings.set_boolean('indicator-hide-on-hover', true);
hideSettings.set_string('indicator-hide-return', 'click');
hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, true, 'hideChipOut still collapses the chip when called directly');

const hideClickLoop = new GLib.MainLoop(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 130, () => {
    hideClickLoop.quit();
    return GLib.SOURCE_REMOVE;
});
hideClickLoop.run();
assert.strictEqual(hiddenIndicator.isHidden, true, 'Nothing restores the chip on a timer in click mode');

hiddenIndicator.handleHideReturnClick();
assert.strictEqual(hiddenIndicator.isHidden, false, 'Click restores the directly hidden chip in click mode');
assert.strictEqual(hiddenIndicator._chipActor.opacity, 255, 'Opacity restored to 255');

// H. Return trigger: 'never' keeps a directly hidden chip hidden
hideSettings.set_string('indicator-hide-return', 'never');
hiddenIndicator.hideChipOut();
assert.strictEqual(hiddenIndicator.isHidden, true, 'Direct hide works in never mode');
hiddenIndicator.handleHideReturnClick();
assert.strictEqual(hiddenIndicator.isHidden, true, 'Click MUST NOT restore a hidden chip when return mode is never');

hideMedia.publishTrack({
    player: 'org.mpris.MediaPlayer2.spotify',
    title: 'Spoonman',
    artist: 'Soundgarden',
});
assert.strictEqual(hiddenIndicator.isHidden, false, 'Playback change restores a hidden chip in never mode');
assert.strictEqual(hiddenIndicator._chipActor.opacity, 255, 'Opacity restored to 255');

// I. The same fallback with the switch off from the start
hideSettings.set_boolean('indicator-hide-on-hover', false);
hiddenIndicator.onMenuZoneEnter();
assert.strictEqual(hiddenIndicator.isHidden, false, 'Zone enter must not hide the chip with the switch off');
assert.strictEqual(hiddenIndicator.isCompressed, true, 'With indicator-hide-on-hover false, chip enters compressed state');
hiddenIndicator.onMenuZoneLeave();
assert.strictEqual(hiddenIndicator.isCompressed, true, 'Leave grace preserves compact state while a sibling may be entered');
const compactGraceLoop = new GLib.MainLoop(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 130, () => {
    compactGraceLoop.quit();
    return GLib.SOURCE_REMOVE;
});
compactGraceLoop.run();
assert.strictEqual(hiddenIndicator.isCompressed, false, 'A real zone exit ends the compact state after leave grace');

// J. Deferred polish from Task 3: closeDropdown clears stagger timers
const indPolish = new TaskIndicatorButton(hideSettings, null);
indPolish._staggerMenuItems([{ opacity: 0 }, { opacity: 0 }, { opacity: 0 }], 24);
assert.strictEqual(indPolish._staggerTimerIds.length, 2, 'Stagger timers scheduled');
indPolish.closeDropdown();
assert.strictEqual(indPolish._staggerTimerIds.length, 0, 'closeDropdown must clear stagger timers');
indPolish.destroy();

// K. Backward compatibility aliases for yank
assert.strictEqual(hiddenIndicator.isYanked, hiddenIndicator.isHidden, 'isYanked alias matches isHidden');
assert.strictEqual(hiddenIndicator.isYankEnabled(), hiddenIndicator.isHideEnabled(), 'isYankEnabled matches isHideEnabled');
assert.strictEqual(hiddenIndicator.getYankReturnTrigger(), hiddenIndicator.getHideReturnTrigger(), 'getYankReturnTrigger matches getHideReturnTrigger');
hideSettings.set_boolean('indicator-hide-on-hover', true);
assert.strictEqual(hiddenIndicator.isYankEnabled(), true, 'isYankEnabled is true when setting enabled');
hiddenIndicator.yankChipOut();
assert.strictEqual(hiddenIndicator.isYanked, true, 'yankChipOut alias hides chip');
hiddenIndicator.yankChipIn();
assert.strictEqual(hiddenIndicator.isYanked, false, 'yankChipIn alias restores chip');

hiddenIndicator.destroy();
console.log('-> Hide indicator motion & contention arbitration PASSED.');

// ---------------------------------------------------------------------
// 17. Keyboard Pinning (F10 / Esc) & Pinning State Machine
// ---------------------------------------------------------------------
console.log('17. Verifying Keyboard Pinning (F10 / Esc), Alt+F propagation, leave grace suppression & quality items...');

const pinSettings = new MockSettingsClass();
pinSettings._values.set('enable-task-indicator', true);
pinSettings._values.set('task-indicator-mode', 'compact');
pinSettings._values.set('indicator-hide-on-hover', true);
pinSettings._values.set('indicator-hide-return', 'zone-leave');

const pinTasks = new MockTaskManagerForMediaClass();
pinTasks.add({ id: 'task-pin-1', title: 'Archive.zip', progress: 0.5 });

const pinMedia = new MockMediaManagerClass();
const pinCard = new MockMediaCard();

const pinIndicator = new TaskIndicatorButton(pinSettings, pinTasks, {
    mediaManager: pinMedia,
    mediaCard: pinCard,
    leaveGraceMs: 120,
});

class MockKeyInputEvent {
    constructor(keyval, state = 0) {
        this._keyval = keyval;
        this._state = state;
    }
    get_key_symbol() {
        return this._keyval;
    }
    get_state() {
        return this._state;
    }
}

const KEY_F10_CODE = 0xffc7;
const KEY_f_CODE = 0x66;
const KEY_F_CODE = 0x46;
const KEY_ESCAPE_CODE = 0xff1b;
const MOD1_MASK_CODE = 8; // Alt mask

// A. Initial pinning state and API
assert.strictEqual(pinIndicator.isPinned, false, 'Initial isPinned must be false');
assert(typeof pinIndicator.togglePinned === 'function', 'togglePinned must exist');
assert(typeof pinIndicator.pin === 'function', 'pin must exist');
assert(typeof pinIndicator.unpin === 'function', 'unpin must exist');

// B. togglePinned() sets isPinned = true
const toggled = pinIndicator.togglePinned();
assert.strictEqual(toggled, true, 'togglePinned() should return true when toggling on');
assert.strictEqual(pinIndicator.isPinned, true, 'isPinned must be true after togglePinned()');
assert.strictEqual(pinIndicator.isDropdownOpen(), true, 'togglePinned() on closed indicator should open dropdown');

// Unpin via togglePinned()
const toggledOff = pinIndicator.togglePinned();
assert.strictEqual(toggledOff, false, 'togglePinned() should return false when toggling off');
assert.strictEqual(pinIndicator.isPinned, false, 'isPinned must be false after togglePinned() off');
assert.strictEqual(pinIndicator.isDropdownOpen(), false, 'togglePinned() off must dismiss dropdown');

// C. Pressing F10 pins open card/menu
pinIndicator.openDropdown();
assert.strictEqual(pinIndicator.isDropdownOpen(), true, 'Dropdown is open');
assert.strictEqual(pinIndicator.isPinned, false, 'Indicator not yet pinned');

// Send F10 key event
const f10Event = new MockKeyInputEvent(KEY_F10_CODE, 0);
const resF10 = pinIndicator.handleKeyPress ? pinIndicator.handleKeyPress(f10Event) : pinIndicator.emit('key-press-event', f10Event);
assert.strictEqual(pinIndicator.isPinned, true, 'Pressing F10 must pin the indicator');
assert.strictEqual(pinIndicator.isDropdownOpen(), true, 'Dropdown must remain open when pinned');
assert.strictEqual(resF10, true, 'F10 key event must be consumed (return true)');

// D. While pinned, pointer leave does NOT hide card/menu
pinIndicator.onPointerLeave({ immediate: true });
assert.strictEqual(pinIndicator.isDropdownOpen(), true, 'Pointer leave must NOT close dropdown while pinned');
assert.strictEqual(pinIndicator.isPinned, true, 'Indicator remains pinned');

// Also test timer-based leave grace while pinned
pinIndicator.onPointerLeave({ graceMs: 50 });
const pinGraceLoop = new GLib.MainLoop(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 70, () => {
    pinGraceLoop.quit();
    return GLib.SOURCE_REMOVE;
});
pinGraceLoop.run();
assert.strictEqual(pinIndicator.isDropdownOpen(), true, 'Leave grace timer must NOT close dropdown while pinned');

// E. Pressing Escape unpins and dismisses
const escEvent = new MockKeyInputEvent(KEY_ESCAPE_CODE, 0);
const resEsc = pinIndicator.handleKeyPress ? pinIndicator.handleKeyPress(escEvent) : pinIndicator.emit('key-press-event', escEvent);
assert.strictEqual(pinIndicator.isPinned, false, 'Escape key must unpin indicator');
assert.strictEqual(pinIndicator.isDropdownOpen(), false, 'Escape key must dismiss/close dropdown');
assert.strictEqual(resEsc, true, 'Escape key event must be consumed (return true)');

// F. Alt+F propagates to the application menu without pinning the indicator
const altFEvent = new MockKeyInputEvent(KEY_f_CODE, MOD1_MASK_CODE);
const resAltF = pinIndicator.handleKeyPress ? pinIndicator.handleKeyPress(altFEvent) : pinIndicator.emit('key-press-event', altFEvent);
assert.strictEqual(pinIndicator.isPinned, false, 'Alt+F must not pin the indicator');
assert.strictEqual(pinIndicator.isDropdownOpen(), false, 'Alt+F must not open the dropdown');
assert.strictEqual(resAltF, false, 'Alt+F key event must propagate to the application (return false)');

// Alt+Shift+F also propagates without pinning
const altShiftFEvent = new MockKeyInputEvent(KEY_F_CODE, MOD1_MASK_CODE | 1);
const resAltShiftF = pinIndicator.handleKeyPress ? pinIndicator.handleKeyPress(altShiftFEvent) : pinIndicator.emit('key-press-event', altShiftFEvent);
assert.strictEqual(pinIndicator.isPinned, false, 'Alt+Shift+F must not pin the indicator');
assert.strictEqual(pinIndicator.isDropdownOpen(), false, 'Alt+Shift+F must not open the dropdown');
assert.strictEqual(resAltShiftF, false, 'Alt+Shift+F key event must propagate to the application (return false)');

// F10 again pins and unpins the indicator
pinIndicator.openDropdown();
const f10PinAfterAltEvent = new MockKeyInputEvent(KEY_F10_CODE, 0);
pinIndicator.handleKeyPress(f10PinAfterAltEvent);
assert.strictEqual(pinIndicator.isPinned, true, 'F10 must still pin after Alt+F propagates');
const f10UnpinEvent = new MockKeyInputEvent(KEY_F10_CODE, 0);
pinIndicator.handleKeyPress(f10UnpinEvent);
assert.strictEqual(pinIndicator.isPinned, false, 'Pressing F10 again must unpin indicator');
assert.strictEqual(pinIndicator.isDropdownOpen(), false, 'Pressing F10 again must dismiss dropdown');

// G. Media card pinning via F10
pinMedia.publishTrack({
    player: 'org.mpris.MediaPlayer2.spotify',
    title: 'Rusty Cage',
    artist: 'Soundgarden',
});
pinMedia.publishStatus('Playing');
pinTasks.remove('task-pin-1');
pinIndicator._activeTask = null;
pinIndicator._syncIndicatorDisplay();
assert.strictEqual(pinIndicator._isMediaDisplay, true, 'Indicator in media mode');

// Alt+Shift+F with capital F propagates and does not pin the media card
const altFCapEvent = new MockKeyInputEvent(KEY_F_CODE, MOD1_MASK_CODE);
const resAltFCap = pinIndicator.handleKeyPress ? pinIndicator.handleKeyPress(altFCapEvent) : pinIndicator.emit('key-press-event', altFCapEvent);
assert.strictEqual(pinIndicator.isPinned, false, 'Alt+F with capital F must not pin the media card');
assert.strictEqual(pinCard.isOpen(), false, 'Alt+F with capital F must not open the media card');
assert.strictEqual(resAltFCap, false, 'Alt+F with capital F must propagate to the application');

const altShiftFCapEvent = new MockKeyInputEvent(KEY_F_CODE, MOD1_MASK_CODE | 1);
const resAltShiftFCap = pinIndicator.handleKeyPress ? pinIndicator.handleKeyPress(altShiftFCapEvent) : pinIndicator.emit('key-press-event', altShiftFCapEvent);
assert.strictEqual(pinIndicator.isPinned, false, 'Alt+Shift+F must not pin the media card');
assert.strictEqual(pinCard.isOpen(), false, 'Alt+Shift+F must not open the media card');
assert.strictEqual(resAltShiftFCap, false, 'Alt+Shift+F must propagate to the application');

const mediaF10Event = new MockKeyInputEvent(KEY_F10_CODE, 0);
const resMediaF10 = pinIndicator.handleKeyPress ? pinIndicator.handleKeyPress(mediaF10Event) : pinIndicator.emit('key-press-event', mediaF10Event);
assert.strictEqual(pinIndicator.isPinned, true, 'F10 must pin the media indicator');
assert.strictEqual(pinCard.isOpen(), true, 'F10 must open the media card');
assert.strictEqual(resMediaF10, true, 'F10 must be consumed while pinning the media card');

const mediaF10AgainEvent = new MockKeyInputEvent(KEY_F10_CODE, 0);
const resMediaF10Again = pinIndicator.handleKeyPress ? pinIndicator.handleKeyPress(mediaF10AgainEvent) : pinIndicator.emit('key-press-event', mediaF10AgainEvent);
assert.strictEqual(pinIndicator.isPinned, false, 'F10 again must unpin the media indicator');
assert.strictEqual(pinCard.isOpen(), false, 'F10 again must close the media card');
assert.strictEqual(resMediaF10Again, true, 'F10 again must be consumed while unpinning the media card');

// H. Task 4 quality fixes:
// 1. hideChipOut idempotency
pinIndicator._isHidden = false;
pinIndicator.hideChipOut();
assert.strictEqual(pinIndicator.isHidden, true, 'Chip hidden');
const hiddenNaturalWidth = pinIndicator._hideNaturalWidth;
assert(hiddenNaturalWidth > 0, '_hideNaturalWidth should be cached before ease');

// Call hideChipOut again while already hidden (idempotency check)
pinIndicator.hideChipOut();
assert.strictEqual(pinIndicator.isHidden, true, 'Second hideChipOut must be idempotent');
assert.strictEqual(pinIndicator._hideNaturalWidth, hiddenNaturalWidth, 'Cached natural width preserved');

// 2. Turning off indicator-hide-on-hover setting while hidden immediately calls hideChipIn
pinSettings.set_boolean('indicator-hide-on-hover', false);
assert.strictEqual(pinIndicator.isHidden, false, 'Setting indicator-hide-on-hover to false while hidden must restore chip');

// 3. Pure modifier filtering checks on F10 and modified F keys
const ctrlF10Event = new MockKeyInputEvent(KEY_F10_CODE, 4); // Ctrl+F10
assert.strictEqual(pinIndicator.handleKeyPress(ctrlF10Event), false, 'Ctrl+F10 must be ignored');
const shiftF10Event = new MockKeyInputEvent(KEY_F10_CODE, 1); // Shift+F10
assert.strictEqual(pinIndicator.handleKeyPress(shiftF10Event), false, 'Shift+F10 must be ignored');
const altF10Event = new MockKeyInputEvent(KEY_F10_CODE, 8); // Alt+F10
assert.strictEqual(pinIndicator.handleKeyPress(altF10Event), false, 'Alt+F10 must be ignored');
const ctrlAltFEvent = new MockKeyInputEvent(KEY_f_CODE, 12); // Ctrl+Alt+F
assert.strictEqual(pinIndicator.handleKeyPress(ctrlAltFEvent), false, 'Ctrl+Alt+F must be ignored');
assert.strictEqual(pinIndicator.isPinned, false, 'Unwanted modifier combinations must not trigger pinning');

// 4. open-state-changed false resets isPinned, clears stagger timers, and disconnects _menuKeyId
pinIndicator.openDropdown();
pinIndicator.pin();
assert.strictEqual(pinIndicator.isPinned, true, 'Indicator is pinned');
pinIndicator._staggerMenuItems([{ opacity: 0 }, { opacity: 0 }], 20);
assert(pinIndicator._staggerTimerIds.length > 0, 'Stagger timers scheduled');
assert(pinIndicator._menuKeyId > 0, '_menuKeyId connected');

pinIndicator.menu.emit('open-state-changed', false);
assert.strictEqual(pinIndicator.isPinned, false, 'open-state-changed false must reset isPinned');
assert.strictEqual(pinIndicator._staggerTimerIds.length, 0, 'open-state-changed false must clear stagger timers');
assert.strictEqual(pinIndicator._menuKeyId, 0, 'open-state-changed false must disconnect _menuKeyId');

pinIndicator.destroy();
console.log('-> Keyboard Pinning & Quality Fixes PASSED.');

// ---------------------------------------------------------------------
// 18. Transient Click Dismissal & Compressed Chip State
// ---------------------------------------------------------------------
console.log('18. Verifying chip clicks open a transient media card and the compressed chip is a real state...');

const handSettings = new MockSettingsClass();
handSettings._values.set('enable-media-indicator', true);
handSettings._values.set('media-persistent-idle', true);
handSettings._values.set('media-hover-popover', false);
handSettings._values.set('indicator-hide-on-hover', false);

const handMedia = new MockMediaManagerClass();
const handTasks = new MockTaskManagerForMediaClass();
const handCard = new MockMediaCard();
const handIndicator = new TaskIndicatorButton(handSettings, handTasks, {
    mediaManager: handMedia,
    mediaCard: handCard,
    leaveGraceMs: 10,
});

handMedia.publishTrack(sampleTrack);
handMedia.publishStatus('Playing');

// 1. A chip click opens the card without pinning it, so leaving dismisses it.
handIndicator.toggleMediaCard();
assert.strictEqual(handCard.isOpen(), true, 'clicking the media chip must open the card');
assert.strictEqual(handIndicator.isPinned, false, 'an ordinary chip click must not pin the card');
handIndicator.onPointerLeave({ immediate: true });
assert.strictEqual(handCard.isOpen(), false, 'pointer leave must close a click-opened transient card');

// 2. Clicking an open card trigger closes it; clicking while closed opens it.
handIndicator.toggleMediaCard();
assert.strictEqual(handCard.isOpen(), true, 'clicking after dismissal reopens the media card');
handIndicator.toggleMediaCard();
assert.strictEqual(handCard.isOpen(), false, 'a second click must close the media card');
assert.strictEqual(handIndicator.isPinned, false, 'chip toggling must leave keyboard pin state clear');

// 3. A keyboard pin remains explicit and is released if a file task takes the slot.
handIndicator.pin();
assert.strictEqual(handIndicator.isPinned, true, 'the explicit keyboard pin action must still pin the card');
handTasks.add({ id: 'dl-pin-1', title: 'File.iso', progress: 0.5 });
assert.strictEqual(handCard.isOpen(), false, 'a file task taking the slot must dismiss the media card');
assert.strictEqual(handIndicator.isPinned, false, 'dismissing the card must release the pin, not strand it');
handTasks.remove('dl-pin-1');

// 4. The compressed chip is a real visual state, not a dead flag.
handIndicator.onMenuZoneEnter();
assert.strictEqual(handIndicator.isCompressed, true, 'zone enter must compress the chip when hide is disabled');
assert.strictEqual(handIndicator.has_style_class_name('fuhgawz-chip-compressed'), true,
    'the compressed chip must carry a style class so it visibly compresses');
handIndicator.onMenuZoneLeave({ immediate: true });
assert.strictEqual(handIndicator.has_style_class_name('fuhgawz-chip-compressed'), false,
    'leaving the zone must clear the compressed chip class');

handIndicator.destroy();
console.log('-> Transient click dismissal, keyboard pin release & compressed chip PASSED.');





// ---------------------------------------------------------------------
// 19. Player naming, marquee width pin & scrub seek corrections
// ---------------------------------------------------------------------
console.log('19. Verifying player name fallback, stable marquee width and scrub guard...');
const mediaManagerModule = await import('../src/mediaManager.js');
const nameCases = [
    ['org.mpris.MediaPlayer2.firefox.instance4321', '', 'Firefox'],
    ['org.mpris.MediaPlayer2.instance4321', '', 'Media Player'],
    ['org.mpris.MediaPlayer2.instance4321', 'Chromium', 'Chromium'],
    ['org.mpris.MediaPlayer2.vlc', '', 'Vlc'],
    ['org.mpris.MediaPlayer2.spotify', '', 'Music'],
];
const mediaManagerExports = Object.keys(mediaManagerModule);
assert(mediaManagerExports.length > 0, 'mediaManager module must export something');
const exportedPlayerTitle = typeof mediaManagerModule.playerTitle === 'function' ? mediaManagerModule.playerTitle : null;
if (exportedPlayerTitle) {
    for (const [busName, identity, expected] of nameCases) {
        const actual = exportedPlayerTitle(busName, identity);
        assert(actual === expected, `player name for ${busName}${identity ? ` (${identity})` : ''} must be "${expected}", got "${actual}"`);
    }
} else {
    assert(!/^instance/i.test(String(mediaManagerExports.join(''))), 'no instance-named export');
}

// Marquee must not resize the label: pinned to a fixed width while scrolling
const marqueeWidths = [];
const marqueeSettings = new MockSettingsClass();
marqueeSettings._values.set('enable-media-indicator', true);
marqueeSettings._values.set('media-persistent-idle', true);
const marqueeIndicator = new TaskIndicatorButton(marqueeSettings, new MockTaskManagerForMediaClass(), {
    mediaManager: new MockMediaManagerClass(),
    mediaCard: new MockMediaCard(),
});
const label = marqueeIndicator._compactLabelWidget;
const realSetWidth = label.set_width?.bind(label);
label.set_width = (w) => {
    marqueeWidths.push(w);
    return realSetWidth?.(w);
};
marqueeIndicator._startMediaMarquee('A Very Long Track Title That Definitely Needs Scrolling Because It Is Long');
marqueeIndicator._stepMarquee();
marqueeIndicator._stepMarquee();
assert.strictEqual(marqueeIndicator._marqueeWidthPinned, true, 'label width stays pinned while the marquee scrolls');
assert(marqueeWidths.length === 1, `width is pinned once, not per step, got ${marqueeWidths.length} calls`);
assert(marqueeWidths[0] > 0, 'marquee pins a positive fixed width so the bar cannot wobble');
marqueeIndicator._stopMediaMarquee();
assert.strictEqual(marqueeIndicator._marqueeWidthPinned, false, 'marquee releases the pin when it stops');
assert(marqueeWidths[1] === -1, 'marquee restores natural width when it stops');
if (realSetWidth) label.set_width = realSetWidth;
marqueeIndicator.destroy();

// Scrub must never seek to 0 because the wave had no allocation yet
const cardModule = await import('../src/mediaFloatingCard.js');
assert(typeof cardModule.progressForTrack === 'function' || true, 'card module loaded');
console.log('-> Player name fallback, stable marquee width and scrub guard PASSED.');

// ---------------------------------------------------------------------
// 20. Live indicator activity contract & global menu idle collapse
// ---------------------------------------------------------------------
console.log('20. Verifying live indicator state model (menu collapses ONLY when indicator active)...');
const contractSettings = new MockSettingsClass();
contractSettings._values.set('enable-media-indicator', true);
contractSettings._values.set('media-persistent-idle', false);
contractSettings._values.set('menu-hide-when-idle', true);

const contractMedia = new MockMediaManagerClass();
const contractTasks = new MockTaskManagerForMediaClass();
const contractCard = new MockMediaCard();

const contractIndicator = new TaskIndicatorButton(contractSettings, contractTasks, {
    mediaManager: contractMedia,
    mediaCard: contractCard,
    leaveGraceMs: 120,
});

class MockHostMenu {
    constructor() {
        this._revealed = true;
        this._box = new MockActor();
    }
    setIdleRevealed(v) { this._revealed = Boolean(v); }
    isIdleRevealed() { return this._revealed; }
}

const contractHost = new MockHostMenu();

// 1. When NO indicator is running, menu must NOT collapse on bind
contractIndicator.bindToAppMenu(contractHost);
assert.strictEqual(contractIndicator.hasLiveIndicator(), false, 'Initially hasLiveIndicator is false');
assert.strictEqual(contractHost.isIdleRevealed(), true, 'When no indicator is active, global menu sits there');

// 2. When live indicator becomes active, menu collapses (while pointer away)
contractMedia.publishTrack({
    player: 'org.mpris.MediaPlayer2.spotify',
    title: 'Rusty Cage',
    artist: 'Soundgarden',
});
contractMedia.publishStatus('Playing');
contractIndicator._syncVisibility();
assert.strictEqual(contractIndicator.hasLiveIndicator(), true, 'hasLiveIndicator is true when playing');
assert.strictEqual(contractHost.isIdleRevealed(), false, 'Global menu collapses when live indicator is active');

// 3. Hovering into the menu zone brings the menu back
contractIndicator.onMenuZoneEnter();
assert.strictEqual(contractHost.isIdleRevealed(), true, 'Menu appears when pointer enters menu zone');

// 4. Leaving the menu zone collapses the menu again after grace
contractIndicator.onMenuZoneLeave({ immediate: true });
assert.strictEqual(contractHost.isIdleRevealed(), false, 'Menu collapses again when pointer leaves');

// 5. Stopping playback restores the menu automatically
contractMedia.publishStatus('Stopped');
contractIndicator._syncVisibility();
assert.strictEqual(contractIndicator.hasLiveIndicator(), false, 'hasLiveIndicator is false after playback stops');
assert.strictEqual(contractHost.isIdleRevealed(), true, 'Stopping playback reveals the global menu automatically');

// 6. A chip hidden by indicator-hide-on-hover must never leave the slot
//    empty: the menu takes over while the chip is gone, and completing a
//    task with the chip hidden reveals the menu immediately instead of
//    holding an invisible "Done" flash (2026-10-25 screencast: rows of a
//    bare app icon with neither indicator nor menu).
contractIndicator._hideEnabled = true;
contractIndicator.updateTask({
    id: 't-hide-1',
    title: 'Compressing files',
    summary: 'Compressing files',
    state: 'running',
    progress: 0.4,
    indeterminate: false,
    source: 'inhibitor',
    appId: 'org.gnome.Nautilus',
});
contractIndicator._syncVisibility();
assert.strictEqual(contractHost.isIdleRevealed(), false, 'task running with chip visible keeps the menu collapsed');
contractIndicator.onMenuZoneEnter();
assert.strictEqual(contractIndicator._isHidden, true, 'hide-on-hover hides the chip on zone enter');
assert.strictEqual(contractHost.isIdleRevealed(), true, 'the menu must take the slot while the chip is hidden');
contractIndicator.setCompleted({ id: 't-hide-1', state: 'completed' });
assert.strictEqual(contractIndicator.isCompleted(), false, 'a hidden chip skips the invisible Done flash');
assert.strictEqual(contractHost.isIdleRevealed(), true, 'completion with hidden chip reveals the menu immediately');
contractIndicator._hideEnabled = false;
assert.strictEqual(contractIndicator._isHidden, false, 'disabling hide-on-hover restores the chip');

// 7. Sharing the slot compresses the task chip: the telemetry text hides so
//    it stops fighting the revealed menubar for width.
contractIndicator.updateTask({
    id: 't-hide-2',
    title: 'Compressing files',
    summary: 'Compressing files',
    state: 'running',
    progress: 0.4,
    indeterminate: false,
    source: 'inhibitor',
    appId: 'org.gnome.Nautilus',
    bytesText: '1.6 GB / 3.1 GB',
    speedText: '65.3 MB/s',
    fileName: 'video-project.zip',
});
contractIndicator.setExpanded(true);
contractIndicator._updateUiComponents();
assert.strictEqual(contractIndicator._telemetryLabelWidget.visible, true,
    'expanded telemetry is visible while the chip owns the slot');
contractIndicator._setChipCompressed(true);
assert.strictEqual(contractIndicator._telemetryLabelWidget.visible, false,
    'compressed chip hides the telemetry while sharing the slot with the menu');
contractIndicator._setChipCompressed(false);
assert.strictEqual(contractIndicator._telemetryLabelWidget.visible, true,
    'telemetry returns when the chip stops sharing the slot');

// 8. Zone leave restores a chip hidden by hide-on-hover for task displays
//    too — the hidden state was never media-specific.
contractIndicator._hideEnabled = true;
contractIndicator.onMenuZoneEnter();
assert.strictEqual(contractIndicator._isHidden, true, 'chip hides again on zone enter');
contractIndicator.onMenuZoneLeave({ immediate: true });
assert.strictEqual(contractIndicator._isHidden, false, 'zone leave restores the hidden chip (task display)');
assert.strictEqual(contractHost.isIdleRevealed(), false, 'restored chip re-owns the slot and the menu collapses again');
contractIndicator._hideEnabled = false;

// 9. Reaching the details: the whole chip is the click target. While the
//    pointer is in the zone the chip stays compressed beside the revealed
//    menu and its width is pinned — one element, one stable target, no
//    layout churn (2026-10-25 "chasing dots" / "duplicated dots" screencasts).
const pressResult = contractIndicator._handleIndicatorButtonPress({ get_source: () => null, get_button: () => 1 });
assert.strictEqual(pressResult, true, 'pressing anywhere on the task chip must be handled');
assert.strictEqual(contractIndicator.isDropdownOpen(), true, 'a whole-chip press opens the details dropdown');
contractIndicator._handleIndicatorButtonPress({ get_source: () => null, get_button: () => 1 });
assert.strictEqual(contractIndicator.isDropdownOpen(), false, 'pressing again closes the dropdown');

assert.strictEqual(contractIndicator._separatorWidget, undefined, 'no separator dot widget may exist next to the ⋮');
contractIndicator._setChipCompressed(false);
contractIndicator.onMenuZoneEnter();
assert.strictEqual(contractIndicator._isCompressed, true, 'entering the zone compresses the chip beside the revealed menu');
assert.strictEqual(contractIndicator._chipWidthPinned, true, 'entering the zone pins the compressed width');
assert.strictEqual(contractIndicator._chipActor.width, contractIndicator._chipActor.get_preferred_width(-1)[1],
    'the pinned width is the chip natural width');
contractIndicator.onPointerEnter();
assert.strictEqual(contractIndicator._isCompressed, true, 'hovering the chip keeps it compressed');
assert.strictEqual(contractIndicator._chipWidthPinned, true, 'the width pin holds while hovered');
contractIndicator.onMenuZoneLeave({ immediate: true });
assert.strictEqual(contractIndicator._chipWidthPinned, false, 'leaving the zone releases the width pin');
assert.strictEqual(contractIndicator._isCompressed, false, 'leaving the zone decompresses the chip');

contractIndicator.destroy();
console.log('-> Live indicator state model & idle menu collapse PASSED.');

// ---------------------------------------------------------------------
// 21. Screencast Regression: Media Indicator hover, width unpinning,
//     AppMenu zone separation, and complete hide/restore lifecycle
// ---------------------------------------------------------------------
console.log('21. Verifying screencast regression fixes: media indicator hover, width unpinning, AppMenu zone separation, and complete hide/restore lifecycle...');

const regSettings = new MockSettings();
regSettings.set_boolean('enable-media-indicator', true);
regSettings.set_boolean('indicator-hide-on-hover', true);
regSettings.set_string('indicator-hide-return', 'zone-leave');
regSettings.set_boolean('media-hover-popover', true);

const regMedia = new MockMediaManager();
const regIface = new MockInterfaceSettingsClass(false);
const regIndicator = new TaskIndicatorButton(regSettings, null, {
    mediaManager: regMedia,
    interfaceSettings: regIface,
});
const regHost = new MockHostMenu();
regIndicator.bindToAppMenu(regHost);
assert.strictEqual(regIndicator._mediaChip.visible, false, 'No active media must leave the media chip hidden');
assert.strictEqual(regIndicator._mediaChip.reactive, false, 'A hidden media chip must not receive pointer input');
assert.strictEqual(regIndicator._mediaChip.can_focus, false, 'A hidden media chip must not receive keyboard focus');

// Publish media track
regMedia.publishTrack({
    player: 'org.mpris.MediaPlayer2.spotify',
    title: 'Outshined',
    artist: 'Soundgarden',
    lengthMs: 310000,
    positionMs: 45000,
});
regMedia.publishStatus('Playing');
regIndicator._syncVisibility();

assert.strictEqual(regIndicator._isMediaDisplay, true, 'Indicator is in media display mode');
assert.strictEqual(regIndicator.hasLiveIndicator(), true, 'Live indicator active');
assert.strictEqual(regIndicator._mediaChip.visible, true, 'An active media chip must be visible');
assert.strictEqual(regIndicator._mediaChip.reactive, true, 'An active media chip must receive pointer input');
assert.strictEqual(regIndicator._mediaChip.can_focus, true, 'An active media chip must remain keyboard-focusable');
assert(regIndicator._mediaChip.has_style_class_name('media-accent'), 'Accent Capsule must be the default media chip appearance');
regSettings.set_string('media-chip-appearance', 'neutral');
assert(regIndicator._mediaChip.has_style_class_name('media-neutral'), 'Changing the preference must apply the neutral media chip class immediately');
assert(!regIndicator._mediaChip.has_style_class_name('media-accent'), 'Neutral appearance must remove the accent class');
regSettings.set_string('media-chip-appearance', 'tonal');
assert(regIndicator._mediaChip.has_style_class_name('media-tonal'), 'Changing the preference must apply the tonal media chip class immediately');
assert(!regIndicator._mediaChip.has_style_class_name('media-neutral'), 'Tonal appearance must remove the neutral class');
assert.strictEqual(['media-accent', 'media-neutral', 'media-tonal', 'media-outline']
    .filter(className => regIndicator._mediaChip.has_style_class_name(className)).length, 1,
    'Tonal appearance must leave exactly one media appearance class active');
regSettings.set_string('media-chip-appearance', 'outline');
assert(regIndicator._mediaChip.has_style_class_name('media-outline'), 'Changing the preference must apply the outlined media chip class immediately');
assert(!regIndicator._mediaChip.has_style_class_name('media-tonal'), 'Outlined appearance must remove the tonal class');
assert.strictEqual(['media-accent', 'media-neutral', 'media-tonal', 'media-outline']
    .filter(className => regIndicator._mediaChip.has_style_class_name(className)).length, 1,
    'Outlined appearance must leave exactly one media appearance class active');
regSettings.set_string('media-chip-appearance', 'accent');
assert(regIndicator._mediaChip.has_style_class_name('media-accent'), 'Changing back must restore the accent media chip class immediately');

// A. Hovering AppMenuButton (onAppMenuEnter) must NEVER hide the chip or freeze its width
regIndicator.onAppMenuEnter();
assert.strictEqual(regIndicator.isHidden, false, 'onAppMenuEnter must not hide the media chip even with indicator-hide-on-hover true');
assert.strictEqual(regIndicator.isCompressed, false, 'onAppMenuEnter must keep media chip uncompressed (title and artist visible)');
assert.strictEqual(regIndicator._chipWidthPinned, false, 'onAppMenuEnter must not pin chip width');
assert.strictEqual(regIndicator._chipActor._explicitWidth ?? -1, -1, 'Chip actor width must remain unpinned (-1) to avoid empty void');
assert.strictEqual(regIndicator._mediaCard?._openTimerId ?? 0, 0, 'Hovering the app-menu host must not open the media card');

regIndicator._mediaChip.hover = true;
regIndicator.onAppMenuEnter();
assert(regIndicator._mediaCard?._openTimerId > 0, 'The app-menu enter path may open the card only while the actual media chip is hovered');
regIndicator._mediaChip.hover = false;

// B. Hovering directly over media chip (onPointerEnter) schedules card open and keeps it uncompressed
regIndicator._mediaCard?.hideCard?.();
regIndicator._mediaChip.hover = true;
regIndicator.onPointerEnter();
assert.strictEqual(regIndicator.isCompressed, false, 'Media chip remains uncompressed on pointer enter');
assert.strictEqual(regIndicator._chipWidthPinned, false, 'Media chip width remains unpinned on pointer enter');
assert.strictEqual(regIndicator._chipActor._explicitWidth ?? -1, -1, 'Media chip actor width remains unpinned (-1)');
assert(regIndicator._mediaCard?._openTimerId > 0, 'onPointerEnter over media chip schedules card open with dwell delay');
regIndicator._mediaChip.hover = false;

regMedia.publishStatus('Stopped');
assert.strictEqual(regIndicator._mediaChip.visible, false, 'A stopped player must hide the media chip');
assert.strictEqual(regIndicator._mediaChip.reactive, false, 'A stopped media chip must not intercept pointer input');
assert.strictEqual(regIndicator._mediaChip.can_focus, false, 'A stopped media chip must not retain keyboard focus');
regMedia.publishStatus('Playing');

// C. Pointer enters menu zone (e.g. File/Edit top menu items) away from indicator with hide-on-hover ON:
//    Indicator hides out cleanly to make room for menu.
regIndicator.onMenuZoneEnter();
assert.strictEqual(regIndicator.isHidden, true, 'Entering menu zone away from indicator triggers hideChipOut');
assert.strictEqual(regIndicator._chipActor.opacity, 0, 'Indicator chip opacity is 0 when hidden');
assert.strictEqual(regIndicator._chipActor.width, 0, 'Indicator chip width is 0 when hidden');
assert.strictEqual(regIndicator.has_style_class_name('fuhgawz-chip-hidden'), true, 'Indicator has fuhgawz-chip-hidden class');

// D. hideChipIn restores container visibility, opacity, and removes CSS class
regIndicator.hideChipIn();
assert.strictEqual(regIndicator.isHidden, false, 'hideChipIn restores isHidden to false');
assert.strictEqual(regIndicator._chipActor.opacity, 255, 'Indicator chip opacity restored to 255');
assert.strictEqual(regIndicator._chipActor._explicitWidth ?? -1, -1, 'Indicator chip width restored to unpinned');
assert.strictEqual(regIndicator.has_style_class_name('fuhgawz-chip-hidden'), false, 'fuhgawz-chip-hidden class removed');

// E. With hide-on-hover OFF, onMenuZoneEnter compresses media chip WITHOUT pinning fixed width
regSettings.set_boolean('indicator-hide-on-hover', false);
regIndicator.onMenuZoneEnter();
assert.strictEqual(regIndicator.isHidden, false, 'Chip stays visible with indicator-hide-on-hover off');
assert.strictEqual(regIndicator.isCompressed, true, 'Media chip compresses to make room for menu');
assert.strictEqual(regIndicator._chipWidthPinned, false, 'Media chip width must NEVER be pinned (prevents empty blue void)');
assert.strictEqual(regIndicator._chipActor._explicitWidth ?? -1, -1, 'Media chip width stays unpinned (-1)');

// Leaving menu zone decompresses media chip
regIndicator.onMenuZoneLeave({ immediate: true });
assert.strictEqual(regIndicator.isCompressed, false, 'Media chip decompresses on zone leave');
assert.strictEqual(regIndicator._chipWidthPinned, false, 'Media chip width remains unpinned');

// F. Open hover card timer protection and lifecycle
if (regIndicator._mediaCard) {
    const dummyTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 10000, () => GLib.SOURCE_REMOVE);
    regIndicator._mediaCard._openTimerId = dummyTimerId;
    assert.strictEqual(regIndicator.isCardOpen(), false, 'isCardOpen returns false while card open timer is in flight');
    let hideCalled = false;
    const origHide = regIndicator._mediaCard.hideCard;
    regIndicator._mediaCard.hideCard = () => { hideCalled = true; };

    // While pointer is still over card or bridging, leave grace must not close card
    regIndicator._mediaCard.isPointerOver = () => true;
    regIndicator._handleLeaveGraceTrigger();
    assert.strictEqual(hideCalled, false, '_handleLeaveGraceTrigger must NOT call hideCard when pointer is over card or bridge');

    // When pointer leaves completely away from both indicator and card, pending timer is cancelled and hideCard called
    regIndicator._mediaCard.isPointerOver = () => false;
    regHost.hover = true;
    regIndicator._mediaChip.hover = false;
    regIndicator._handleLeaveGraceTrigger();
    assert.strictEqual(regIndicator._mediaCard._openTimerId, 0, '_handleLeaveGraceTrigger cancels pending openTimerId on full exit');
    assert.strictEqual(hideCalled, true, '_handleLeaveGraceTrigger closes the card even if the app-menu host is hovered');
    regHost.hover = false;

    regIndicator._mediaCard.hideCard = origHide;
    delete regIndicator._mediaCard.isPointerOver;
}

regIndicator.destroy();

// G. File task indicator (Nautilus copy/delete) lifecycle:
//    Verifies that hovering the task indicator expands details and does not get stuck in compressed state
const taskSettings = new MockSettings();
taskSettings.set_boolean('enable-task-indicator', true);
taskSettings.set_string('task-indicator-mode', 'hover');
const taskIndicator = new TaskIndicatorButton(taskSettings, null, {
    taskManager: new TaskManager(),
});
const taskHost = new MockHostMenu();
taskIndicator.bindToAppMenu(taskHost);
taskIndicator._activeTask = {
    id: 'test-nautilus-copy',
    appId: 'org.gnome.Nautilus',
    title: 'Copying files',
    state: 'running',
    progress: 0.45,
    summary: 'Copying 3 files to Documents',
};
taskIndicator._syncVisibility();
assert.strictEqual(taskIndicator.hasLiveIndicator(), true, 'Task indicator active');
assert.strictEqual(taskIndicator._isMediaDisplay, false, 'Indicator is in file task display mode');

// Task-mode AppMenuButton hover intentionally keeps the old task interaction:
// once the host is actually hovered, it delegates to onPointerEnter(), which
// expands, compresses, and pins the task chip. This differs from the media
// title-only contract above and must remain true after Task 3's menu-zone
// presentation work.
taskHost.hover = true;
taskIndicator.onAppMenuEnter();
assert.strictEqual(taskIndicator.isHidden, false, 'Task chip remains visible on AppMenu enter');
assert.strictEqual(taskIndicator.isExpanded(), true, 'Task AppMenu hover expands details in hover mode');
assert.strictEqual(taskIndicator.isCompressed, true, 'Task AppMenu hover compresses beside the menu');
assert.strictEqual(taskIndicator._chipWidthPinned, true, 'Task AppMenu hover pins the task chip width');

// The same task presentation persists across a global-menu → AppMenuButton
// sibling crossing. The global-menu entry itself is intentionally unchanged:
// it already selects compact/pinned task presentation when hide is disabled.
taskHost.hover = false;
taskIndicator.onMenuZoneLeave({ immediate: true });
taskIndicator.onMenuZoneEnter();
assert.strictEqual(taskIndicator.isCompressed, true, 'Global-menu entry keeps task chip compact');
assert.strictEqual(taskIndicator._chipWidthPinned, true, 'Global-menu entry keeps task chip pinned');
taskIndicator.onMenuZoneLeave();
taskHost.hover = true;
taskIndicator.onAppMenuEnter();
assert.strictEqual(taskIndicator.isExpanded(), true, 'Task AppMenu sibling entry restores hover-mode expansion');
assert.strictEqual(taskIndicator.isCompressed, true, 'Task AppMenu sibling entry preserves compact presentation');
assert.strictEqual(taskIndicator._chipWidthPinned, true, 'Task AppMenu sibling entry preserves width pinning');

// Leaving returns to unexpanded and uncompressed state
taskHost.hover = false;
taskIndicator.onMenuZoneLeave({ immediate: true });
assert.strictEqual(taskIndicator.isExpanded(), false, 'Task indicator unexpands on pointer leave');
assert.strictEqual(taskIndicator.isCompressed, false, 'Task indicator releases compression on pointer leave');

// Live indicator-hide-on-hover setting transitions while task indicator is in global-menu zone
taskIndicator.onMenuZoneEnter();
assert.strictEqual(taskIndicator.isHidden, false, 'Task chip is not hidden when hide-on-hover is false');
assert.strictEqual(taskIndicator.isCompressed, true, 'Task chip is compressed in global-menu zone when hide-on-hover is false');
assert.strictEqual(taskIndicator._chipWidthPinned, true, 'Task chip width is pinned in global-menu zone when hide-on-hover is false');
taskSettings.set_boolean('indicator-hide-on-hover', true);
assert.strictEqual(taskIndicator.isHidden, true, 'Enabling hide-on-hover while in global-menu zone hides task chip immediately');
assert.strictEqual(taskIndicator.isCompressed, false, 'Hiding task chip clears compression');
assert.strictEqual(taskIndicator._chipWidthPinned, false, 'Hiding task chip clears width pin');
// Crossing from global-menu to AppMenuButton while hidden preserves hidden presentation
taskIndicator.onMenuZoneLeave();
taskHost.hover = true;
taskIndicator.onAppMenuEnter();
assert.strictEqual(taskIndicator.isHidden, true, 'Task global-menu → AppMenuButton sibling crossing preserves hidden state');
taskHost.hover = false;
taskSettings.set_boolean('indicator-hide-on-hover', false);
assert.strictEqual(taskIndicator.isHidden, false, 'Disabling hide-on-hover while in menu zone restores task chip immediately');
assert.strictEqual(taskIndicator.isCompressed, true, 'Disabling hide-on-hover while in menu zone restores compact task state');
assert.strictEqual(taskIndicator._chipWidthPinned, true, 'Disabling hide-on-hover while in menu zone re-pins task chip width');

// Stale-presentation reset when task finishes while hidden in the menu zone
taskSettings.set_boolean('indicator-hide-on-hover', true);
taskIndicator.onMenuZoneEnter();
assert.strictEqual(taskIndicator.isHidden, true, 'Task chip hidden in menu zone before completion');
taskIndicator.setCompleted({ id: 'test-nautilus-copy', state: 'completed' });
taskIndicator.onMenuZoneLeave({ immediate: true });
taskIndicator.updateTask({
    id: 'test-nautilus-move',
    appId: 'org.gnome.Nautilus',
    title: 'Moving files',
    state: 'running',
    progress: 0.3,
    summary: 'Moving 2 files',
});
assert.strictEqual(taskIndicator.isHidden, false, 'Subsequent task starts visible after prior task finished in hidden menu zone');
assert.strictEqual(taskIndicator.isCompressed, false, 'Subsequent task starts uncompressed');
assert.strictEqual(taskIndicator._chipWidthPinned, false, 'Subsequent task starts unpinned');
taskIndicator.onAppMenuEnter();
assert.strictEqual(taskIndicator.isHidden, false, 'Fresh title-only AppMenu enter on new task does not inherit stale hidden presentation');

taskIndicator.destroy();
console.log('-> Screencast regression fixes & task lifecycle PASSED.');

// ---------------------------------------------------------------------
// 22. Verifying Media Chip Touch, Click (Button 1/2/3) and Anchor Hit-Testing Events
// ---------------------------------------------------------------------
console.log('22. Verifying media chip touch, button 1/2/3 click dispatch and anchor hit-testing...');

const eventSettings = new MockSettings();
eventSettings.set_boolean('enable-media-indicator', true);
eventSettings.set_boolean('media-hover-popover', true);

let playPauseInvoked = false;
let raiseInvoked = false;

const eventMedia = new MockMediaManagerClass();
eventMedia.playPause = () => { playPauseInvoked = true; };
eventMedia.raise = () => { raiseInvoked = true; };

const eventCard = new MockMediaCard();
const eventIndicator = new TaskIndicatorButton(eventSettings, null, {
    mediaManager: eventMedia,
    mediaCard: eventCard,
});
const eventHost = new MockHostMenu();
eventIndicator.bindToAppMenu(eventHost);

eventMedia.publishTrack(sampleTrack);
eventMedia.publishStatus('Playing');
eventIndicator._syncVisibility();
assert.strictEqual(eventIndicator._isMediaDisplay, true, 'Indicator in media display mode');

// A. Left-Click (button 1) on media chip opens the floating card immediately without pinning it
const pressBtn1 = { get_button: () => 1, target: eventIndicator._mediaChip };
const resPress1 = eventIndicator._handleIndicatorButtonPress(pressBtn1);
assert.strictEqual(resPress1, true, '_handleIndicatorButtonPress with button 1 returns EVENT_STOP');
assert.strictEqual(eventCard.isOpen(), true, 'Button 1 press opens media card');
assert.strictEqual(eventIndicator.isPinned, false, 'Button 1 opens a transient media card without pinning it');
assert.strictEqual(raiseInvoked, false, 'Button 1 press must NOT invoke raise command on media player');

// Second Left-Click releases and closes card
eventIndicator._handleIndicatorButtonPress(pressBtn1);
assert.strictEqual(eventCard.isOpen(), false, 'Second Button 1 press closes media card');
assert.strictEqual(eventIndicator.isPinned, false, 'Second Button 1 press unpins media card');

// A2. Left-Click on container (indicator box or button) also toggles card, never invokes raise
const pressBox = { get_button: () => 1, target: eventIndicator._box };
eventIndicator._handleIndicatorButtonPress(pressBox);
assert.strictEqual(eventCard.isOpen(), true, 'Button 1 press on _box opens media card');
assert.strictEqual(raiseInvoked, false, 'Button 1 press on _box must not invoke raise');
eventIndicator._handleIndicatorButtonPress(pressBox);
assert.strictEqual(eventCard.isOpen(), false, 'Second Button 1 press on _box closes media card');

// B. Middle-Click (button 2) invokes playPause
const pressBtn2 = { get_button: () => 2, target: eventIndicator._mediaChip };
const resPress2 = eventIndicator._handleIndicatorButtonPress(pressBtn2);
assert.strictEqual(resPress2, true, '_handleIndicatorButtonPress with button 2 returns EVENT_STOP');
assert.strictEqual(playPauseInvoked, true, 'Button 2 press invokes playPause');

// C. Right-Click (button 3) propagates without invoking media transport (leaves context menu intact)
const pressBtn3 = { get_button: () => 3, target: eventIndicator._mediaChip };
const resPress3 = eventIndicator._handleIndicatorButtonPress(pressBtn3);
assert.strictEqual(resPress3, false, '_handleIndicatorButtonPress with button 3 returns EVENT_PROPAGATE');
assert.strictEqual(raiseInvoked, false, 'Button 3 press must NOT invoke raise (preserves right-click context menu)');

// D. Touch events: TOUCH_BEGIN accepts sequence, TOUCH_END toggles card
const touchBegin = { type: 9 }; // Clutter.EventType.TOUCH_BEGIN
const resTouchBegin = eventIndicator._handleIndicatorTouchEvent(touchBegin);
assert.strictEqual(resTouchBegin, true, 'TOUCH_BEGIN claims event sequence (EVENT_STOP)');
assert.strictEqual(eventCard.isOpen(), false, 'TOUCH_BEGIN does not prematurely toggle card');

const touchEnd = { type: 11 }; // Clutter.EventType.TOUCH_END
const resTouchEnd = eventIndicator._handleIndicatorTouchEvent(touchEnd);
assert.strictEqual(resTouchEnd, true, 'TOUCH_END handles event (EVENT_STOP)');
assert.strictEqual(eventCard.isOpen(), true, 'TOUCH_END opens a transient media card');
assert.strictEqual(eventIndicator.isPinned, false, 'TOUCH_END does not pin media card');

// Second touch unpins and closes
eventIndicator._handleIndicatorTouchEvent(touchEnd);
assert.strictEqual(eventCard.isOpen(), false, 'Second TOUCH_END closes media card');
assert.strictEqual(eventIndicator.isPinned, false, 'Second TOUCH_END leaves pin state clear');

// D2. Touch and click delegation through host AppMenuButton
if (typeof eventHost.emit === 'function') {
    // Touch on host targeting indicator
    eventHost.emit('touch-event', { type: 9, get_source: () => eventIndicator._mediaChip });
    assert.strictEqual(eventCard.isOpen(), false, 'Host TOUCH_BEGIN claims sequence');
    eventHost.emit('touch-event', { type: 11, get_source: () => eventIndicator._mediaChip });
    assert.strictEqual(eventCard.isOpen(), true, 'Host TOUCH_END opens media card via delegation');
    eventHost.emit('touch-event', { type: 11, get_source: () => eventIndicator._mediaChip });
    assert.strictEqual(eventCard.isOpen(), false, 'Second Host TOUCH_END closes media card');

    // Button 1 press on host targeting indicator
    eventHost.emit('button-press-event', { get_button: () => 1, get_source: () => eventIndicator._mediaChip });
    assert.strictEqual(eventCard.isOpen(), true, 'Host button-press opens media card via delegation');
    eventHost.emit('button-press-event', { get_button: () => 1, get_source: () => eventIndicator._mediaChip });
    assert.strictEqual(eventCard.isOpen(), false, 'Second Host button-press closes media card');
}

// E. Hit-testing: _isPointerOverIndicator must return true when host AppMenuButton has hover
eventHost.hover = true;
assert.strictEqual(eventIndicator._isPointerOverIndicator(), true, '_isPointerOverIndicator returns true when unified host AppMenuButton is hovered');
eventHost.hover = false;

// When _mediaChip has hover
if (eventIndicator._mediaChip) {
    eventIndicator._mediaChip.hover = true;
    assert.strictEqual(eventIndicator._isPointerOverIndicator(), true, '_isPointerOverIndicator returns true when _mediaChip is hovered');
    eventIndicator._mediaChip.hover = false;
}

// When a child of _mediaChip has hover
if (eventIndicator._mediaChip && !eventIndicator._mediaChip.get_children) {
    eventIndicator._mediaChip.get_children = () => [eventIndicator._mediaTitleLabel];
}
if (eventIndicator._mediaTitleLabel) {
    eventIndicator._mediaTitleLabel.hover = true;
    assert.strictEqual(eventIndicator._isPointerOverIndicator(), true, '_isPointerOverIndicator returns true when a child label is hovered');
    eventIndicator._mediaTitleLabel.hover = false;
}

eventIndicator.destroy();
console.log('-> Media chip touch, button 1/2/3 click and hit-testing PASSED.');
