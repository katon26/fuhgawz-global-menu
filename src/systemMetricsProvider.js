// SPDX-License-Identifier: GPL-3.0-or-later
// src/systemMetricsProvider.js - Native read-only procfs/sysfs/Gio sensor discovery & polling

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const DEFAULT_POLL_INTERVAL_MS = 1200;
export const MAX_SELECTED_SENSORS = 3;
export const MAX_CONFIGURABLE_SENSORS = 6;
export const DEFAULT_METRIC_SENSOR_ID = 'cpu_usage';
export const DEFAULT_METRIC_SENSOR_IDS = Object.freeze(['cpu_usage', 'mem_usage', 'load_1m']);
export const SYSTEM_MONITOR_ICON_NAME = 'utilities-system-monitor-symbolic';
export const SYSTEM_MONITOR_FALLBACK_ICONS = Object.freeze([
    'power-profile-performance-symbolic',
    'applications-system-symbolic',
]);
const WHOLE_DISK_RE = /^(nvme\d+n\d+|sd[a-z]+|vd[a-z]+|hd[a-z]+|xvd[a-z]+|mmcblk\d+)$/;

/**
 * Create a Gio.ThemedIcon that tries `primaryName` first and walks verified symbolic fallbacks.
 *
 * @param {string} primaryName
 * @param {readonly string[]} [fallbackNames]
 * @returns {Gio.ThemedIcon|null}
 */
export function createSymbolicGIcon(primaryName, fallbackNames = []) {
    const names = [];
    for (const candidate of [primaryName, ...(Array.isArray(fallbackNames) ? fallbackNames : [])]) {
        if (typeof candidate !== 'string')
            continue;
        const trimmed = candidate.trim();
        if (trimmed && !names.includes(trimmed))
            names.push(trimmed);
    }
    if (names.length === 0)
        return null;
    return Gio.ThemedIcon.new_from_names(names);
}

function clampSensorCap(limit, fallback = MAX_SELECTED_SENSORS) {
    const value = limit !== null && limit !== '' && typeof limit !== 'boolean' && Number.isFinite(Number(limit))
        ? Number(limit)
        : fallback;
    return Math.max(0, Math.min(MAX_CONFIGURABLE_SENSORS, value));
}

/**
 * Normalize, deduplicate, cap, and optionally filter selected sensor IDs against discovered sensors.
 *
 * @param {string[]|null|undefined} selectedIds
 * @param {Set<string>|Array<string|{ id: string }>|null} [availableIds]
 * @param {{ maxSensors?: number, fallbackId?: string, allowEmpty?: boolean }} [options]
 * @returns {string[]}
 */
export function normalizeSelectedSensorIds(
    selectedIds,
    availableIds = null,
    {
        maxSensors = MAX_SELECTED_SENSORS,
        fallbackId = DEFAULT_METRIC_SENSOR_ID,
        allowEmpty = false,
    } = {}
) {
    const cap = clampSensorCap(maxSensors, MAX_SELECTED_SENSORS);
    let validSet = null;
    if (availableIds instanceof Set) {
        validSet = availableIds;
    } else if (Array.isArray(availableIds)) {
        validSet = new Set();
        for (const item of availableIds) {
            const id = typeof item === 'string' ? item.trim() : (typeof item?.id === 'string' ? item.id.trim() : '');
            if (id)
                validSet.add(id);
        }
    }

    const normalized = [];
    if (Array.isArray(selectedIds) && cap > 0) {
        for (const rawId of selectedIds) {
            if (typeof rawId !== 'string')
                continue;
            const id = rawId.trim();
            if (!id || normalized.includes(id))
                continue;
            if (validSet && !validSet.has(id))
                continue;
            normalized.push(id);
            if (normalized.length >= cap)
                break;
        }
    }

    if (normalized.length === 0 && !allowEmpty && cap > 0 && fallbackId) {
        if (!validSet || validSet.has(fallbackId))
            normalized.push(fallbackId);
    }

    return normalized;
}

/**
 * Format one SensorReading into a concise pill segment without duplicate `%` units.
 *
 * @param {{ id?: string, label?: string, value?: number|string, unit?: string }|null|undefined} reading
 * @returns {{ id: string, label: string, valueText: string, text: string }|null}
 */
export function formatMetricReadingSegment(reading) {
    if (!reading || typeof reading !== 'object')
        return null;

    const id = typeof reading.id === 'string' ? reading.id.trim() : '';
    const rawLabel = typeof reading.label === 'string' ? reading.label.trim() : '';
    const label = rawLabel || id;
    if (!label)
        return null;

    let unit = typeof reading.unit === 'string' ? reading.unit.trim() : '';
    if (unit.includes('%'))
        unit = unit.replace(/%+/g, '%');

    let numericPart = '';
    if (typeof reading.value === 'number') {
        if (!Number.isFinite(reading.value))
            return null;
        numericPart = String(reading.value);
    } else if (typeof reading.value === 'string') {
        let str = reading.value.trim();
        if (!str)
            return null;
        if (str.endsWith('%')) {
            if (!unit)
                unit = '%';
            str = str.replace(/%+$/, '').trim();
        } else if (unit && str.endsWith(unit)) {
            str = str.slice(0, str.length - unit.length).trim();
        }
        if (!/^-?\d+(?:\.\d+)?$/.test(str))
            return null;
        const parsed = Number(str);
        if (!Number.isFinite(parsed))
            return null;
        numericPart = str;
    } else {
        return null;
    }

    let valueText;
    if (!unit) {
        valueText = numericPart;
    } else if (unit === '%' || unit === '°C' || unit === 'V' || unit.startsWith('°')) {
        valueText = `${numericPart}${unit}`;
    } else {
        valueText = `${numericPart} ${unit}`;
    }

    return {
        id: id || label,
        label,
        valueText,
        text: `${label} ${valueText}`,
    };
}

/**
 * Format and deduplicate up to maxSegments (default 3, max 6) valid sensor readings for the panel metrics pill.
 *
 * @param {Array<object>|null|undefined} readings
 * @param {number} [maxSegments]
 * @returns {Array<{ id: string, label: string, valueText: string, text: string }>}
 */
export function buildMetricPillSegments(readings, maxSegments = MAX_SELECTED_SENSORS) {
    if (!Array.isArray(readings) || readings.length === 0)
        return [];
    const cap = clampSensorCap(maxSegments, MAX_SELECTED_SENSORS);
    const segments = [];
    const seenIds = new Set();
    for (const reading of readings) {
        if (segments.length >= cap)
            break;
        const segment = formatMetricReadingSegment(reading);
        if (!segment || seenIds.has(segment.id))
            continue;
        seenIds.add(segment.id);
        segments.push(segment);
    }
    return segments;
}

const decoder = new TextDecoder();

function slugify(value) {
    return String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

/**
 * Parse aggregate CPU tick totals from /proc/stat.
 *
 * @param {string} text
 * @returns {{ total: number, idle: number }|null}
 */
export function parseProcStatCpu(text) {
    if (typeof text !== 'string' || !text.trim())
        return null;
    const firstLine = text.trim().split('\n', 1)[0]?.trim() || '';
    if (!/^cpu\s+/.test(firstLine))
        return null;
    // Fields 1..8 (user, nice, system, idle, iowait, irq, softirq, steal);
    // guest/guest_nice (9..10) are already accounted for in user/nice.
    const rawFields = firstLine.split(/\s+/).slice(1, 9);
    if (rawFields.length < 4)
        return null;
    const fields = [];
    for (const token of rawFields) {
        if (!/^\d+$/.test(token))
            return null;
        fields.push(Number.parseInt(token, 10));
    }
    const total = fields.reduce((acc, v) => acc + v, 0);
    const idle = fields[3] + (fields[4] || 0);
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(idle) || idle < 0)
        return null;
    return { total, idle };
}

/**
 * Compute clamped CPU utilization percentage from two /proc/stat snapshots.
 *
 * @param {{ total: number, idle: number }|null} prev
 * @param {{ total: number, idle: number }|null} curr
 * @returns {number|null}
 */
export function computeCpuUsagePercent(prev, curr) {
    if (!prev || !curr)
        return null;
    if (curr.total < prev.total || curr.idle < prev.idle)
        return null;
    const totalDelta = curr.total - prev.total;
    const idleDelta = curr.idle - prev.idle;
    if (!Number.isFinite(totalDelta) || totalDelta <= 0)
        return null;
    const pct = Math.round((1 - idleDelta / totalDelta) * 100);
    if (!Number.isFinite(pct))
        return null;
    return Math.max(0, Math.min(100, pct));
}

/**
 * Parse used memory percentage from /proc/meminfo.
 *
 * @param {string} text
 * @returns {number|null}
 */
export function parseProcMeminfo(text) {
    if (typeof text !== 'string' || !text.trim())
        return null;
    let totalKb = NaN;
    let availKb = NaN;
    let freeKb = NaN;
    let buffersKb = 0;
    let cachedKb = 0;

    for (const line of text.split('\n')) {
        const match = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)/);
        if (!match)
            continue;
        const val = Number.parseInt(match[2], 10);
        if (match[1] === 'MemTotal') totalKb = val;
        else if (match[1] === 'MemAvailable') availKb = val;
        else if (match[1] === 'MemFree') freeKb = val;
        else if (match[1] === 'Buffers') buffersKb = val;
        else if (match[1] === 'Cached') cachedKb = val;
    }

    if (!Number.isFinite(totalKb) || totalKb <= 0)
        return null;
    if (!Number.isFinite(availKb)) {
        if (!Number.isFinite(freeKb))
            return null;
        availKb = freeKb + buffersKb + cachedKb;
    }
    const usedPct = Math.round(((totalKb - availKb) / totalKb) * 100);
    if (!Number.isFinite(usedPct))
        return null;
    return Math.max(0, Math.min(100, usedPct));
}

/**
 * Parse 1-minute load average from /proc/loadavg.
 *
 * @param {string} text
 * @returns {number|null}
 */
export function parseProcLoadavg(text) {
    if (typeof text !== 'string' || !text.trim())
        return null;
    const first = text.trim().split(/\s+/, 1)[0];
    if (!/^\d+(\.\d+)?$/.test(first))
        return null;
    const val = Number.parseFloat(first);
    if (!Number.isFinite(val) || val < 0)
        return null;
    return Math.round(val * 100) / 100;
}

/**
 * Parse cumulative rx/tx bytes across non-loopback interfaces from /proc/net/dev.
 *
 * @param {string} text
 * @returns {{ rxBytes: number, txBytes: number }|null}
 */
export function parseProcNetDev(text) {
    if (typeof text !== 'string' || !text.trim())
        return null;
    let rxBytes = 0;
    let txBytes = 0;
    let foundInterface = false;

    for (const rawLine of text.split('\n')) {
        const colonIdx = rawLine.indexOf(':');
        if (colonIdx <= 0)
            continue;
        const iface = rawLine.slice(0, colonIdx).trim();
        if (!iface || iface === 'lo')
            continue;
        const cols = rawLine.slice(colonIdx + 1).trim().split(/\s+/);
        if (cols.length < 9)
            continue;
        if (!/^\d+$/.test(cols[0]) || !/^\d+$/.test(cols[8]))
            continue;
        const rx = Number.parseInt(cols[0], 10);
        const tx = Number.parseInt(cols[8], 10);
        if (!Number.isFinite(rx) || rx < 0 || !Number.isFinite(tx) || tx < 0)
            continue;
        rxBytes += rx;
        txBytes += tx;
        foundInterface = true;
    }

    return foundInterface ? { rxBytes, txBytes } : null;
}

/**
 * Parse cumulative read/write bytes across whole block devices from /proc/diskstats.
 *
 * @param {string} text
 * @returns {{ readBytes: number, writeBytes: number }|null}
 */
export function parseProcDiskstats(text) {
    if (typeof text !== 'string' || !text.trim())
        return null;
    let readSectors = 0;
    let writeSectors = 0;
    let foundDisk = false;

    for (const rawLine of text.split('\n')) {
        const cols = rawLine.trim().split(/\s+/);
        if (cols.length < 10)
            continue;
        const name = cols[2];
        if (!WHOLE_DISK_RE.test(name))
            continue;
        if (!/^\d+$/.test(cols[5]) || !/^\d+$/.test(cols[9]))
            continue;
        const rSec = Number.parseInt(cols[5], 10);
        const wSec = Number.parseInt(cols[9], 10);
        if (!Number.isFinite(rSec) || rSec < 0 || !Number.isFinite(wSec) || wSec < 0)
            continue;
        readSectors += rSec;
        writeSectors += wSec;
        foundDisk = true;
    }

    return foundDisk ? { readBytes: readSectors * 512, writeBytes: writeSectors * 512 } : null;
}

/**
 * Compute positive byte/s rate from two monotonic counters and elapsed ms.
 *
 * @param {number} prevBytes
 * @param {number} currBytes
 * @param {number} dtMs
 * @returns {number|null}
 */
export function computeByteRate(prevBytes, currBytes, dtMs) {
    if (!Number.isFinite(prevBytes) || !Number.isFinite(currBytes) || !Number.isFinite(dtMs))
        return null;
    if (dtMs <= 0 || currBytes < prevBytes || prevBytes < 0)
        return null;
    const rate = Math.round(((currBytes - prevBytes) * 1000) / dtMs);
    return Number.isFinite(rate) && rate >= 0 ? rate : null;
}

function formatByteRate(bytesPerSec) {
    if (bytesPerSec >= 1024 * 1024) {
        return {
            value: Math.round((bytesPerSec / (1024 * 1024)) * 10) / 10,
            unit: 'MB/s',
        };
    }
    return {
        value: Math.round(bytesPerSec / 1024),
        unit: 'KB/s',
    };
}

/**
 * Parse a hwmon scalar file (`temp*_input`, `fan*_input`, `in*_input`).
 *
 * @param {string} text
 * @param {'temp'|'fan'|'voltage'} kind
 * @returns {number|null}
 */
export function parseHwmonScalar(text, kind) {
    if (typeof text !== 'string' || !text.trim())
        return null;
    const trimmed = text.trim();
    if (!/^-?\d+$/.test(trimmed))
        return null;
    const raw = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(raw))
        return null;

    if (kind === 'temp') {
        const celsius = raw / 1000;
        if (celsius < -50 || celsius > 150)
            return null;
        return Math.round(celsius * 10) / 10;
    }
    if (kind === 'fan') {
        if (raw < 0 || raw > 20000)
            return null;
        return raw;
    }
    if (kind === 'voltage') {
        const volts = raw / 1000;
        if (volts < 0 || volts > 100)
            return null;
        return Math.round(volts * 100) / 100;
    }
    return null;
}

/**
 * Build a stable hwmon sensor ID that does not depend on volatile `hwmonN` enumeration order.
 *
 * @param {{ deviceName: string, deviceIdentity?: string, kind: string, label?: string, channelIndex?: string }} info
 * @returns {string}
 */
export function buildHwmonSensorId({ deviceName, deviceIdentity = '', kind, label = '', channelIndex = '' }) {
    const dev = slugify(deviceName) || 'hwmon';
    const ident = slugify(deviceIdentity);
    const channel = slugify(label) || slugify(channelIndex) || '0';
    const prefix = ident && ident !== dev ? `${dev}_${ident}` : dev;
    return `hwmon:${prefix}:${slugify(kind)}:${channel}`;
}

/**
 * Parse battery capacity from /sys/class/power_supply/* attributes.
 *
 * @param {{ type?: string, present?: string, capacity?: string }} info
 * @returns {number|null}
 */
export function parseBatteryReading({ type = '', present = '1', capacity = '' }) {
    if (String(type).trim() !== 'Battery')
        return null;
    if (String(present).trim() === '0')
        return null;
    const trimmed = String(capacity).trim();
    if (!/^\d+$/.test(trimmed))
        return null;
    const val = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(val) || val < 0 || val > 100)
        return null;
    return val;
}

/**
 * Parse DRM GPU busy percentage from /sys/class/drm/cardN/device/gpu_busy_percent.
 *
 * @param {string} text
 * @returns {number|null}
 */
export function parseGpuBusyPercent(text) {
    if (typeof text !== 'string' || !text.trim())
        return null;
    const trimmed = text.trim();
    if (!/^\d+(\.\d+)?$/.test(trimmed))
        return null;
    const val = Math.round(Number.parseFloat(trimmed));
    if (!Number.isFinite(val) || val < 0 || val > 100)
        return null;
    return val;
}

function readTextAsync(path, cancellable = null) {
    return new Promise(resolve => {
        try {
            const file = Gio.File.new_for_path(path);
            file.load_contents_async(cancellable, (_obj, res) => {
                try {
                    const [ok, bytes] = file.load_contents_finish(res);
                    if (!ok || !bytes) {
                        resolve(null);
                        return;
                    }
                    resolve(decoder.decode(bytes));
                } catch (e) {
                    resolve(null);
                }
            });
        } catch (e) {
            resolve(null);
        }
    });
}

function enumerateNamesAsync(dirPath, cancellable = null) {
    return new Promise(resolve => {
        try {
            const dir = Gio.File.new_for_path(dirPath);
            dir.enumerate_children_async(
                'standard::name',
                Gio.FileQueryInfoFlags.NONE,
                GLib.PRIORITY_DEFAULT,
                cancellable,
                (_obj, res) => {
                    try {
                        const enumerator = dir.enumerate_children_finish(res);
                        const entries = [];
                        let info;
                        while ((info = enumerator.next_file(cancellable)) !== null) {
                            entries.push({
                                name: info.get_name(),
                            });
                        }
                        try { enumerator.close(null); } catch (e) {}
                        resolve(entries);
                    } catch (e) {
                        resolve([]);
                    }
                }
            );
        } catch (e) {
            resolve([]);
        }
    });
}

function readSymlinkBasenameAsync(path, cancellable = null) {
    return new Promise(resolve => {
        try {
            const file = Gio.File.new_for_path(path);
            file.query_info_async(
                'standard::symlink-target',
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
                GLib.PRIORITY_DEFAULT,
                cancellable,
                (_obj, res) => {
                    try {
                        const info = file.query_info_finish(res);
                        if (!info.has_attribute('standard::symlink-target')) {
                            resolve('');
                            return;
                        }
                        const target = info.get_symlink_target();
                        resolve(target ? GLib.path_get_basename(target) : '');
                    } catch (e) {
                        resolve('');
                    }
                }
            );
        } catch (e) {
            resolve('');
        }
    });
}

function queryMountUsageAsync(path = '/', cancellable = null) {
    return new Promise(resolve => {
        try {
            const file = Gio.File.new_for_path(path);
            file.query_filesystem_info_async(
                'filesystem::size,filesystem::used',
                GLib.PRIORITY_DEFAULT,
                cancellable,
                (_obj, res) => {
                    try {
                        const info = file.query_filesystem_info_finish(res);
                        const size = info.get_attribute_uint64('filesystem::size');
                        const used = info.get_attribute_uint64('filesystem::used');
                        if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(used)) {
                            resolve(null);
                            return;
                        }
                        resolve(Math.max(0, Math.min(100, Math.round((used / size) * 100))));
                    } catch (e) {
                        resolve(null);
                    }
                }
            );
        } catch (e) {
            resolve(null);
        }
    });
}

function formatHwmonDisplayLabel(deviceName, rawLabel, kind) {
    const dev = String(deviceName || '').trim();
    const label = String(rawLabel || '').trim();
    if (dev === 'k10temp' || dev === 'coretemp')
        return label ? `CPU ${label}` : 'CPU Temp';
    if (dev === 'amdgpu' || dev.includes('nvidia') || dev.includes('radeon') || dev.includes('nouveau'))
        return label ? `GPU ${label}` : 'GPU Temp';
    if (dev === 'nvme')
        return 'NVMe';
    if (kind === 'fan')
        return label || 'Fan';
    if (kind === 'voltage')
        return label ? `${dev} ${label}`.trim() : `${dev} Volt`.trim();
    if (label)
        return label;
    return dev || 'Temp';
}

export class NativeLinuxMetricsBackend {
    constructor(options = {}) {
        this._readText = options.readTextAsync || readTextAsync;
        this._enumerateNames = options.enumerateNamesAsync || enumerateNamesAsync;
        this._queryMountUsage = options.queryMountUsageAsync || queryMountUsageAsync;
        this._readSymlinkBasename = options.readSymlinkBasenameAsync || readSymlinkBasenameAsync;
        this._nowMonoMs = options.nowMonoMs || (() => Math.floor(GLib.get_monotonic_time() / 1000));
        this._nowWallMs = options.nowWallMs || (() => Date.now());
        this._sourceMap = new Map();
        this._prevCpu = null;
        this._prevNet = null;
        this._prevDisk = null;
    }

    resetBaselines() {
        this._prevCpu = null;
        this._prevNet = null;
        this._prevDisk = null;
    }

    async discover(cancellable = null) {
        const nextSourceMap = new Map();
        const descriptors = [];
        const seenIds = new Set();

        const register = (descriptor, sampler) => {
            if (seenIds.has(descriptor.id))
                return;
            seenIds.add(descriptor.id);
            descriptors.push(descriptor);
            nextSourceMap.set(descriptor.id, { descriptor, sampler });
        };

        // 1. CPU, Memory, Load, Network, Disk I/O, Storage capacity
        if (parseProcStatCpu(await this._readText('/proc/stat', cancellable)) !== null) {
            register(
                { id: 'cpu_usage', category: 'processor', label: 'CPU', unit: '%' },
                { kind: 'cpu' }
            );
        }
        if (parseProcMeminfo(await this._readText('/proc/meminfo', cancellable)) !== null) {
            register(
                { id: 'mem_usage', category: 'memory', label: 'MEM', unit: '%' },
                { kind: 'mem' }
            );
        }
        if (parseProcLoadavg(await this._readText('/proc/loadavg', cancellable)) !== null) {
            register(
                { id: 'load_1m', category: 'system', label: 'LOAD', unit: '' },
                { kind: 'load' }
            );
        }
        if (parseProcNetDev(await this._readText('/proc/net/dev', cancellable)) !== null) {
            register(
                { id: 'net_rx', category: 'network', label: 'NET ↓', unit: 'KB/s' },
                { kind: 'net_rx' }
            );
            register(
                { id: 'net_tx', category: 'network', label: 'NET ↑', unit: 'KB/s' },
                { kind: 'net_tx' }
            );
        }
        if (parseProcDiskstats(await this._readText('/proc/diskstats', cancellable)) !== null) {
            register(
                { id: 'disk_read', category: 'storage', label: 'DISK R', unit: 'KB/s' },
                { kind: 'disk_read' }
            );
            register(
                { id: 'disk_write', category: 'storage', label: 'DISK W', unit: 'KB/s' },
                { kind: 'disk_write' }
            );
        }
        if (await this._queryMountUsage('/', cancellable) !== null) {
            register(
                { id: 'storage_root', category: 'storage', label: 'DISK', unit: '%' },
                { kind: 'storage_root' }
            );
        }

        if (cancellable?.is_cancelled?.())
            return [];

        // 2. DRM GPUs (/sys/class/drm/card*/device/gpu_busy_percent)
        const drmEntries = await this._enumerateNames('/sys/class/drm', cancellable);
        for (const entry of drmEntries) {
            if (cancellable?.is_cancelled?.())
                return [];
            if (!/^card\d+$/.test(entry.name))
                continue;
            const busyPath = `/sys/class/drm/${entry.name}/device/gpu_busy_percent`;
            const busyVal = parseGpuBusyPercent(await this._readText(busyPath, cancellable));
            if (busyVal !== null) {
                register(
                    { id: `gpu:${entry.name}:busy`, category: 'gpu', label: 'GPU', unit: '%' },
                    { kind: 'gpu_busy', path: busyPath }
                );
            }
        }

        if (cancellable?.is_cancelled?.())
            return [];

        // 3. Power supplies (/sys/class/power_supply/*)
        const supplyEntries = await this._enumerateNames('/sys/class/power_supply', cancellable);
        for (const entry of supplyEntries) {
            if (cancellable?.is_cancelled?.())
                return [];
            const base = `/sys/class/power_supply/${entry.name}`;
            const [type, present, capacity] = await Promise.all([
                this._readText(`${base}/type`, cancellable),
                this._readText(`${base}/present`, cancellable),
                this._readText(`${base}/capacity`, cancellable),
            ]);
            if (parseBatteryReading({ type, present: present ?? '1', capacity }) !== null) {
                register(
                    { id: `battery:${slugify(entry.name)}:capacity`, category: 'battery', label: 'BAT', unit: '%' },
                    { kind: 'battery', base }
                );
            }
        }

        if (cancellable?.is_cancelled?.())
            return [];

        // 4. Hwmon temperature, fan RPM, voltage
        const hwmonDirs = await this._enumerateNames('/sys/class/hwmon', cancellable);
        for (const hwEntry of hwmonDirs) {
            if (cancellable?.is_cancelled?.())
                return [];
            const hwPath = `/sys/class/hwmon/${hwEntry.name}`;
            const deviceName = (await this._readText(`${hwPath}/name`, cancellable))?.trim();
            if (!deviceName)
                continue;

            const deviceIdentity = await this._readSymlinkBasename(`${hwPath}/device`, cancellable);

            const files = await this._enumerateNames(hwPath, cancellable);
            for (const f of files) {
                const match = f.name.match(/^(temp|fan|in)(\d+)_input$/);
                if (!match)
                    continue;
                const rawKind = match[1];
                const idx = match[2];
                const kind = rawKind === 'temp' ? 'temp' : rawKind === 'fan' ? 'fan' : 'voltage';
                const inputPath = `${hwPath}/${f.name}`;
                const sample = parseHwmonScalar(await this._readText(inputPath, cancellable), kind);
                if (sample === null)
                    continue;

                const rawLabel = (await this._readText(`${hwPath}/${rawKind}${idx}_label`, cancellable))?.trim() || '';
                const id = buildHwmonSensorId({
                    deviceName,
                    deviceIdentity,
                    kind,
                    label: rawLabel,
                    channelIndex: `${rawKind}${idx}`,
                });
                const category = kind === 'temp' ? 'temperature' : kind === 'fan' ? 'fan' : 'voltage';
                const unit = kind === 'temp' ? '°C' : kind === 'fan' ? 'RPM' : 'V';
                const label = formatHwmonDisplayLabel(deviceName, rawLabel, kind);
                register(
                    { id, category, label, unit },
                    { kind: 'hwmon', hwKind: kind, path: inputPath }
                );
            }
        }

        if (cancellable?.is_cancelled?.())
            return [];

        // 5. Thermal zone fallback if no hwmon temp sensor was discovered
        if (!descriptors.some(d => d.category === 'temperature')) {
            const zones = await this._enumerateNames('/sys/class/thermal', cancellable);
            for (const z of zones) {
                if (!/^thermal_zone\d+$/.test(z.name))
                    continue;
                const zonePath = `/sys/class/thermal/${z.name}`;
                const [typeText, tempText] = await Promise.all([
                    this._readText(`${zonePath}/type`, cancellable),
                    this._readText(`${zonePath}/temp`, cancellable),
                ]);
                if (parseHwmonScalar(tempText, 'temp') === null)
                    continue;
                const zoneType = slugify(typeText) || z.name;
                register(
                    { id: `thermal:${zoneType}`, category: 'temperature', label: typeText?.trim() || 'Temp', unit: '°C' },
                    { kind: 'hwmon', hwKind: 'temp', path: `${zonePath}/temp` }
                );
            }
        }

        if (cancellable?.is_cancelled?.())
            return [];

        this._sourceMap = nextSourceMap;
        return descriptors;
    }

    async sample(requestedIds, cancellable = null) {
        const nowWallMs = this._nowWallMs();
        const nowMonoMs = this._nowMonoMs();
        const readings = [];
        let cpuTextPromise = null;
        let netTextPromise = null;
        let diskTextPromise = null;
        let nextCpu = undefined;
        let nextNet = null;
        let nextDisk = null;

        const getCpuText = () => (cpuTextPromise ??= this._readText('/proc/stat', cancellable));
        const getNetText = () => (netTextPromise ??= this._readText('/proc/net/dev', cancellable));
        const getDiskText = () => (diskTextPromise ??= this._readText('/proc/diskstats', cancellable));

        for (const id of requestedIds) {
            const entry = this._sourceMap.get(id);
            if (!entry)
                continue;
            const { descriptor, sampler } = entry;

            if (sampler.kind === 'cpu') {
                const curr = parseProcStatCpu(await getCpuText());
                const pct = computeCpuUsagePercent(this._prevCpu, curr);
                if (curr) nextCpu = curr;
                if (pct !== null)
                    readings.push({ id, category: descriptor.category, label: descriptor.label, value: pct, unit: '%', sampledAt: nowWallMs });
            } else if (sampler.kind === 'mem') {
                const val = parseProcMeminfo(await this._readText('/proc/meminfo', cancellable));
                if (val !== null)
                    readings.push({ id, category: descriptor.category, label: descriptor.label, value: val, unit: '%', sampledAt: nowWallMs });
            } else if (sampler.kind === 'load') {
                const val = parseProcLoadavg(await this._readText('/proc/loadavg', cancellable));
                if (val !== null)
                    readings.push({ id, category: descriptor.category, label: descriptor.label, value: val, unit: '', sampledAt: nowWallMs });
            } else if (sampler.kind === 'net_rx' || sampler.kind === 'net_tx') {
                const curr = parseProcNetDev(await getNetText());
                if (curr && this._prevNet) {
                    const dtMs = nowMonoMs - this._prevNet.sampledAtMonoMs;
                    const rate = sampler.kind === 'net_rx'
                        ? computeByteRate(this._prevNet.rxBytes, curr.rxBytes, dtMs)
                        : computeByteRate(this._prevNet.txBytes, curr.txBytes, dtMs);
                    if (rate !== null) {
                        const fmt = formatByteRate(rate);
                        readings.push({ id, category: descriptor.category, label: descriptor.label, value: fmt.value, unit: fmt.unit, sampledAt: nowWallMs });
                    }
                }
                if (curr)
                    nextNet = { ...curr, sampledAtMonoMs: nowMonoMs };
            } else if (sampler.kind === 'disk_read' || sampler.kind === 'disk_write') {
                const curr = parseProcDiskstats(await getDiskText());
                if (curr && this._prevDisk) {
                    const dtMs = nowMonoMs - this._prevDisk.sampledAtMonoMs;
                    const rate = sampler.kind === 'disk_read'
                        ? computeByteRate(this._prevDisk.readBytes, curr.readBytes, dtMs)
                        : computeByteRate(this._prevDisk.writeBytes, curr.writeBytes, dtMs);
                    if (rate !== null) {
                        const fmt = formatByteRate(rate);
                        readings.push({ id, category: descriptor.category, label: descriptor.label, value: fmt.value, unit: fmt.unit, sampledAt: nowWallMs });
                    }
                }
                if (curr)
                    nextDisk = { ...curr, sampledAtMonoMs: nowMonoMs };
            } else if (sampler.kind === 'storage_root') {
                const pct = await this._queryMountUsage('/', cancellable);
                if (pct !== null)
                    readings.push({ id, category: descriptor.category, label: descriptor.label, value: pct, unit: '%', sampledAt: nowWallMs });
            } else if (sampler.kind === 'gpu_busy') {
                const pct = parseGpuBusyPercent(await this._readText(sampler.path, cancellable));
                if (pct !== null)
                    readings.push({ id, category: descriptor.category, label: descriptor.label, value: pct, unit: '%', sampledAt: nowWallMs });
            } else if (sampler.kind === 'battery') {
                const [type, present, capacity] = await Promise.all([
                    this._readText(`${sampler.base}/type`, cancellable),
                    this._readText(`${sampler.base}/present`, cancellable),
                    this._readText(`${sampler.base}/capacity`, cancellable),
                ]);
                const val = parseBatteryReading({ type, present: present ?? '1', capacity });
                if (val !== null)
                    readings.push({ id, category: descriptor.category, label: descriptor.label, value: val, unit: '%', sampledAt: nowWallMs });
            } else if (sampler.kind === 'hwmon') {
                const val = parseHwmonScalar(await this._readText(sampler.path, cancellable), sampler.hwKind);
                if (val !== null)
                    readings.push({ id, category: descriptor.category, label: descriptor.label, value: val, unit: descriptor.unit, sampledAt: nowWallMs });
            }
        }

        if (nextCpu !== undefined)
            this._prevCpu = nextCpu;
        if (nextNet !== null)
            this._prevNet = nextNet;
        if (nextDisk !== null)
            this._prevDisk = nextDisk;

        return readings;
    }
}

export class SystemMetricsProvider {
    /**
     * @param {object} [options]
     * @param {object} [options.backend]
     * @param {number} [options.pollIntervalMs]
     */
    constructor(options = {}) {
        this._backend = options.backend || new NativeLinuxMetricsBackend();
        this._pollIntervalMs = Math.max(20, Number(options.pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
        this._cachedSensors = null;
        this._discoveryPromise = null;
        this._discoveryCancellable = null;
        this._cancellable = null;
        this._timerId = 0;
        this._active = false;
        this._destroyed = false;
        this._pollInFlight = false;
        this._pendingImmediatePoll = false;
        this._pollToken = 0;
        this._pollCount = 0;
        this._maxSensors = MAX_SELECTED_SENSORS;
        this._requestedIds = ['cpu_usage'];
        this._onReadings = null;
        this._sampleAll = false;
        this._onAllReadings = null;
        this._sawNonEmptySample = false;
    }

    /**
     * Discover available native system sensors (cached unless force=true).
     *
     * @param {{ force?: boolean }} [options]
     * @returns {Promise<Array<{ id: string, category: string, label: string, unit: string }>>}
     */
    async discoverSensors({ force = false } = {}) {
        if (this._destroyed)
            return [];
        if (!force && Array.isArray(this._cachedSensors))
            return this._cachedSensors.slice();
        if (!force && this._discoveryPromise)
            return this._discoveryPromise;

        if (this._discoveryCancellable) {
            try { this._discoveryCancellable.cancel(); } catch (e) {}
        }
        const cancellable = new Gio.Cancellable();
        this._discoveryCancellable = cancellable;

        const promise = (async () => {
            try {
                const list = await this._backend.discover(cancellable);
                if (!this._destroyed && !cancellable.is_cancelled())
                    this._cachedSensors = Array.isArray(list) ? list : [];
                return (this._cachedSensors || []).slice();
            } catch (e) {
                return (this._cachedSensors || []).slice();
            } finally {
                if (this._discoveryPromise === promise)
                    this._discoveryPromise = null;
                if (this._discoveryCancellable === cancellable)
                    this._discoveryCancellable = null;
            }
        })();
        this._discoveryPromise = promise;

        return promise;
    }

    /**
     * Begin periodic sampling for requested sensor IDs.
     *
     * @param {string[]} sensorIds
     * @param {(readings: Array<{ id: string, category?: string, label: string, value: number, unit: string, sampledAt: number }>) => void} onReadings
     * @param {{ maxSensors?: number, onAllReadings?: ((readings: Array<object>, descriptors: Array<object>) => void)|null }} [options]
     */
    start(sensorIds, onReadings, options = {}) {
        if (this._destroyed || typeof onReadings !== 'function')
            return;

        this.stop();

        const {
            maxSensors = MAX_SELECTED_SENSORS,
            onAllReadings = null,
        } = options || {};

        this._maxSensors = clampSensorCap(maxSensors, MAX_SELECTED_SENSORS);
        this._requestedIds = normalizeSelectedSensorIds(sensorIds, null, {
            maxSensors: this._maxSensors,
        });
        this._onReadings = onReadings;
        this._onAllReadings = typeof onAllReadings === 'function' ? onAllReadings : null;
        this._active = true;
        this._sawNonEmptySample = false;
        this._pollCount = 0;
        this._cancellable = new Gio.Cancellable();

        this._triggerPoll();
        this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._pollIntervalMs, () => {
            if (this._destroyed || !this._active) {
                this._timerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._triggerPoll();
            return GLib.SOURCE_CONTINUE;
        });
    }

    /**
     * Return true when periodic sensor polling is currently active.
     *
     * @returns {boolean}
     */
    isActive() {
        return Boolean(this._active && !this._destroyed);
    }

    /**
     * Update requested sensor IDs and/or cap without resetting delta baselines,
     * stopping the active timer, or clearing open-popover full-catalog sampling.
     *
     * @param {string[]|undefined} sensorIds
     * @param {{ maxSensors?: number }} [options]
     * @returns {boolean}
     */
    updateConfig(sensorIds, options = {}) {
        if (this._destroyed || !this._active)
            return false;

        const opts = options || {};
        if (opts.maxSensors !== undefined)
            this._maxSensors = clampSensorCap(opts.maxSensors, this._maxSensors);

        const nextIds = sensorIds !== undefined ? sensorIds : this._requestedIds;
        this._requestedIds = normalizeSelectedSensorIds(nextIds, null, {
            maxSensors: this._maxSensors,
        });

        if (this._pollInFlight)
            this._pendingImmediatePoll = true;
        else
            this._triggerPoll();

        return true;
    }

    /**
     * Toggle whether each poll samples all discovered sensors (for open popover)
     * or only the pinned panel sensors.
     *
     * @param {boolean} enabled
     */
    setSampleAll(enabled) {
        if (this._destroyed)
            return;
        const next = Boolean(enabled);
        const wasEnabled = this._sampleAll;
        this._sampleAll = next;
        if (!wasEnabled && next && this._active) {
            if (this._pollInFlight)
                this._pendingImmediatePoll = true;
            else
                this._triggerPoll();
        }
    }

    /**
     * Force sensor re-discovery, reset delta baselines, and trigger an immediate poll if active.
     *
     * @returns {Promise<Array<{ id: string, category: string, label: string, unit: string }>>}
     */
    async rescan() {
        if (this._destroyed)
            return [];
        this._backend?.resetBaselines?.();
        const sensors = await this.discoverSensors({ force: true });
        if (this._destroyed)
            return [];
        if (this._active) {
            if (this._pollInFlight)
                this._pendingImmediatePoll = true;
            else
                await this._triggerPoll();
        }
        return sensors;
    }

    async _triggerPoll() {
        if (this._destroyed || !this._active || this._pollInFlight)
            return;

        this._pollInFlight = true;
        this._pendingImmediatePoll = false;
        const pollToken = ++this._pollToken;
        const cancellable = this._cancellable;
        try {
            if (!this._cachedSensors)
                await this.discoverSensors();
            if (!this._active || this._destroyed || cancellable?.is_cancelled?.())
                return;

            this._pollCount++;
            const sensors = this._cachedSensors || [];
            const availableSet = new Set(sensors.map(s => s.id));
            let targetIds = this._requestedIds.filter(id => availableSet.has(id));
            if (targetIds.length === 0)
                targetIds = availableSet.has('cpu_usage') ? ['cpu_usage'] : [];

            let readings;
            if (this._sampleAll) {
                const allIds = sensors.map(s => s.id);
                const allReadings = allIds.length > 0
                    ? await this._backend.sample(allIds, cancellable)
                    : [];

                if (!this._active || this._destroyed || cancellable?.is_cancelled?.())
                    return;

                const byId = new Map();
                for (const reading of allReadings) {
                    if (reading && typeof reading.id === 'string' && !byId.has(reading.id))
                        byId.set(reading.id, reading);
                }

                readings = [];
                for (const id of targetIds) {
                    const reading = byId.get(id);
                    if (reading)
                        readings.push(reading);
                }

                // If all configured sensors failed/disappeared, fall back to CPU.
                if (readings.length === 0 && (this._sawNonEmptySample || this._pollCount > 1) && !targetIds.includes('cpu_usage') && availableSet.has('cpu_usage')) {
                    const cpuFallback = byId.get('cpu_usage');
                    if (cpuFallback)
                        readings = [cpuFallback];
                }

                if (this._sampleAll)
                    this._onAllReadings?.(allReadings, sensors.slice());
            } else {
                readings = targetIds.length > 0
                    ? await this._backend.sample(targetIds, cancellable)
                    : [];

                if (!this._active || this._destroyed || cancellable?.is_cancelled?.())
                    return;

                // If all configured sensors failed/disappeared, fall back to CPU.
                if (readings.length === 0 && (this._sawNonEmptySample || this._pollCount > 1) && !targetIds.includes('cpu_usage') && availableSet.has('cpu_usage')) {
                    readings = await this._backend.sample(['cpu_usage'], cancellable);
                    if (!this._active || this._destroyed || cancellable?.is_cancelled?.())
                        return;
                }
            }

            if (readings.length > 0)
                this._sawNonEmptySample = true;

            this._onReadings?.(readings.slice(0, this._maxSensors));
        } catch (e) {
            // Keep polling resilient across transient sysfs read failures.
        } finally {
            if (this._pollToken === pollToken) {
                this._pollInFlight = false;
                if (this._pendingImmediatePoll && this._active && !this._destroyed) {
                    this._pendingImmediatePoll = false;
                    this._triggerPoll();
                }
            }
        }
    }

    stop() {
        this._active = false;
        this._pollToken++;
        this._pendingImmediatePoll = false;
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._cancellable) {
            try { this._cancellable.cancel(); } catch (e) {}
            this._cancellable = null;
        }
        this._maxSensors = MAX_SELECTED_SENSORS;
        this._sampleAll = false;
        this._onReadings = null;
        this._onAllReadings = null;
        this._pollInFlight = false;
        this._backend?.resetBaselines?.();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this.stop();
        if (this._discoveryCancellable) {
            try { this._discoveryCancellable.cancel(); } catch (e) {}
            this._discoveryCancellable = null;
        }
        this._cachedSensors = null;
        this._discoveryPromise = null;
    }
}
