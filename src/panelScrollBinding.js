/**
 * Bind panel-wide scroll routing to a stable actor and restore its original
 * hit-test setting when the owner is torn down.
 *
 * @param {import('gi://Clutter').Actor|null} actor
 * @param {(event: unknown) => unknown} callback
 * @returns {() => void} Idempotent cleanup function.
 */
export function bindPanelScrollActor(actor, callback) {
    if (!actor || typeof actor.connect !== 'function' || typeof callback !== 'function')
        return () => {};

    const originalReactive = Boolean(actor.reactive);
    actor.reactive = true;
    const signalId = actor.connect('scroll-event', (_actor, event) => callback(event));
    let cleaned = false;

    return () => {
        if (cleaned)
            return;
        cleaned = true;
        try {
            actor.disconnect(signalId);
        } finally {
            actor.reactive = originalReactive;
        }
    };
}
