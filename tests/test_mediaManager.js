import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { MediaManager, MPRIS_PLAYER_INTERFACE, MPRIS_OBJECT_PATH, extractFilenameFromUri } from '../src/mediaManager.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`Assertion failed: ${message}`);
}

class MockSettings {
    constructor() {
        this.values = new Map([['media-spotify-priority', true]]);
        this.handlers = new Map();
        this.nextId = 1;
    }

    get_boolean(key) { return this.values.get(key) ?? false; }

    set_boolean(key, value) {
        this.values.set(key, value);
        for (const handler of this.handlers.values())
            handler(key);
    }

    connect(_signal, handler) {
        const id = this.nextId++;
        this.handlers.set(id, handler);
        return id;
    }

    disconnect(id) { this.handlers.delete(id); }
}

class FakeBus {
    constructor() {
        this.subscriptions = new Map();
        this.watchers = new Map();
        this.calls = [];
        this.initialProperties = null;
        this.getPositionReply = null;
        this.nextId = 1;
        this.unsubscribed = [];
        this.unwatched = [];
    }

    signal_subscribe(sender, iface, signal, path, _arg0, _flags, callback) {
        const id = this.nextId++;
        this.subscriptions.set(id, { sender, iface, signal, path, callback });
        return id;
    }

    signal_unsubscribe(id) {
        this.unsubscribed.push(id);
        this.subscriptions.delete(id);
    }

    watch_name(name, _flags, appeared, vanished) {
        const id = this.nextId++;
        this.watchers.set(id, { name, appeared, vanished });
        return id;
    }

    unwatch_name(id) {
        this.unwatched.push(id);
        this.watchers.delete(id);
    }

    emit(sender, iface, signal, path, params) {
        for (const subscription of this.subscriptions.values()) {
            if (subscription.signal === signal && subscription.path === path &&
                (!subscription.iface || subscription.iface === iface) &&
                (!subscription.sender || subscription.sender === sender)) {
                subscription.callback(this, sender, path, iface, signal, params);
            }
        }
    }

    call(busName, path, iface, method, params, _replyType, _flags, _timeout, _cancellable, callback) {
        this.calls.push({ busName, path, iface, method, params });
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            let result;
            if (method === 'GetAll')
                result = new GLib.Variant('(a{sv})', [this.initialProperties ?? {}]);
            else if (method === 'Get')
                result = new GLib.Variant('(v)', [new GLib.Variant('x', this.getPositionReply ?? 0)]);
            else
                result = new GLib.Variant('()', []);
            callback(this, { result });
            return GLib.SOURCE_REMOVE;
        });
    }

    call_finish(result) {
        if (result.error)
            throw result.error;
        return result.result;
    }
}

function metadata(title, artist, trackNumber = 1) {
    return new GLib.Variant('a{sv}', {
        'mpris:trackid': new GLib.Variant('o', `/org/mpris/MediaPlayer2/track/${trackNumber}`),
        'xesam:title': new GLib.Variant('s', title),
        'xesam:artist': new GLib.Variant('as', Array.isArray(artist) ? artist : [artist]),
        'xesam:album': new GLib.Variant('s', 'Superunknown'),
        'mpris:artUrl': new GLib.Variant('s', 'file:///tmp/flower.jpg'),
        'mpris:length': new GLib.Variant('x', 4_200_000),
    });
}

function propertiesChanged(bus, owner, values, invalidated = [], iface = MPRIS_PLAYER_INTERFACE) {
    const params = new GLib.Variant('(sa{sv}as)', [iface, values, invalidated]);
    bus.emit(owner, 'org.freedesktop.DBus.Properties', 'PropertiesChanged', MPRIS_OBJECT_PATH, params);
}

function announce(bus, wellKnown, owner) {
    const params = new GLib.Variant('(sss)', [wellKnown, '', owner]);
    bus.emit('org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
        '/org/freedesktop/DBus', params);
}

console.log('Testing MediaManager headless MPRIS ingestion and priority engine...');

// A player already in the session when the extension starts may not re-emit its properties.
const startupBus = new FakeBus();
startupBus.initialProperties = {
    Metadata: metadata('Already Playing', 'Startup Artist', 77),
    PlaybackStatus: new GLib.Variant('s', 'Playing'),
};
const startupManager = new MediaManager(null, {
    dbusConnection: startupBus,
    cacheFile: GLib.build_filenamev([GLib.dir_make_tmp('fuhgawz-media-startup-XXXXXX'), 'recent.json']),
    discoverPlayers: false,
});
announce(startupBus, 'org.mpris.MediaPlayer2.spotify', ':1.39');
await new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 10, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});
assert(startupBus.calls.some(call => call.method === 'GetAll'), 'adding a player must fetch its current MPRIS properties');
assert(startupManager.getActiveTrack()?.title === 'Already Playing', 'an already-playing player must be visible immediately after discovery');
startupManager.destroy();

const cacheRoot = GLib.dir_make_tmp('fuhgawz-media-manager-XXXXXX');
const bus = new FakeBus();
const settings = new MockSettings();
const manager = new MediaManager(settings, {
    dbusConnection: bus,
    cacheFile: GLib.build_filenamev([cacheRoot, 'recent-tracks.json']),
    artCacheDir: GLib.build_filenamev([cacheRoot, 'media-art']),
    discoverPlayers: false,
    positionPollEnabled: false,
});

assert(manager.getActiveTrack() === null, 'initial active track must be null');
assert(manager.getPlaybackStatus() === 'Stopped', 'initial playback status must be Stopped');
assert(manager.getRecentTracks().length === 0, 'initial recent track list must be empty');
assert(bus.subscriptions.size >= 2, 'must subscribe to PropertiesChanged and NameOwnerChanged');
assert([...bus.watchers.values()].some(({ name }) => name === 'org.mpris.MediaPlayer2.spotify'),
    'must watch Spotify for immediate player lifecycle updates');

const metadataLessOwner = ':1.42';
announce(bus, 'org.mpris.MediaPlayer2.celluloid', metadataLessOwner);
propertiesChanged(bus, metadataLessOwner, {
    Identity: new GLib.Variant('s', 'Celluloid'),
}, [], 'org.mpris.MediaPlayer2');
propertiesChanged(bus, metadataLessOwner, {
    Metadata: new GLib.Variant('a{sv}', {
        'mpris:trackid': new GLib.Variant('o', '/org/mpris/MediaPlayer2/TrackList/NoTrack'),
    }),
    PlaybackStatus: new GLib.Variant('s', 'Playing'),
});
assert(manager.getActiveTrack()?.playerTitle === 'Celluloid',
    'a playing metadata-less MPRIS player must retain its player label');
propertiesChanged(bus, metadataLessOwner, {
    PlaybackStatus: new GLib.Variant('s', 'Paused'),
});
assert(manager.getActiveTrack()?.playerTitle === 'Celluloid',
    'a paused metadata-less MPRIS player must retain its player label');
propertiesChanged(bus, metadataLessOwner, {
    PlaybackStatus: new GLib.Variant('s', 'Stopped'),
});
assert(manager.getActiveTrack()?.playerTitle !== 'Celluloid',
    'a stopped player with no track must no longer be active');

let playerChanges = 0;
let trackChanges = 0;
let statusChanges = 0;
manager.connect('player-changed', () => playerChanges++);
manager.connect('track-changed', () => trackChanges++);
manager.connect('status-changed', () => statusChanges++);

const spotifyOwner = ':1.40';
const vlcOwner = ':1.41';
announce(bus, 'org.mpris.MediaPlayer2.spotify', spotifyOwner);
announce(bus, 'org.mpris.MediaPlayer2.vlc', vlcOwner);
propertiesChanged(bus, vlcOwner, {
    Metadata: metadata('Other Song', 'Other Artist', 9),
    PlaybackStatus: new GLib.Variant('s', 'Playing'),
});
propertiesChanged(bus, spotifyOwner, {
    Metadata: metadata('Flower', ['Soundgarden'], 1),
    PlaybackStatus: new GLib.Variant('s', 'Playing'),
    Position: new GLib.Variant('x', 1_250_000),
});

const active = manager.getActiveTrack();
assert(active?.title === 'Flower', 'active metadata title must come from Spotify');
assert(active?.artist === 'Soundgarden', 'artist arrays must be converted to a display string');
assert(active?.album === 'Superunknown', 'album metadata must be parsed');
assert(active?.artUrl === 'file:///tmp/flower.jpg', 'art URL metadata must be parsed');
assert(active?.lengthUs === 4_200_000 && active?.lengthMs === 4_200,
    'MPRIS duration in microseconds must be exposed in UI milliseconds');
assert(manager.getPlaybackStatus() === 'Playing', 'active playback status must be Playing');
assert(playerChanges > 0 && trackChanges > 0 && statusChanges > 0,
    'player, track, and status signals must emit on player updates');

// Spotify paused means a currently playing generic MPRIS player wins.
propertiesChanged(bus, spotifyOwner, { PlaybackStatus: new GLib.Variant('s', 'Paused') });
assert(manager.getActiveTrack()?.title === 'Other Song', 'playing non-Spotify player must win over paused Spotify');
assert(manager.getPlaybackStatus() === 'Playing', 'selected player status must follow the active player');

// Track transitions are persisted as a newest-first FIFO with a ten-item cap.
propertiesChanged(bus, vlcOwner, {
    Metadata: metadata('Track 0', 'Artist', 10),
    PlaybackStatus: new GLib.Variant('s', 'Playing'),
});
for (let i = 1; i <= 12; i++) {
    propertiesChanged(bus, vlcOwner, { Metadata: metadata(`Track ${i}`, 'Artist', 10 + i) });
}
const recent = manager.getRecentTracks();
assert(recent.length === 10, `recent track history must cap at 10, got ${recent.length}`);
assert(recent[0].title === 'Track 11', `most recent transition must be first, got ${recent[0].title}`);
assert(recent.at(-1).title === 'Track 2', `oldest retained transition must be Track 2, got ${recent.at(-1).title}`);
const [, savedCache] = GLib.file_get_contents(GLib.build_filenamev([cacheRoot, 'recent-tracks.json']));
assert(JSON.parse(new TextDecoder().decode(savedCache)).length === 10, 'recent history must be persisted as JSON');
const restored = new MediaManager(null, {
    dbusConnection: new FakeBus(),
    cacheFile: GLib.build_filenamev([cacheRoot, 'recent-tracks.json']),
    artCacheDir: GLib.build_filenamev([cacheRoot, 'media-art']),
    discoverPlayers: false,
});
assert(restored.getRecentTracks().length === 10, 'recent history must be restored from JSON at startup');
assert(restored.getRecentTracks()[0].title === 'Track 11', 'restored history must preserve newest-first order');
restored.destroy();

// MPRIS transport methods use the selected player's owner and correct interfaces.
await manager.previous();
await manager.playPause();
await manager.next();
await manager.seek(1_250);
await manager.raise();
assert(bus.calls.filter(call => call.method !== 'GetAll').map(call => call.method).join(',') === 'Previous,PlayPause,Next,SetPosition,Raise',
    'transport methods must call the expected MPRIS methods');
const seekCall = bus.calls.find(call => call.method === 'SetPosition');
const [trackId, positionUs] = seekCall.params.deep_unpack();
assert(trackId === '/org/mpris/MediaPlayer2/track/22', 'absolute seek must carry current MPRIS track ID');
assert(positionUs === 1_250_000, 'seek input in milliseconds must convert to microseconds');

// --- Position accuracy: the MPRIS Seeked signal, pause freeze, and polling ---
assert([...bus.subscriptions.values()].some(({signal, iface}) =>
    signal === 'Seeked' && iface === MPRIS_PLAYER_INTERFACE),
'must subscribe to the MPRIS Seeked signal');

// Chromium-based players only report seeks through the Seeked signal.
bus.emit(vlcOwner, MPRIS_PLAYER_INTERFACE, 'Seeked', MPRIS_OBJECT_PATH,
    new GLib.Variant('(x)', [2_000_000]));
const seekedPositionUs = manager.getActiveTrack()?.positionUs;
assert(Number.isFinite(seekedPositionUs) && seekedPositionUs >= 2_000_000 && seekedPositionUs <= 2_100_000,
    `Seeked must re-anchor the position, got ${seekedPositionUs}`);

// Pausing must freeze the extrapolated position instead of rewinding to the
// last anchor (which is 0 for players that never report Position).
propertiesChanged(bus, vlcOwner, { PlaybackStatus: new GLib.Variant('s', 'Paused') });
const pausedPositionUs = manager.getActiveTrack()?.positionUs;
assert(Number.isFinite(pausedPositionUs) && pausedPositionUs >= 2_000_000,
    `pausing must freeze the extrapolated position, got ${pausedPositionUs}`);
await new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});
assert(manager.getActiveTrack()?.positionUs === pausedPositionUs,
    'a paused position must not drift');

// Resuming continues from the frozen position rather than counting the pause.
propertiesChanged(bus, vlcOwner, { PlaybackStatus: new GLib.Variant('s', 'Playing') });
assert((manager.getActiveTrack()?.positionUs ?? -1) >= pausedPositionUs,
    'resume must continue from the frozen position, not restart at zero');

// The periodic Position poll corrects drift from ads, rate changes, and
// stale anchors.
bus.getPositionReply = 3_000_000;
manager._pollActivePosition();
await new Promise(resolve => {
    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});
const polledPositionUs = manager.getActiveTrack()?.positionUs;
assert(Number.isFinite(polledPositionUs) && polledPositionUs >= 3_000_000 && polledPositionUs <= 3_100_000,
    `the Position poll must re-anchor drifted playback, got ${polledPositionUs}`);
bus.getPositionReply = null;

// A zero answer from a broken player must not rewind an obviously-playing
// track. The fixture above is only 4.2 s long; positions are capped at the
// track length, so switch to a longer track first.
propertiesChanged(bus, vlcOwner, {
    Metadata: new GLib.Variant('a{sv}', {
        'mpris:trackid': new GLib.Variant('o', '/org/mpris/MediaPlayer2/track/long'),
        'xesam:title': new GLib.Variant('s', 'Long Track'),
        'xesam:artist': new GLib.Variant('as', ['Artist']),
        'mpris:length': new GLib.Variant('x', 600_000_000),
    }),
});
bus.getPositionReply = 6_500_000;
manager._pollActivePosition();
await new Promise(resolve => {
    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});
assert((manager.getActiveTrack()?.positionUs ?? 0) >= 6_500_000,
    `a later poll must push the position past the freshness threshold, got ${manager.getActiveTrack()?.positionUs}`);
bus.getPositionReply = 0;
manager._pollActivePosition();
await new Promise(resolve => {
    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});
assert((manager.getActiveTrack()?.positionUs ?? 0) >= 6_500_000,
    'a polled position of 0 must be ignored for established playback');
bus.getPositionReply = null;

manager._removePlayer('org.mpris.MediaPlayer2.vlc', vlcOwner);
assert(manager.getRecentTracks()[0]?.title === 'Long Track',
    'removing a player must preserve its final track in recent history');

let eventsAfterDestroy = 0;
manager.connect('track-changed', () => eventsAfterDestroy++);
manager.destroy();
manager.destroy();
assert(bus.subscriptions.size === 0, 'destroy must unsubscribe every D-Bus signal');
assert(bus.unwatched.length > 0 && bus.watchers.size === 0, 'destroy must remove D-Bus name watchers');
assert(settings.handlers.size === 0, 'destroy must disconnect GSettings handlers');
propertiesChanged(bus, vlcOwner, { Metadata: metadata('After Destroy', 'Nobody', 99) });
assert(eventsAfterDestroy === 0, 'destroyed manager must ignore late D-Bus events');

// --- Edge case & regression tests for local media and transient seek flushes ---

// 1. extractFilenameFromUri helper
assert(extractFilenameFromUri('file:///home/kaf/Videos/The.Terminal.List.S02E05.mkv') === 'The.Terminal.List.S02E05.mkv',
    'extractFilenameFromUri must extract plain file name');
assert(extractFilenameFromUri('file:///home/kaf/Videos/My%20Movie%20(2024).mp4?token=123') === 'My Movie (2024).mp4',
    'extractFilenameFromUri must decode URI components and strip query params');
assert(extractFilenameFromUri('') === '' && extractFilenameFromUri(null) === '',
    'extractFilenameFromUri must handle empty and null inputs');

// 2. Local media playback with xesam:url and missing xesam:title
const localBus = new FakeBus();
const localManager = new MediaManager(null, {
    dbusConnection: localBus,
    cacheFile: GLib.build_filenamev([cacheRoot, 'local-recent-tracks.json']),
    artCacheDir: GLib.build_filenamev([cacheRoot, 'local-media-art']),
    discoverPlayers: false,
    positionPollEnabled: false,
});
const celluloidOwner = ':1.99';
announce(localBus, 'org.mpris.MediaPlayer2.celluloid', celluloidOwner);

propertiesChanged(localBus, celluloidOwner, {
    Metadata: new GLib.Variant('a{sv}', {
        'mpris:trackid': new GLib.Variant('o', '/io/github/celluloid_player/Celluloid/Track/0'),
        'xesam:url': new GLib.Variant('s', 'file:///home/kaf/Videos/The.Terminal.List.S02E05.mkv'),
        'mpris:length': new GLib.Variant('x', 3_360_000_000),
    }),
    PlaybackStatus: new GLib.Variant('s', 'Playing'),
});

const localTrack = localManager.getActiveTrack();
assert(localTrack?.title === 'The.Terminal.List.S02E05.mkv',
    `local media without xesam:title must extract filename from xesam:url, got ${localTrack?.title}`);
assert(localTrack?.lengthMs === 3_360_000,
    `local media track length in ms must match microseconds / 1000, got ${localTrack?.lengthMs}`);

// 3. Transient empty Metadata update during seek must NOT wipe active track
propertiesChanged(localBus, celluloidOwner, {
    Metadata: new GLib.Variant('a{sv}', {}),
});
assert(localManager.getActiveTrack()?.title === 'The.Terminal.List.S02E05.mkv',
    'empty Metadata dictionary must not wipe active track title');

// 4. Invalidation of Metadata must NOT drop active track
localBus.initialProperties = {
    Metadata: new GLib.Variant('a{sv}', {
        'mpris:trackid': new GLib.Variant('o', '/io/github/celluloid_player/Celluloid/Track/0'),
        'xesam:url': new GLib.Variant('s', 'file:///home/kaf/Videos/The.Terminal.List.S02E05.mkv'),
        'mpris:length': new GLib.Variant('x', 3_360_000_000),
    }),
};
propertiesChanged(localBus, celluloidOwner, {}, ['Metadata']);
assert(localManager.getActiveTrack()?.title === 'The.Terminal.List.S02E05.mkv',
    'invalidated Metadata must not drop active track');

// 5. Player with trackId: NO_TRACK_ID while Playing must remain an active track
const radioOwner = ':1.100';
announce(localBus, 'org.mpris.MediaPlayer2.webstream', radioOwner);
propertiesChanged(localBus, radioOwner, {
    Metadata: new GLib.Variant('a{sv}', {
        'mpris:trackid': new GLib.Variant('o', '/org/mpris/MediaPlayer2/TrackList/NoTrack'),
        'xesam:title': new GLib.Variant('s', 'Live Stream Radio'),
    }),
    PlaybackStatus: new GLib.Variant('s', 'Playing'),
});
assert(localManager.getActiveTrack()?.title === 'Live Stream Radio',
    'track with NO_TRACK_ID while Playing must be accepted as active track');

// 6. Relative seek fallback: when SetPosition fails, queries real Position and invokes Seek(offset)
localBus.calls = [];
localBus.call = function (busName, path, iface, method, params, _replyType, _flags, _timeout, _cancellable, callback) {
    this.calls.push({ busName, path, iface, method, params });
    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        let result;
        if (method === 'SetPosition') {
            callback(this, { error: new Error('SetPosition not supported') });
            return GLib.SOURCE_REMOVE;
        } else if (method === 'Get') {
            result = new GLib.Variant('(v)', [new GLib.Variant('x', 1_000_000_000)]);
        } else {
            result = new GLib.Variant('()', []);
        }
        callback(this, { result });
        return GLib.SOURCE_REMOVE;
    });
};

await localManager.seek(1_005_000);
const seekCalls = localBus.calls.filter(c => c.method === 'Seek');
assert(seekCalls.length === 1, 'failed SetPosition must fall back to Seek(offset)');
const [offsetUs] = seekCalls[0].params.deep_unpack();
assert(offsetUs === 5_000_000, `offset must be computed from queried Position (target - realPos), expected 5000000 but got ${offsetUs}`);

localManager.destroy();

// 7. Seek settling window: transient Stopped during seek pipeline flush must NOT drop active track
const settleBus = new FakeBus();
const settleManager = new MediaManager(null, {
    dbusConnection: settleBus,
    cacheFile: GLib.build_filenamev([cacheRoot, 'settle-recent-tracks.json']),
    artCacheDir: GLib.build_filenamev([cacheRoot, 'settle-media-art']),
    discoverPlayers: false,
    positionPollEnabled: false,
});
const settleOwner = ':1.101';
announce(settleBus, 'org.mpris.MediaPlayer2.celluloid', settleOwner);
propertiesChanged(settleBus, settleOwner, {
    Metadata: new GLib.Variant('a{sv}', {
        'mpris:trackid': new GLib.Variant('o', '/io/github/celluloid_player/Celluloid/Track/0'),
        'xesam:url': new GLib.Variant('s', 'file:///home/kaf/Videos/TestMovie.mp4'),
        'mpris:length': new GLib.Variant('x', 60_000_000),
    }),
    PlaybackStatus: new GLib.Variant('s', 'Playing'),
});
assert(settleManager.getActiveTrack()?.title === 'TestMovie.mp4', 'track must be active before seek');

// Initiate seek
await settleManager.seek(30_000);
assert(settleManager.isSeeking() === true, 'isSeeking must be true immediately after seek()');

// 1. Celluloid demuxer flushes pipeline and emits PlaybackStatus: Stopped
propertiesChanged(settleBus, settleOwner, {
    PlaybackStatus: new GLib.Variant('s', 'Stopped'),
});
assert(settleManager.getActiveTrack()?.title === 'TestMovie.mp4',
    'transient PlaybackStatus: Stopped during seek settling window must NOT drop active track');
assert(settleManager.getPlaybackStatus() === 'Playing',
    'active playback status must be retained during transient Stopped');
assert(settleManager.isSeeking() === true, 'isSeeking must remain true during pipeline flush');

// 2. Celluloid emits Seeked signal while pipeline was flushed
settleBus.emit(settleOwner, MPRIS_PLAYER_INTERFACE, 'Seeked', MPRIS_OBJECT_PATH,
    new GLib.Variant('(x)', [30_000_000]));
assert(settleManager.getActiveTrack()?.title === 'TestMovie.mp4',
    'Seeked arriving during transient flush must NOT drop active track');

// 3. Celluloid restarts playback and emits PlaybackStatus: Playing
propertiesChanged(settleBus, settleOwner, {
    PlaybackStatus: new GLib.Variant('s', 'Playing'),
});
assert(settleManager.getActiveTrack()?.title === 'TestMovie.mp4',
    'track must remain active when playback resumes');
assert(settleManager.isSeeking() === false,
    'seeking settles once playback returns to Playing');

// Verify destroy() idempotency and timer cleanup
settleManager.destroy();
assert(settleManager.isSeeking() === false, 'destroy() must reset isSeeking to false');

console.log('MediaManager test suite passed successfully!');
