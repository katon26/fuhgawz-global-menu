import { bindPanelScrollActor } from '../src/panelScrollBinding.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`Assertion failed: ${message}`);
}

class MockActor {
    constructor(reactive = false) {
        this.reactive = reactive;
        this.handlers = new Map();
        this.nextId = 1;
    }

    connect(signal, callback) {
        const id = this.nextId++;
        this.handlers.set(id, { signal, callback });
        return id;
    }

    disconnect(id) {
        this.handlers.delete(id);
    }

    emit(signal, event) {
        for (const handler of this.handlers.values()) {
            if (handler.signal === signal)
                handler.callback(this, event);
        }
    }
}

const actor = new MockActor(false);
let forwarded = 0;
const cleanup = bindPanelScrollActor(actor, event => {
    forwarded++;
    return event;
});

assert(actor.reactive, 'binding must make a non-reactive panel actor reactive');
const wheelEvent = { direction: 'down' };
actor.emit('scroll-event', wheelEvent);
assert(forwarded === 1, 'one wheel event must be forwarded once');
cleanup();
assert(!actor.reactive, 'cleanup must restore the actor original reactive value');
actor.emit('scroll-event', wheelEvent);
assert(forwarded === 1, 'cleanup must disconnect the scroll callback');
cleanup();
assert(!actor.reactive, 'repeated cleanup must be harmless');

const alreadyReactiveActor = new MockActor(true);
bindPanelScrollActor(alreadyReactiveActor, () => {} )();
assert(alreadyReactiveActor.reactive, 'cleanup must preserve an actor that was already reactive');

console.log('Panel scroll binding tests passed.');
