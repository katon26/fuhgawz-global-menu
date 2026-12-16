/**
 * Ordered panel view modes cycled by left-panel scroll events.
 * App identity remains outside this mode list and is governed solely by window focus.
 *
 * @type {readonly ['menu', 'mpris', 'tasks', 'metrics']}
 */
export const PANEL_MODES = Object.freeze(['menu', 'mpris', 'tasks', 'metrics']);
const DOCKED_METRICS_PANEL_MODES = Object.freeze(['menu', 'mpris', 'tasks']);

/**
 * Return the ordered panel mode list for the current layout configuration.
 *
 * @param {object} [options]
 * @param {boolean} [options.excludeMetrics=false] - Omit 'metrics' when right-docked.
 * @returns {readonly string[]}
 */
export function getActivePanelModes({ excludeMetrics = false } = {}) {
    return excludeMetrics ? DOCKED_METRICS_PANEL_MODES : PANEL_MODES;
}

/**
 * Compute the next panel mode in the active mode cycle.
 *
 * @param {string} currentMode
 * @param {-1|1} direction - 1 for wheel down (forward), -1 for wheel up (reverse).
 * @param {readonly string[]} [modes=PANEL_MODES] - Ordered modes to cycle through.
 * @returns {string}
 */
export function nextPanelMode(currentMode, direction = 1, modes = PANEL_MODES) {
    const activeModes = Array.isArray(modes) && modes.length > 0 ? modes : PANEL_MODES;
    const index = activeModes.indexOf(currentMode);
    if (index === -1)
        return activeModes[0] ?? 'menu';

    const step = direction === -1 ? -1 : direction === 1 ? 1 : 0;
    if (step === 0)
        return activeModes[index];

    return activeModes[(index + step + activeModes.length) % activeModes.length];
}
