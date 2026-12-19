import {
  Action,
  ActionPanel,
  Icon,
  List,
  getApplications,
  getPreferenceValues,
  showToast,
  Toast,
  type ImageLike,
} from "@vicinae/api";
import { useEffect, useState } from "react";
import { discover, getDriver, quitApps, readOptions } from "./quit";
import type { AppTarget, QuitPreferences } from "./types";
import { UserFacingError } from "./types";
import { getErrorMessage } from "./utils";

/**
 * Icons rendered next to each app name. The full application list is fetched
 * once (a targeted `getApplications(name)` lookup filters the target as a
 * URL/path/UTI, so bare app names can match nothing) and matched locally.
 */

/**
 * Exceptions for apps whose process name differs from their bundle's display
 * name, so the exact match below cannot find them (VS Code's process is
 * "Code" while the app database lists it as "Visual Studio Code").
 */
const ICON_NAME_ALIASES: Record<string, string> = {
  code: "visual studio code",
};

/** Normalize for tolerant matching: lowercase, punctuation → spaces. */
function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function useAppIcons(names: string[]): Map<string, ImageLike> {
  const [icons, setIcons] = useState<Map<string, ImageLike>>(new Map());

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const apps = await getApplications();
        if (cancelled) return;
        setIcons((current) => {
          const next = new Map(current);
          for (const app of apps) {
            if (!app.icon) continue;
            const key = normalizeName(app.name);
            if (!next.has(key)) next.set(key, app.icon);
          }
          return next;
        });
      } catch (error) {
        console.error("Failed to look up application icons:", error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Exact match first (through the alias table when needed); otherwise try a
  // word-prefix match, since process names can be a prefix of the app's
  // display name. Substring matching is avoided on purpose: short process
  // names would match unrelated apps ("Safari" inside "SafariTools").
  const result = new Map<string, ImageLike>();
  const entries = [...icons.entries()];
  for (const name of names) {
    const normalized = normalizeName(name);
    const aliased = ICON_NAME_ALIASES[normalized];
    const icon =
      icons.get(normalized) ??
      (aliased ? icons.get(normalizeName(aliased)) : undefined) ??
      entries.find(([key]) => key.startsWith(`${normalized} `))?.[1] ??
      entries.find(([key]) => normalized.startsWith(`${key} `))?.[1];
    if (icon) result.set(name, icon);
  }
  return result;
}

export default function Command() {
  const [apps, setApps] = useState<AppTarget[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Load once when the view opens; the driver's process discovery runs in parallel.
  useEffect(() => {
    void (async () => {
      try {
        const options = readOptions(getPreferenceValues<QuitPreferences>());
        const { targets } = await discover(options, getDriver());
        setApps(targets);
      } catch (err) {
        console.error("Failed to list applications:", err);
        setError(err instanceof UserFacingError ? err.message : getErrorMessage(err));
      }
    })();
  }, []);

  async function quit(app: AppTarget) {
    try {
      const result = await quitApps({ targets: [app], skipped: [] }, readOptions(getPreferenceValues<QuitPreferences>()));
      const detail =
        result.remaining.length > 0
          ? `${app.name} did not close in time. Enable "Force Quit Stragglers" to close it anyway.`
          : `${app.name} was closed.`;
      await showToast({
        style: result.remaining.length > 0 ? Toast.Style.Failure : Toast.Style.Success,
        title: result.remaining.length > 0 ? `${app.name} is still running` : `Quit ${app.name}`,
        message: detail,
      });
      // Keep the view snappy: drop the app right away, no re-scan needed.
      setApps((current) => current?.filter((candidate) => candidate !== app) ?? null);
    } catch (err) {
      console.error(`Failed to quit ${app.name}:`, err);
      await showToast({
        style: Toast.Style.Failure,
        title: `Failed to quit ${app.name}`,
        message: err instanceof UserFacingError ? err.message : getErrorMessage(err),
      });
    }
  }

  if (error) {
    return <List.EmptyView icon={Icon.Xmark} title="Could not list applications" description={error} />;
  }

  return (
    <List isLoading={apps === null} searchBarPlaceholder="Search open applications...">
      {apps === null ? null : apps.length === 0 ? (
        <List.EmptyView title="No applications to quit" description="Nothing but system processes is running." />
      ) : (
        <AppRows apps={apps} onQuit={quit} />
      )}
    </List>
  );
}

/** Rows are split into their own component so icon lookups only re-run on app changes. */
function AppRows({ apps, onQuit }: { apps: AppTarget[]; onQuit: (app: AppTarget) => void }) {
  const names = apps.map((app) => app.name);
  const icons = useAppIcons(names);

  return (
    <>
      {apps.map((app) => (
        <List.Item
          key={`${app.name}:${app.pids[0] ?? 0}`}
          title={app.name}
          subtitle={`${app.pids.length} process${app.pids.length === 1 ? "" : "es"}`}
          icon={icons.get(app.name)}
          actions={
            <ActionPanel>
              <Action title={`Quit ${app.name}`} style={Action.Style.Destructive} onAction={() => onQuit(app)} />
            </ActionPanel>
          }
        />
      ))}
    </>
  );
}