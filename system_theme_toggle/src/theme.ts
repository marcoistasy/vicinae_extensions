import { execFileSync } from "node:child_process";

type Platform = "mac" | "windows" | "linux";

function currentPlatform(): Platform {
  switch (process.platform) {
    case "darwin":
      return "mac";
    case "win32":
      return "windows";
    default:
      return "linux";
  }
}

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function readMacTheme(): boolean {
  try {
    // `defaults read` fails when the key is unset, which means light mode.
    const out = run("defaults", ["read", "-g", "AppleInterfaceStyle"]);
    return out.toLowerCase().includes("dark");
  } catch {
    return false;
  }
}

function setMac(dark: boolean): void {
  // Source of truth: the AppleInterfaceStyle global.
  run("defaults", ["write", "-g", "AppleInterfaceStyle", dark ? "Dark" : "Light"]);
  // Disable auto switching so macOS doesn't flip back on its day/night schedule.
  run("defaults", ["write", "-g", "AppleInterfaceStyleSwitchesAutomatically", "0"]);
  // Best-effort nudge for already-running apps via System Events.
  try {
    run("osascript", [
      "-e",
      `tell application "System Events" to tell appearance preferences to set dark mode to ${dark}`,
    ]);
  } catch {
    // Ignore; the defaults write above is authoritative.
  }
}

function readWindowsTheme(): boolean {
  try {
    const out = run("reg", [
      "query",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
      "/v",
      "AppsUseLightTheme",
    ]);
    const match = out.match(/0x([0-9a-fA-F]+)\s*$/m);
    const value = match ? parseInt(match[1], 16) : 1;
    return value === 0; // AppsUseLightTheme = 0 means dark mode
  } catch {
    return false;
  }
}

function setWindows(dark: boolean): void {
  const value = dark ? 1 : 0;
  run("reg", ["add", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "/v", "AppsUseLightTheme", "/t", "REG_DWORD", "/d", String(value), "/f"]);
  run("reg", ["add", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "/v", "SystemUsesLightTheme", "/t", "REG_DWORD", "/d", String(value), "/f"]);
  // Broadcast the change so the shell and open apps refresh.
  run("rundll32", ["user32.dll,UpdatePerUserSystemParameters", "1", "True"]);
}

function readLinuxTheme(): boolean {
  try {
    const out = run("gsettings", ["get", "org.gnome.desktop.interface", "color-scheme"]);
    return out.includes("prefer-dark");
  } catch {
    return false;
  }
}

function setLinux(dark: boolean): void {
  // org.gnome.desktop.interface color-scheme is honored by GNOME 42+ and by
  // xdg-desktop-portal based apps. KDE Plasma 5 look-and-feel themes are not
  // covered by this setting (best-effort there).
  run("gsettings", ["set", "org.gnome.desktop.interface", "color-scheme", dark ? "prefer-dark" : "default"]);
}

export interface ToggleResult {
  platform: Platform;
  nowDark: boolean;
}

export function toggleSystemTheme(): ToggleResult {
  const platform = currentPlatform();

  switch (platform) {
    case "mac": {
      const nowDark = !readMacTheme();
      setMac(nowDark);
      return { platform, nowDark };
    }
    case "windows": {
      const nowDark = !readWindowsTheme();
      setWindows(nowDark);
      return { platform, nowDark };
    }
    default: {
      const nowDark = !readLinuxTheme();
      setLinux(nowDark);
      return { platform, nowDark };
    }
  }
}