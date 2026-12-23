import { readFileSync } from "node:fs";
import type { AppTarget, Driver } from "../types";
import { UserFacingError } from "../types";
import { groupBy, run, signalApps } from "../utils";

/**
 * Linux has no single "list open applications" API, so the driver picks the
 * most precise source available for the running session:
 *
 *   1. Compositor IPC (Hyprland, Sway, niri) or wmctrl on X11: lists real
 *      windows and closes them with a normal close request.
 *   2. systemd user app scopes (GNOME, KDE, uwsm, ...): lists the apps the
 *      desktop launched and sends SIGTERM to each app's cgroup.
 *
 * Window ids are validated before being placed in a command string.
 */

interface Backend {
  label: string;
  detect(): boolean;
  list(): Promise<AppTarget[]>;
  close(apps: AppTarget[]): Promise<void>;
}

const HEX_ID = /^0x[0-9a-f]+$/i;
const NUM_ID = /^\d+$/;

function desktopIncludes(name: string): boolean {
  return (process.env.XDG_CURRENT_DESKTOP ?? "").toLowerCase().includes(name);
}

/** Merge window records that belong to the same process into one app. */
function windowsToApps<T extends { pid: number; name: string; id: string; alias?: string }>(
  windows: T[],
): AppTarget[] {
  return [...groupBy(windows, (w) => String(w.pid)).values()].map((group) => {
    const first = group[0] as T;
    return {
      name: first.name,
      pids: [first.pid],
      windows: group.map((w) => w.id),
      aliases: group.flatMap((w) => (w.alias ? [w.alias] : [])),
    };
  });
}

// ─── Hyprland ────────────────────────────────────────────────────────────────

interface HyprClient {
  address: string;
  pid: number;
  class?: string;
  initialClass?: string;
  mapped?: boolean;
}

export function parseHyprlandClients(stdout: string): AppTarget[] {
  const clients = JSON.parse(stdout.trim() || "[]") as HyprClient[];
  return windowsToApps(
    clients
      .filter((c) => c.mapped !== false && c.pid > 0 && HEX_ID.test(c.address))
      .map((c) => ({
        pid: c.pid,
        id: c.address,
        name: c.class || c.initialClass || `pid ${c.pid}`,
        alias: c.initialClass,
      })),
  );
}

const hyprland: Backend = {
  label: "Hyprland",
  detect: () => Boolean(process.env.HYPRLAND_INSTANCE_SIGNATURE) || desktopIncludes("hyprland"),
  async list() {
    const { stdout } = await run("hyprctl", ["clients", "-j"], {
      installHint: "hyprctl was not found. Make sure Hyprland's CLI is installed and in PATH.",
    });
    return parseHyprlandClients(stdout);
  },
  async close(apps) {
    const commands = apps
      .flatMap((app) => app.windows ?? [])
      .filter((id) => HEX_ID.test(id))
      .map((id) => `dispatch closewindow address:${id}`);
    if (commands.length === 0) return;
    // One batched IPC call closes every window at once.
    await run("hyprctl", ["--batch", commands.join(" ; ")]);
  },
};

// ─── Sway ────────────────────────────────────────────────────────────────────

interface SwayNode {
  id: number;
  pid?: number;
  app_id?: string | null;
  name?: string | null;
  window_properties?: { class?: string };
  nodes?: SwayNode[];
  floating_nodes?: SwayNode[];
}

export function parseSwayTree(stdout: string): AppTarget[] {
  const windows: { pid: number; id: string; name: string; alias?: string }[] = [];
  const walk = (node: SwayNode) => {
    const children = [...(node.nodes ?? []), ...(node.floating_nodes ?? [])];
    if (children.length === 0 && node.pid && node.pid > 0) {
      const appId = node.app_id || node.window_properties?.class || undefined;
      windows.push({
        pid: node.pid,
        id: String(node.id),
        name: appId || node.name || `pid ${node.pid}`,
        alias: appId,
      });
    }
    children.forEach(walk);
  };
  walk(JSON.parse(stdout) as SwayNode);
  return windowsToApps(windows);
}

const sway: Backend = {
  label: "Sway",
  detect: () => Boolean(process.env.SWAYSOCK) || desktopIncludes("sway"),
  async list() {
    const { stdout } = await run("swaymsg", ["-t", "get_tree", "-r"], {
      installHint: "swaymsg was not found. Make sure Sway is installed and swaymsg is in PATH.",
    });
    return parseSwayTree(stdout);
  },
  async close(apps) {
    const commands = apps
      .flatMap((app) => app.windows ?? [])
      .filter((id) => NUM_ID.test(id))
      .map((id) => `[con_id=${id}] kill`);
    if (commands.length === 0) return;
    await run("swaymsg", [commands.join("; ")]);
  },
};

// ─── niri ────────────────────────────────────────────────────────────────────

interface NiriWindow {
  id: number;
  pid?: number | null;
  app_id?: string | null;
  title?: string | null;
}

export function parseNiriWindows(stdout: string): AppTarget[] {
  const list = JSON.parse(stdout.trim() || "[]") as NiriWindow[];
  return windowsToApps(
    list
      .filter((w) => w.pid && w.pid > 0)
      .map((w) => ({
        pid: w.pid as number,
        id: String(w.id),
        name: w.app_id || w.title || `pid ${w.pid}`,
        alias: w.app_id ?? undefined,
      })),
  );
}

const niri: Backend = {
  label: "niri",
  detect: () => Boolean(process.env.NIRI_SOCKET) || desktopIncludes("niri"),
  async list() {
    const { stdout } = await run("niri", ["msg", "--json", "windows"], {
      installHint: "The niri CLI was not found. Make sure niri is installed and in PATH.",
    });
    return parseNiriWindows(stdout);
  },
  async close(apps) {
    const ids = apps.flatMap((app) => app.windows ?? []).filter((id) => NUM_ID.test(id));
    await Promise.allSettled(
      ids.map((id) => run("niri", ["msg", "action", "close-window", "--id", id])),
    );
  },
};

// ─── X11 (wmctrl) ────────────────────────────────────────────────────────────

export function parseWmctrl(stdout: string): AppTarget[] {
  const windows: { pid: number; id: string; name: string; alias?: string }[] = [];
  for (const line of stdout.split("\n")) {
    // <id> <desktop> <pid> <WM_CLASS> <host> <title...>
    const match = line.match(/^(0x[0-9a-f]+)\s+(-?\d+)\s+(\d+)\s+(\S+)\s+/i);
    if (!match) continue;
    const [, id, desktop, pid, wmClass] = match as unknown as [string, string, string, string, string];
    // Desktop -1 is a sticky window: panels, docks and the desktop itself.
    // PID 0 means the window did not advertise an owner, so it cannot be tracked.
    if (desktop === "-1" || Number(pid) <= 0) continue;
    windows.push({
      pid: Number(pid),
      id,
      name: wmClass.split(".").pop() || wmClass,
      alias: wmClass,
    });
  }
  return windowsToApps(windows);
}

const x11: Backend = {
  label: "X11",
  detect: () =>
    process.env.XDG_SESSION_TYPE === "x11" ||
    (Boolean(process.env.DISPLAY) && !process.env.WAYLAND_DISPLAY),
  async list() {
    const { stdout } = await run("wmctrl", ["-lpx"], {
      installHint:
        "wmctrl is required on X11 to list open windows. Install it with your package manager (e.g. sudo apt install wmctrl).",
    });
    return parseWmctrl(stdout);
  },
  async close(apps) {
    const ids = apps.flatMap((app) => app.windows ?? []).filter((id) => HEX_ID.test(id));
    await Promise.allSettled(ids.map((id) => run("wmctrl", ["-ic", id])));
  },
};

// ─── systemd user scopes (GNOME, KDE, uwsm, ...) ────────────────────────────

const LAUNCHER_PREFIX = /^(gnome|kde|flatpak|snap|cosmic|uwsm|niri|sway|hyprland|app)-/i;

/** `app-gnome-org.mozilla.firefox-4242.scope` → `org.mozilla.firefox` */
export function nameFromUnit(unit: string): string {
  let name = unit
    .replace(/\\x2d/gi, "-")
    .replace(/\.(scope|service)$/, "")
    .replace(/^app-/, "")
    .replace(/@.*$/, "")
    .replace(/-\d+$/, "");
  while (LAUNCHER_PREFIX.test(name) && name.replace(LAUNCHER_PREFIX, "").length > 0) {
    name = name.replace(LAUNCHER_PREFIX, "");
  }
  return name || unit;
}

/** Parse `systemctl --user list-units --plain --no-legend` into unit names. */
export function parseUnitList(stdout: string): string[] {
  return stdout
    .split("\n")
    .map((line) => line.trim().split(/\s+/)[0] ?? "")
    .filter((unit) => /^app-.+\.(scope|service)$/.test(unit));
}

/** Parse the blank-line separated blocks of `systemctl show -p Id -p ControlGroup`. */
export function parseUnitShow(stdout: string): { unit: string; cgroup: string }[] {
  return stdout
    .split(/\n\s*\n/)
    .map((block) => {
      const props = Object.fromEntries(
        block
          .split("\n")
          .map((line) => line.split(/=(.*)/s))
          .filter((parts) => parts.length >= 2)
          .map((parts) => [parts[0], parts[1]]),
      ) as Record<string, string>;
      return { unit: props.Id ?? "", cgroup: props.ControlGroup ?? "" };
    })
    .filter((entry) => entry.unit && entry.cgroup);
}

function readCgroupPids(cgroup: string): number[] {
  try {
    return readFileSync(`/sys/fs/cgroup${cgroup}/cgroup.procs`, "utf8")
      .split("\n")
      .map(Number)
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}

const SYSTEMCTL_HINT = "systemctl was not found. This fallback needs a systemd-based desktop session.";

/**
 * GNOME/KDE sometimes create two scopes for one app: a launcher-prefixed
 * parent (e.g. `app-gnome-google-chrome-3654.scope`, whose cgroup holds the
 * whole session) and the app's own scope (`app-com.google.Chrome-3654.scope`).
 * Both share the leader PID in their unit name. Keep the scope with the fewest
 * processes — that's the app's own scope — and drop the parent.
 */
export function dedupeSystemdApps(apps: AppTarget[]): AppTarget[] {
  const result: AppTarget[] = [];
  const indexByLeader = new Map<string, number>();
  for (const app of apps) {
    const leader = app.unit?.match(/-(\d+)\.(?:scope|service)$/)?.[1];
    if (!leader) {
      result.push(app);
      continue;
    }
    const index = indexByLeader.get(leader);
    if (index === undefined) {
      indexByLeader.set(leader, result.length);
      result.push(app);
    } else if (result[index] && app.pids.length < result[index].pids.length) {
      result[index] = app;
    }
  }
  return result;
}

const systemdScopes: Backend = {
  label: "systemd",
  detect: () => true,
  async list() {
    const { stdout: listing } = await run(
      "systemctl",
      ["--user", "list-units", "app-*", "--type=scope,service", "--state=running", "--plain", "--no-legend", "--no-pager", "--full"],
      { installHint: SYSTEMCTL_HINT },
    );
    const units = parseUnitList(listing);
    if (units.length === 0) return [];

    const { stdout: shown } = await run(
      "systemctl",
      ["--user", "show", "-p", "Id", "-p", "ControlGroup", ...units],
      { installHint: SYSTEMCTL_HINT },
    );
    const apps = parseUnitShow(shown).flatMap(({ unit, cgroup }) => {
      const pids = readCgroupPids(cgroup);
      // Without readable PIDs we could not tell whether the app really quit.
      if (pids.length === 0) return [];
      return [{ name: nameFromUnit(unit), pids, unit, aliases: [unit] }];
    });
    return dedupeSystemdApps(apps);
  },
  async close(apps) {
    const units = apps.flatMap((app) => (app.unit ? [app.unit] : []));
    if (units.length === 0) return;
    // A single call signals every app's cgroup at once.
    await run("systemctl", ["--user", "kill", "--signal=SIGTERM", ...units], {
      installHint: SYSTEMCTL_HINT,
    });
  },
};

// ─── Driver ──────────────────────────────────────────────────────────────────

/** One short line: our own hint for missing tools, otherwise the first line of stderr. */
function describeError(error: unknown): string {
  if (error instanceof UserFacingError) return error.message;
  const stderr = (error as { stderr?: string }).stderr?.trim();
  const text = stderr || (error instanceof Error ? error.message : String(error));
  return text.split("\n")[0] ?? text;
}

const BACKENDS: Backend[] = [hyprland, sway, niri, x11, systemdScopes];

let active: Backend | undefined;

export const linuxDriver: Driver = {
  label: "Linux",

  async listApps() {
    const problems: string[] = [];
    for (const backend of BACKENDS.filter((candidate) => candidate.detect())) {
      try {
        const apps = await backend.list();
        active = backend;
        return apps;
      } catch (error) {
        // Fall through to the next backend, but remember why this one failed.
        problems.push(`${backend.label}: ${describeError(error)}`);
      }
    }
    throw new UserFacingError(
      "Could not list open applications",
      problems.length > 0
        ? problems.join(" ")
        : "Could not detect Hyprland, Sway, niri, X11 or a systemd user session.",
    );
  },

  async closeApps(apps) {
    if (!active) throw new UserFacingError("Nothing to close", "Application list was not loaded.");
    await active.close(apps);
  },

  async forceApps(apps) {
    signalApps(apps, "SIGKILL");
  },
};
