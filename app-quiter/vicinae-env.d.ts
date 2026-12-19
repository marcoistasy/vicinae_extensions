/// <reference types="@vicinae/api">

/*
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 */

type ExtensionPreferences = {
  /** Keep Open - Comma-separated app names to never quit (e.g. Slack, Spotify). Case-insensitive; matches app names, window classes and bundle IDs. */
	"excluded-apps"?: string;

	/** Grace Period - How long to wait for apps to close on their own before reporting (or force quitting) the ones still running */
	"grace-period"?: "2000" | "5000" | "10000" | "30000";

	/** Force Quit Stragglers - After the grace period, forcibly kill apps that are still running. Unsaved work in those apps will be lost. */
	"force-quit"?: boolean;

	/** Confirm Before Quitting - Ask for confirmation before closing anything */
	"confirm-before-quit"?: boolean;
}

declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Command: Quit All Apps */
	export type QuitAllApps = Omit<ExtensionPreferences, never> & {
		
	}

	/** Command: Quit App */
	export type QuitApp = Omit<ExtensionPreferences, never> & {
		
	}
}

declare namespace ToolPreferences {
  
}

declare namespace Arguments {
  /** Command: Quit All Apps */
	export type QuitAllApps = {
		
	}

	/** Command: Quit App */
	export type QuitApp = {
		
	}
}