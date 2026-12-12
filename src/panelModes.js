/**
 * Ordered panel view modes cycled by left-panel scroll events.
 * App identity remains outside this mode list and is governed solely by window focus.
 *
 * @type {readonly ['menu', 'mpris', 'tasks', 'metrics']}
 */
export const PANEL_MODES = Object.freeze(['menu', 'mpris', 'tasks', 'metrics']);

/**
 * Compute the next panel mode in the four-mode cycle.
 *
 * @param {string} currentMode
 * @param {-1|1} direction - 1 for wheel down (forward), -1 for wheel up (reverse).
 * @returns {'menu'|'mpris'|'tasks'|'metrics'}
 */
export function nextPanelMode(currentMode, direction = 1) {
    const index = PANEL_MODES.indexOf(currentMode);
    if (index === -1)
        return 'menu';

    const step = direction === -1 ? -1 : direction === 1 ? 1 : 0;
    if (step === 0)
        return PANEL_MODES[index];

    return PANEL_MODES[(index + step + PANEL_MODES.length) % PANEL_MODES.length];
}
