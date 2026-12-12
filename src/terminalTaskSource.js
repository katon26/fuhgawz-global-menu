// SPDX-License-Identifier: GPL-3.0-or-later
// src/terminalTaskSource.js - Read-only /proc foreground command discovery for Linux terminals

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const SUPPORTED_TERMINALS = new Map([
    ['org.gnome.ptyxis', 'Terminal'],
    ['org.gnome.ptyxis.devel', 'Terminal'],
    ['app.devsuite.ptyxis', 'Terminal'],
    ['ptyxis', 'Terminal'],
    ['ptyxis-agent', 'Terminal'],
    ['org.gnome.terminal', 'Terminal'],
    ['gnome-terminal', 'Terminal'],
    ['gnome-terminal-server', 'Terminal'],
    ['org.gnome.console', 'Console'],
    ['gnome-console', 'Console'],
    ['kgx', 'Console'],
    ['alacritty', 'Alacritty'],
    ['com.alacritty.alacritty', 'Alacritty'],
    ['foot', 'Foot'],
    ['footclient', 'Foot'],
    ['kitty', 'Kitty'],
    ['wezterm', 'WezTerm'],
    ['wezterm-gui', 'WezTerm'],
    ['org.wezfurlong.wezterm', 'WezTerm'],
    ['ghostty', 'Ghostty'],
    ['com.mitchellh.ghostty', 'Ghostty'],
    ['konsole', 'Konsole'],
    ['org.kde.konsole', 'Konsole'],
    ['tilix', 'Tilix'],
    ['com.gexperts.tilix', 'Tilix'],
    ['blackbox', 'Black Box'],
    ['com.raggesilver.blackbox', 'Black Box'],
    ['terminator', 'Terminator'],
    ['xfce4-terminal', 'Terminal'],
    ['mate-terminal', 'Terminal'],
    ['xterm', 'XTerm'],
    ['uxterm', 'XTerm'],
    ['st', 'st'],
    ['st-256color', 'st'],
    ['urxvt', 'rxvt-unicode'],
    ['rxvt', 'rxvt'],
    ['guake', 'Guake'],
    ['yakuake', 'Yakuake'],
    ['rio', 'Rio'],
    ['contour', 'Contour'],
    ['qterminal', 'QTerminal'],
    ['sakura', 'Sakura'],
    ['lxterminal', 'LXTerminal'],
    ['tabby', 'Tabby'],
    ['warp', 'Warp'],
    ['dev.warp.warp', 'Warp'],
]);

// Process comm names in /proc/<pid>/stat (truncated to 15 chars by Linux TASK_COMM_LEN).
const TERMINAL_PROCESS_NAMES = new Map([
    ['ptyxis', { appId: 'org.gnome.ptyxis', appName: 'Terminal' }],
    ['ptyxis-agent', { appId: 'org.gnome.ptyxis', appName: 'Terminal' }],
    ['gnome-terminal-', { appId: 'org.gnome.terminal', appName: 'Terminal' }],
    ['gnome-terminal', { appId: 'org.gnome.terminal', appName: 'Terminal' }],
    ['kgx', { appId: 'org.gnome.console', appName: 'Console' }],
    ['gnome-console', { appId: 'org.gnome.console', appName: 'Console' }],
    ['alacritty', { appId: 'alacritty', appName: 'Alacritty' }],
    ['foot', { appId: 'foot', appName: 'Foot' }],
    ['kitty', { appId: 'kitty', appName: 'Kitty' }],
    ['wezterm-gui', { appId: 'wezterm-gui', appName: 'WezTerm' }],
    ['wezterm', { appId: 'wezterm', appName: 'WezTerm' }],
    ['ghostty', { appId: 'ghostty', appName: 'Ghostty' }],
    ['konsole', { appId: 'konsole', appName: 'Konsole' }],
    ['tilix', { appId: 'tilix', appName: 'Tilix' }],
    ['blackbox', { appId: 'blackbox', appName: 'Black Box' }],
    ['blackbox-termin', { appId: 'blackbox', appName: 'Black Box' }],
    ['terminator', { appId: 'terminator', appName: 'Terminator' }],
    ['xfce4-terminal', { appId: 'xfce4-terminal', appName: 'Terminal' }],
    ['mate-terminal', { appId: 'mate-terminal', appName: 'Terminal' }],
    ['xterm', { appId: 'xterm', appName: 'XTerm' }],
    ['uxterm', { appId: 'uxterm', appName: 'XTerm' }],
    ['st', { appId: 'st', appName: 'st' }],
    ['urxvt', { appId: 'urxvt', appName: 'rxvt-unicode' }],
    ['rxvt', { appId: 'rxvt', appName: 'rxvt' }],
    ['guake', { appId: 'guake', appName: 'Guake' }],
    ['yakuake', { appId: 'yakuake', appName: 'Yakuake' }],
    ['rio', { appId: 'rio', appName: 'Rio' }],
    ['contour', { appId: 'contour', appName: 'Contour' }],
    ['qterminal', { appId: 'qterminal', appName: 'QTerminal' }],
    ['sakura', { appId: 'sakura', appName: 'Sakura' }],
    ['lxterminal', { appId: 'lxterminal', appName: 'LXTerminal' }],
]);

const COMPANION_AGENTS = new Map([
    ['org.gnome.ptyxis', ['ptyxis-agent', 'ptyxis']],
    ['org.gnome.ptyxis.devel', ['ptyxis-agent', 'ptyxis']],
    ['app.devsuite.ptyxis', ['ptyxis-agent', 'ptyxis']],
    ['ptyxis', ['ptyxis-agent', 'ptyxis']],
    ['org.gnome.terminal', ['gnome-terminal-', 'gnome-terminal']],
    ['gnome-terminal', ['gnome-terminal-', 'gnome-terminal']],
    ['gnome-terminal-server', ['gnome-terminal-', 'gnome-terminal']],
    ['footclient', ['foot']],
]);

const CGROUP_TERMINAL_MATCHERS = [
    { re: /ptyxis/i, appId: 'org.gnome.ptyxis', appName: 'Terminal' },
    { re: /gnome[.-]terminal/i, appId: 'org.gnome.terminal', appName: 'Terminal' },
    { re: /gnome[.-]console|\bkgx\b/i, appId: 'org.gnome.console', appName: 'Console' },
    { re: /vte-spawn/i, appId: 'terminal', appName: 'Terminal' },
    { re: /konsole/i, appId: 'konsole', appName: 'Konsole' },
    { re: /alacritty/i, appId: 'alacritty', appName: 'Alacritty' },
    { re: /kitty/i, appId: 'kitty', appName: 'Kitty' },
    { re: /wezterm/i, appId: 'wezterm', appName: 'WezTerm' },
    { re: /ghostty/i, appId: 'ghostty', appName: 'Ghostty' },
    { re: /tilix/i, appId: 'tilix', appName: 'Tilix' },
    { re: /blackbox/i, appId: 'blackbox', appName: 'Black Box' },
    { re: /\bfoot\b/i, appId: 'foot', appName: 'Foot' },
    { re: /terminator/i, appId: 'terminator', appName: 'Terminator' },
];

const INTERACTIVE_SHELLS = new Set([
    'sh',
    'bash',
    'zsh',
    'fish',
    'dash',
    'ash',
    'ksh',
    'mksh',
    'tcsh',
    'csh',
    'nu',
    'elvish',
    'pwsh',
    'xonsh',
]);

const WRAPPER_COMMANDS = new Set([
    'sudo',
    'doas',
    'pkexec',
    'su',
    'env',
    'nice',
    'ionice',
    'stdbuf',
    'time',
    'timeout',
    'nohup',
]);

const TERMINAL_TASK_ID = 'terminal-foreground-command';
const UNIX98_PTY_SLAVE_MAJOR_MIN = 136;
const UNIX98_PTY_SLAVE_MAJOR_MAX = 143;

function isUnix98Pty(ttyNr) {
    if (!Number.isInteger(ttyNr) || ttyNr <= 0)
        return false;
    const major = (ttyNr >> 8) & 0xfff;
    return major >= UNIX98_PTY_SLAVE_MAJOR_MIN && major <= UNIX98_PTY_SLAVE_MAJOR_MAX;
}

/**
 * Parse a single /proc/<pid>/stat line without reading command arguments or environment.
 *
 * @param {string} rawStat
 * @returns {{ pid: number, comm: string, state: string, ppid: number, pgrp: number, session: number, ttyNr: number, tpgid: number }|null}
 */
export function parseProcStat(rawStat) {
    if (typeof rawStat !== 'string' || !rawStat.trim())
        return null;

    const openParen = rawStat.indexOf('(');
    const closeParen = rawStat.lastIndexOf(')');
    if (openParen <= 0 || closeParen <= openParen)
        return null;

    const pid = Number.parseInt(rawStat.slice(0, openParen).trim(), 10);
    const comm = rawStat.slice(openParen + 1, closeParen);
    const rest = rawStat.slice(closeParen + 1).trim().split(/\s+/);
    if (!Number.isInteger(pid) || pid <= 0 || !comm || rest.length < 6)
        return null;

    const state = rest[0];
    const ppid = Number.parseInt(rest[1], 10);
    const pgrp = Number.parseInt(rest[2], 10);
    const session = Number.parseInt(rest[3], 10);
    const ttyNr = Number.parseInt(rest[4], 10);
    const tpgid = Number.parseInt(rest[5], 10);

    if (![ppid, pgrp, session, ttyNr, tpgid].every(Number.isInteger))
        return null;

    return { pid, comm, state, ppid, pgrp, session, ttyNr, tpgid };
}

/**
 * Classify a /proc/<pid>/cgroup string into a known terminal app identity.
 *
 * @param {string|null|undefined} cgroupText
 * @returns {{ appId: string, appName: string }|null}
 */
export function classifyTerminalCgroup(cgroupText) {
    if (typeof cgroupText !== 'string' || !cgroupText.trim())
        return null;
    for (const matcher of CGROUP_TERMINAL_MATCHERS) {
        if (matcher.re.test(cgroupText))
            return { appId: matcher.appId, appName: matcher.appName };
    }
    return null;
}

/**
 * Identify whether a Meta.Window belongs to a supported Linux terminal emulator.
 *
 * @param {object|null} metaWindow
 * @returns {{ appId: string, appName: string, pid: number }|null}
 */
export function isSupportedTerminalWindow(metaWindow) {
    if (!metaWindow)
        return null;

    let pid = 0;
    try {
        pid = Number(metaWindow.get_pid?.() ?? 0);
    } catch (e) {
        pid = 0;
    }
    if (!Number.isInteger(pid) || pid <= 0)
        return null;

    const candidates = [];
    try {
        const appId = metaWindow.get_gtk_application_id?.();
        if (appId) candidates.push(String(appId));
    } catch (e) {}
    try {
        const wmClass = metaWindow.get_wm_class?.();
        if (wmClass) candidates.push(String(wmClass));
    } catch (e) {}

    for (const raw of candidates) {
        const normalized = raw.trim().toLowerCase().replace(/\.desktop$/, '');
        if (SUPPORTED_TERMINALS.has(normalized)) {
            return {
                appId: normalized,
                appName: SUPPORTED_TERMINALS.get(normalized),
                pid,
            };
        }
    }

    return null;
}

function buildProcIndex(procEntries) {
    const byPid = new Map();
    const childrenByPpid = new Map();
    const byTty = new Map();
    for (const entry of procEntries) {
        if (!entry || !Number.isInteger(entry.pid))
            continue;
        byPid.set(entry.pid, entry);
        let children = childrenByPpid.get(entry.ppid);
        if (!children) {
            children = [];
            childrenByPpid.set(entry.ppid, children);
        }
        children.push(entry);
        if (Number.isInteger(entry.ttyNr) && entry.ttyNr > 0) {
            let ttyList = byTty.get(entry.ttyNr);
            if (!ttyList) {
                ttyList = [];
                byTty.set(entry.ttyNr, ttyList);
            }
            ttyList.push(entry);
        }
    }
    return { byPid, childrenByPpid, byTty };
}

function unwrapWrapperLeader(leader, childrenByPpid, claimedTtys) {
    if (!leader || !WRAPPER_COMMANDS.has(String(leader.comm || '').toLowerCase()))
        return leader;

    const visited = new Set([leader.pid]);
    const queue = [{ entry: leader, depth: 0, selecting: true }];
    let best = null;
    let bestScore = -Infinity;

    while (queue.length > 0) {
        const { entry, depth, selecting } = queue.shift();
        const children = childrenByPpid.get(entry.pid) || [];
        for (const child of children) {
            if (visited.has(child.pid))
                continue;
            visited.add(child.pid);
            if (Number.isInteger(child.ttyNr) && child.ttyNr > 0 && claimedTtys)
                claimedTtys.add(child.ttyNr);

            const commLower = String(child.comm || '').toLowerCase();
            const isShell = INTERACTIVE_SHELLS.has(commLower);
            const isWrapper = WRAPPER_COMMANDS.has(commLower);
            if (selecting && !isShell && !isWrapper) {
                const isFgOnTty = child.ttyNr > 0 && child.tpgid > 0 && child.pgrp === child.tpgid;
                // Prefer the shallowest real command launched under the wrapper (e.g. dnf5),
                // not transient grandchildren it later spawns (e.g. RPM scriptlet helpers).
                const score = (isFgOnTty ? 1000 : 0) - depth * 10;
                if (score > bestScore) {
                    bestScore = score;
                    best = child;
                }
                // Continue traversing only to claim any nested child PTYs in claimedTtys.
                queue.push({ entry: child, depth: depth + 1, selecting: false });
            } else {
                queue.push({ entry: child, depth: depth + 1, selecting });
            }
        }
    }

    return best || leader;
}

function resolveForegroundForTty(ttyNr, ttyEntries, allTtyEntries, childrenByPpid, claimedTtys, rootPidSet = null) {
    if (!Number.isInteger(ttyNr) || ttyNr <= 0)
        return null;
    if (claimedTtys && claimedTtys.has(ttyNr))
        return null;

    const pool = (allTtyEntries && allTtyEntries.length > 0) ? allTtyEntries : ttyEntries;
    if (!pool || pool.length === 0)
        return null;

    const shellEntry = (rootPidSet
        ? ttyEntries.find(e => INTERACTIVE_SHELLS.has(e.comm.toLowerCase()) && rootPidSet.has(e.ppid))
        : null)
        || ttyEntries.find(e => INTERACTIVE_SHELLS.has(e.comm.toLowerCase()))
        || pool.find(e => INTERACTIVE_SHELLS.has(e.comm.toLowerCase()));

    const tpgid = (shellEntry && Number.isInteger(shellEntry.tpgid) && shellEntry.tpgid > 0)
        ? shellEntry.tpgid
        : (pool.find(e => Number.isInteger(e.tpgid) && e.tpgid > 0)?.tpgid ?? -1);

    if (!Number.isInteger(tpgid) || tpgid <= 0)
        return null;

    if (shellEntry && tpgid === shellEntry.pgrp)
        return null;

    const fgCandidates = pool.filter(entry => entry.ttyNr === ttyNr && entry.pgrp === tpgid);
    if (fgCandidates.length === 0)
        return null;

    const nonShellCandidates = fgCandidates.filter(entry => !INTERACTIVE_SHELLS.has(entry.comm.toLowerCase()));
    if (nonShellCandidates.length === 0)
        return null;

    const rawLeader = nonShellCandidates.find(entry => entry.pid === tpgid)
        || nonShellCandidates[nonShellCandidates.length - 1];

    if (claimedTtys)
        claimedTtys.add(ttyNr);

    const resolved = unwrapWrapperLeader(rawLeader, childrenByPpid, claimedTtys);
    const basename = GLib.path_get_basename(String(resolved.comm || '').trim());
    if (!basename)
        return null;

    return { command: basename, pid: resolved.pid, ttyNr };
}

function resolveForRootPids(rootPids, procIndex, claimedTtys, excludedPids = null, seenResolvedPids = null) {
    const { byPid, childrenByPpid, byTty } = procIndex;
    const validRoots = [];
    const visited = new Set();
    const queue = [];

    for (const pid of rootPids) {
        if (!Number.isInteger(pid) || pid <= 0 || !byPid.has(pid))
            continue;
        if (excludedPids && excludedPids.has(pid))
            continue;
        if (visited.has(pid))
            continue;
        visited.add(pid);
        validRoots.push(pid);
        queue.push({ pid, depth: 0 });
    }

    if (validRoots.length === 0)
        return [];

    const rootPidSet = new Set(validRoots);
    const descendantsByTty = new Map();
    const ttyMinDepth = new Map();

    while (queue.length > 0) {
        const { pid: cur, depth } = queue.shift();
        const children = childrenByPpid.get(cur) || [];
        for (const child of children) {
            if (visited.has(child.pid))
                continue;
            if (excludedPids && excludedPids.has(child.pid))
                continue;
            visited.add(child.pid);
            const childDepth = depth + 1;
            if (Number.isInteger(child.ttyNr) && child.ttyNr > 0) {
                let list = descendantsByTty.get(child.ttyNr);
                if (!list) {
                    list = [];
                    descendantsByTty.set(child.ttyNr, list);
                }
                list.push(child);
                const prevDepth = ttyMinDepth.get(child.ttyNr);
                if (prevDepth === undefined || childDepth < prevDepth)
                    ttyMinDepth.set(child.ttyNr, childDepth);
            }
            queue.push({ pid: child.pid, depth: childDepth });
        }
    }

    // Resolve PTYs by shallowest process-tree depth first (then ttyNr) so parent PTYs
    // (e.g. bash -> sudo on pts/3) always unwrap and claim child PTYs (e.g. sudo use_pty -> dnf5)
    // even when Linux devpts recycles a numerically lower PTY such as pts/0.
    const sortedTtys = Array.from(descendantsByTty.keys()).sort((a, b) => {
        const depthDiff = (ttyMinDepth.get(a) ?? 0) - (ttyMinDepth.get(b) ?? 0);
        return depthDiff !== 0 ? depthDiff : (a - b);
    });
    const results = [];
    const localSeenPids = seenResolvedPids || new Set();
    for (const ttyNr of sortedTtys) {
        const fg = resolveForegroundForTty(
            ttyNr,
            descendantsByTty.get(ttyNr),
            byTty.get(ttyNr),
            childrenByPpid,
            claimedTtys,
            rootPidSet
        );
        if (fg && !localSeenPids.has(fg.pid)) {
            localSeenPids.add(fg.pid);
            results.push(fg);
        }
    }

    results.sort((a, b) => b.pid - a.pid);
    return results;
}

/**
 * Resolve the primary active foreground command basename for a terminal PID from /proc/<pid>/stat entries.
 * Supports both single-tab and multi-tab terminals (skipping idle shell tabs and unwrapping sudo/wrappers).
 *
 * @param {number} terminalPid
 * @param {Array<ReturnType<typeof parseProcStat>>} procEntries
 * @returns {{ command: string, pid: number, ttyNr: number }|null}
 */
export function resolveTerminalForegroundCommand(terminalPid, procEntries) {
    if (!Number.isInteger(terminalPid) || terminalPid <= 0 || !Array.isArray(procEntries))
        return null;

    const procIndex = buildProcIndex(procEntries);
    const claimedTtys = new Set();
    const results = resolveForRootPids([terminalPid], procIndex, claimedTtys);
    return results.length > 0 ? results[0] : null;
}

function hasExcludedAncestor(entry, byPid, excludedPids) {
    if (!excludedPids || excludedPids.size === 0)
        return false;
    let cur = entry;
    let hops = 0;
    while (cur && hops < 64) {
        if (excludedPids.has(cur.pid))
            return true;
        if (!cur.ppid || cur.ppid === cur.pid)
            break;
        cur = byPid.get(cur.ppid);
        hops++;
    }
    return false;
}

function countPtyAncestors(entry, byPid) {
    let count = 0;
    let cur = entry ? byPid.get(entry.ppid) : null;
    let hops = 0;
    while (cur && hops < 64) {
        if (Number.isInteger(cur.ttyNr) && cur.ttyNr > 0)
            count++;
        if (!cur.ppid || cur.ppid === cur.pid)
            break;
        cur = byPid.get(cur.ppid);
        hops++;
    }
    return count;
}

/**
 * Resolve all active foreground commands across focused and background Linux terminals.
 * Handles direct-child terminals, IPC-agent terminals (Ptyxis, GNOME Terminal, Foot),
 * multi-tab PTYs, wrapper commands (sudo -> dnf5), and systemd-scoped VTE shells.
 *
 * @param {Array<ReturnType<typeof parseProcStat>>} procEntries
 * @param {object} [options]
 * @param {{ appId: string, appName: string, pid: number }|null} [options.focusedTerminal]
 * @param {Set<number>|null} [options.excludedPids]
 * @param {(pid: number) => (string|null)} [options.readProcCgroup]
 * @returns {Array<{ appId: string, appName: string, command: string, pid: number, ttyNr: number }>}
 */
export function resolveAllTerminalForegroundCommands(procEntries, options = {}) {
    if (!Array.isArray(procEntries) || procEntries.length === 0)
        return [];

    const {
        focusedTerminal = null,
        excludedPids = null,
        readProcCgroup = null,
    } = options;

    const procIndex = buildProcIndex(procEntries);
    const { byPid, childrenByPpid, byTty } = procIndex;
    const claimedTtys = new Set();
    const seenResolvedPids = new Set();
    const collected = [];

    // 1. Focused terminal (including companion IPC agents like ptyxis-agent / gnome-terminal-server)
    if (focusedTerminal && Number.isInteger(focusedTerminal.pid) && focusedTerminal.pid > 0 &&
        (!excludedPids || !excludedPids.has(focusedTerminal.pid))) {
        const focusedRoots = [focusedTerminal.pid];
        const companionComms = COMPANION_AGENTS.get(focusedTerminal.appId) || [];
        if (companionComms.length > 0) {
            const companionSet = new Set(companionComms);
            for (const entry of procEntries) {
                if (entry && companionSet.has(String(entry.comm || '').toLowerCase()) &&
                    (!excludedPids || !excludedPids.has(entry.pid))) {
                    focusedRoots.push(entry.pid);
                }
            }
        }
        const focusedMatches = resolveForRootPids(focusedRoots, procIndex, claimedTtys, excludedPids, seenResolvedPids);
        for (const match of focusedMatches) {
            collected.push({
                appId: focusedTerminal.appId,
                appName: focusedTerminal.appName,
                command: match.command,
                pid: match.pid,
                ttyNr: match.ttyNr,
            });
        }
    }

    // 2. All running terminal / terminal-agent processes in the session (handles background terminals & multi-tab agents)
    for (const entry of procEntries) {
        if (!entry || !Number.isInteger(entry.pid))
            continue;
        if (excludedPids && excludedPids.has(entry.pid))
            continue;
        const termMeta = TERMINAL_PROCESS_NAMES.get(String(entry.comm || '').toLowerCase());
        if (!termMeta)
            continue;
        const matches = resolveForRootPids([entry.pid], procIndex, claimedTtys, excludedPids, seenResolvedPids);
        for (const match of matches) {
            collected.push({
                appId: termMeta.appId,
                appName: termMeta.appName,
                command: match.command,
                pid: match.pid,
                ttyNr: match.ttyNr,
            });
        }
    }

    // 3. Systemd-scoped VTE/terminal shells (e.g., vte-spawn-*.scope or app-org.gnome.Ptyxis-*.scope
    //    where the shell's PPID is systemd --user rather than the terminal GUI PID).
    if (typeof readProcCgroup === 'function') {
        const candidateShells = [];
        for (const entry of procEntries) {
            if (!entry || !Number.isInteger(entry.pid))
                continue;
            if (!INTERACTIVE_SHELLS.has(String(entry.comm || '').toLowerCase()))
                continue;
            if (!isUnix98Pty(entry.ttyNr) || claimedTtys.has(entry.ttyNr))
                continue;
            if (!Number.isInteger(entry.tpgid) || entry.tpgid <= 0 || entry.tpgid === entry.pgrp)
                continue;
            if (hasExcludedAncestor(entry, byPid, excludedPids))
                continue;
            candidateShells.push(entry);
        }

        candidateShells.sort((a, b) => {
            const ancDiff = countPtyAncestors(a, byPid) - countPtyAncestors(b, byPid);
            return ancDiff !== 0 ? ancDiff : (a.ttyNr - b.ttyNr);
        });
        for (const shell of candidateShells) {
            if (claimedTtys.has(shell.ttyNr))
                continue;
            let cgroupText = null;
            try {
                cgroupText = readProcCgroup(shell.pid);
            } catch (e) {
                cgroupText = null;
            }
            const termMeta = classifyTerminalCgroup(cgroupText);
            if (!termMeta)
                continue;
            const ttyPool = byTty.get(shell.ttyNr) || [shell];
            const fg = resolveForegroundForTty(
                shell.ttyNr,
                ttyPool,
                ttyPool,
                childrenByPpid,
                claimedTtys
            );
            if (fg && !seenResolvedPids.has(fg.pid)) {
                seenResolvedPids.add(fg.pid);
                collected.push({
                    appId: termMeta.appId,
                    appName: termMeta.appName,
                    command: fg.command,
                    pid: fg.pid,
                    ttyNr: fg.ttyNr,
                });
            }
        }
    }

    return collected;
}

function defaultReadProcStatEntries() {
    const procDir = Gio.File.new_for_path('/proc');
    const entries = [];
    const decoder = new TextDecoder();
    let enumerator = null;
    try {
        enumerator = procDir.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            const name = info.get_name();
            if (!/^\d+$/.test(name))
                continue;
            try {
                const statFile = Gio.File.new_for_path(`/proc/${name}/stat`);
                const [ok, bytes] = statFile.load_contents(null);
                if (!ok)
                    continue;
                const parsed = parseProcStat(decoder.decode(bytes));
                if (parsed)
                    entries.push(parsed);
            } catch (e) {
                // Process may exit or deny read between listing and stat read.
            }
        }
    } catch (e) {
        return [];
    } finally {
        try { enumerator?.close(null); } catch (e) {}
    }
    return entries;
}

function defaultReadProcCgroup(pid) {
    if (!Number.isInteger(pid) || pid <= 0)
        return null;
    try {
        const cgroupFile = Gio.File.new_for_path(`/proc/${pid}/cgroup`);
        const [ok, bytes] = cgroupFile.load_contents(null);
        if (!ok || !bytes)
            return null;
        return new TextDecoder().decode(bytes);
    } catch (e) {
        return null;
    }
}

function defaultListWindows() {
    try {
        if (typeof globalThis.global?.display?.list_all_windows === 'function')
            return globalThis.global.display.list_all_windows();
        if (typeof globalThis.global?.get_window_actors === 'function')
            return globalThis.global.get_window_actors().map(a => a?.meta_window).filter(Boolean);
    } catch (e) {}
    return null;
}

export class TerminalTaskSource {
    /**
     * @param {object} taskManager
     * @param {object} [options]
     * @param {() => Array<object>} [options.readProcStatEntries]
     * @param {(pid: number) => (string|null)} [options.readProcCgroup]
     * @param {() => (Array<object>|null)} [options.listWindows]
     * @param {number} [options.pollIntervalMs]
     */
    constructor(taskManager, options = {}) {
        this._taskManager = taskManager;
        this._readProcStatEntries = options.readProcStatEntries || defaultReadProcStatEntries;
        this._readProcCgroup = options.readProcCgroup !== undefined
            ? options.readProcCgroup
            : defaultReadProcCgroup;
        this._listWindows = options.listWindows !== undefined
            ? options.listWindows
            : defaultListWindows;
        this._pollIntervalMs = Math.max(400, Number(options.pollIntervalMs) || 1200);
        this._active = false;
        this._destroyed = false;
        this._focusedWindow = null;
        this._focusedTerminal = null;
        this._winUnmanagedId = 0;
        this._timerId = 0;
        this._lastKey = null;
        this._activeTaskSignatures = new Map();
        this._closedWindowPids = new Set();
    }

    _hasOtherLiveWindowForPid(pid, excludingWindow = null) {
        if (!Number.isInteger(pid) || pid <= 0 || typeof this._listWindows !== 'function')
            return false;
        let windows = null;
        try {
            windows = this._listWindows();
        } catch (e) {
            return false;
        }
        if (!Array.isArray(windows))
            return false;
        return windows.some(win => {
            if (!win || win === excludingWindow)
                return false;
            try {
                return Number(win.get_pid?.() ?? 0) === pid;
            } catch (e) {
                return false;
            }
        });
    }

    setActive(active) {
        if (this._destroyed)
            return;
        const next = Boolean(active);
        if (this._active === next)
            return;
        this._active = next;
        if (next) {
            this.pollOnce();
            this._ensureTimer();
        } else {
            this._stopTimer();
            this._clearAllTasks();
        }
    }

    setFocusedWindow(metaWindow) {
        if (this._destroyed)
            return;
        if (this._focusedWindow === metaWindow)
            return;

        this._disconnectWindow();
        this._focusedWindow = metaWindow || null;
        this._focusedTerminal = isSupportedTerminalWindow(this._focusedWindow);

        if (this._focusedTerminal) {
            this._closedWindowPids.delete(this._focusedTerminal.pid);
        }

        if (this._focusedWindow && this._focusedTerminal && typeof this._focusedWindow.connect === 'function') {
            const trackedWin = this._focusedWindow;
            const trackedPid = this._focusedTerminal.pid;
            try {
                this._winUnmanagedId = this._focusedWindow.connect('unmanaged', () => {
                    if (!this._hasOtherLiveWindowForPid(trackedPid, trackedWin))
                        this._closedWindowPids.add(trackedPid);
                    this.setFocusedWindow(null);
                    if (this._active)
                        this.pollOnce();
                });
            } catch (e) {
                this._winUnmanagedId = 0;
            }
        }

        if (this._active) {
            this.pollOnce();
            this._ensureTimer();
        }
    }

    pollOnce() {
        if (this._destroyed || !this._active) {
            this._clearAllTasks();
            return;
        }

        const entries = this._readProcStatEntries();
        if (this._closedWindowPids.size > 0) {
            const livePids = new Set(entries.map(e => e?.pid));
            for (const closedPid of Array.from(this._closedWindowPids)) {
                if (!livePids.has(closedPid) || this._hasOtherLiveWindowForPid(closedPid, null))
                    this._closedWindowPids.delete(closedPid);
            }
        }

        const commands = resolveAllTerminalForegroundCommands(entries, {
            focusedTerminal: this._focusedTerminal,
            excludedPids: this._closedWindowPids.size > 0 ? this._closedWindowPids : null,
            readProcCgroup: this._readProcCgroup,
        });

        if (commands.length === 0) {
            this._clearAllTasks();
            return;
        }

        const nextTaskIds = new Set();
        for (let i = 0; i < commands.length; i++) {
            const cmd = commands[i];
            const taskId = i === 0 ? TERMINAL_TASK_ID : `${TERMINAL_TASK_ID}-${cmd.ttyNr}`;
            const sig = `${cmd.appId}:${cmd.ttyNr}:${cmd.command}`;
            nextTaskIds.add(taskId);

            if (this._activeTaskSignatures.get(taskId) === sig)
                continue;

            this._activeTaskSignatures.set(taskId, sig);
            this._taskManager?.upsertTransientTask?.({
                id: taskId,
                appId: cmd.appId,
                appLabel: cmd.appName,
                title: `${cmd.appName} · ${cmd.command}`,
                summary: cmd.command,
                progress: 0.0,
                progressVisible: false,
                count: 0,
                countVisible: false,
                indeterminate: true,
                source: 'terminal',
                state: 'running',
                canCancel: false,
                uri: null,
            });
        }

        for (const existingId of Array.from(this._activeTaskSignatures.keys())) {
            if (!nextTaskIds.has(existingId)) {
                this._activeTaskSignatures.delete(existingId);
                this._taskManager?.removeTransientTask?.(existingId);
            }
        }

        this._lastKey = this._activeTaskSignatures.get(TERMINAL_TASK_ID) ?? null;
    }

    _ensureTimer() {
        if (this._timerId || !this._active || this._destroyed)
            return;
        this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._pollIntervalMs, () => {
            if (this._destroyed || !this._active) {
                this._timerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this.pollOnce();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
    }

    _disconnectWindow() {
        if (this._focusedWindow && this._winUnmanagedId && typeof this._focusedWindow.disconnect === 'function') {
            try { this._focusedWindow.disconnect(this._winUnmanagedId); } catch (e) {}
        }
        this._winUnmanagedId = 0;
    }

    _clearTask() {
        this._clearAllTasks();
    }

    _clearAllTasks() {
        if (this._activeTaskSignatures.size === 0 && this._lastKey === null)
            return;
        for (const taskId of Array.from(this._activeTaskSignatures.keys())) {
            this._taskManager?.removeTransientTask?.(taskId);
        }
        this._activeTaskSignatures.clear();
        this._lastKey = null;
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._active = false;
        this._stopTimer();
        this._disconnectWindow();
        this._focusedWindow = null;
        this._focusedTerminal = null;
        this._closedWindowPids.clear();
        this._clearAllTasks();
        this._taskManager = null;
    }
}
