# Empty Trash

Empty the system Trash / Recycle Bin with a single Vicinae command, on macOS, Windows and Linux.

## What gets emptied

| Platform | Mechanism |
| --- | --- |
| macOS | AppleScript: `tell application "Finder" to empty trash`, with an item count check before/after |
| Windows | PowerShell: `Clear-RecycleBin -Force` for every ready drive, plus a filesystem verification pass over each `$Recycle.Bin` |
| Linux | `trash-empty` (trash-cli) or `gio trash --empty` when available; otherwise the FreeDesktop Trash folder (`~/.local/share/Trash`) is emptied directly |

On Linux the trash is emptied according to the [FreeDesktop.org Trash specification](https://specifications.freedesktop.org/trash-spec/trashspec-latest.html): `files/`, `expunged/` and their `trashinfo` sidecars are wiped, leaving a valid, empty trash. `XDG_DATA_HOME` is honoured when set.

## Safety & UX

- **Confirmation dialog** before anything is deleted (on by default; disable via the *Confirm Before Emptying* preference).
- **Animated toast** while emptying, replaced by a success or failure toast.
- **Verification**: after emptying, the platform driver checks that the trash is actually empty; a partial failure produces a clear error naming the problem (permissions, macOS automation permission, etc.).
- **Already empty** is reported as success, not an error.

## Preferences

| Preference | Default | Description |
| --- | --- | --- |
| Confirm Before Emptying | on | Show a confirmation dialog before permanently deleting anything. |

## Requirements

- **macOS**: the first run may ask for permission to control Finder (System Settings → Privacy & Security → Automation). The command still verifies the result even if automation is denied.
- **Windows**: Windows PowerShell (included with Windows).
- **Linux**: nothing required — the FreeDesktop trash folder is emptied directly when no CLI tool is available.

## Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

## Known limitations

- Windows: items locked by a running application cannot be deleted and are reported as a failure; close the app and run the command again.
- macOS: emptying a large trash can take a while; the AppleScript runs with a 10-minute timeout.