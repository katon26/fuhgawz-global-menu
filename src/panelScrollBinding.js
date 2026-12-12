/**
 * Capture panel scroll routing before hit testing, so it works over empty
 * panel space even when no panel button (including System Menu) is enabled.
 *
 * @param {import('gi://Clutter').Stage|null} stage
 * @param {(event: unknown) => unknown} callback
 * @returns {() => void} Idempotent cleanup function.
 */
export function bindPanelScrollCapture(stage, callback) {
    if (!stage || typeof stage.connect !== 'function' || typeof callback !== 'function')
        return () => {};

    const signalId = stage.connect('captured-event', (_stage, event) => callback(event));
    let cleaned = false;

    return () => {
        if (cleaned)
            return;
        cleaned = true;
        stage.disconnect(signalId);
    };
}

/**
 * Accept vertical-wheel routing only on the left side of the top panel.
 * The panel root remains a valid target when optional menu buttons are absent.
 *
 * @param {import('gi://St').Widget|null} panel
 * @param {unknown} event
 * @param {[number, number]|null} pointerCoordinates
 * @returns {boolean}
 */
export function isPanelMenuScrollEvent(panel, event, pointerCoordinates = null) {
    let x = NaN;
    let y = NaN;
    try {
        const coordinates = event?.get_coords?.();
        x = Number(coordinates?.[0]);
        y = Number(coordinates?.[1]);
    } catch (e) {}
    if (!Number.isFinite(x))
        x = Number(pointerCoordinates?.[0]);
    if (!Number.isFinite(y))
        y = Number(pointerCoordinates?.[1]);

    if (!Number.isFinite(x) || !Number.isFinite(y) || !panel)
        return false;

    const actorBounds = actor => {
        if (!actor || actor.visible === false || actor.mapped === false)
            return null;
        try {
            const position = actor?.get_transformed_position?.();
            const size = actor?.get_transformed_size?.();
            const actorX = Number(position?.[0]);
            const actorY = Number(position?.[1]);
            const width = Number(size?.[0]);
            const height = Number(size?.[1]);
            return [actorX, actorY, width, height].every(Number.isFinite) && (width > 0 || height > 0)
                ? { x: actorX, y: actorY, width, height }
                : null;
        } catch (e) {
            return null;
        }
    };

    const panelActor = panel.actor ?? panel;
    const panelBounds = actorBounds(panelActor);
    if (!panelBounds || panelBounds.width <= 0 || panelBounds.height <= 0 ||
        y < panelBounds.y - 2 || y >= panelBounds.y + panelBounds.height + 2) {
        return false;
    }

    const leftBounds = actorBounds(panel._leftBox);
    const centerBounds = actorBounds(panel._centerBox);
    const rightBounds = actorBounds(panel._rightBox);

    if (leftBounds && centerBounds && leftBounds.x > centerBounds.x)
        return false;
    if (leftBounds && rightBounds && leftBounds.x > rightBounds.x)
        return false;
    if (centerBounds && rightBounds && centerBounds.x > rightBounds.x)
        return false;

    const leftEdge = panelBounds.x;
    // GNOME's center box separates the menu area from the clock/status area.
    // If it is unavailable, use the panel midpoint rather than swallowing
    // scrolls across the entire top bar.
    let centerEdge = centerBounds?.x;
    if (!Number.isFinite(centerEdge) || centerEdge <= leftEdge) {
        centerEdge = panelBounds.x + panelBounds.width / 2;
        if (rightBounds && rightBounds.x > leftEdge && centerEdge > rightBounds.x)
            centerEdge = rightBounds.x;
    }

    if (![leftEdge, centerEdge].every(Number.isFinite) || centerEdge <= leftEdge)
        return false;
    if (rightBounds && centerEdge > rightBounds.x)
        return false;

    return x >= leftEdge - 2 && x < centerEdge;
}
