/**
 * Preference values as delivered by Vicinae (checkboxes are booleans,
 * dropdowns and text fields are strings).
 */
export interface TrashPreferences {
  "confirm-before-empty"?: boolean;
}

/** An error whose title and message can be shown to the user as-is. */
export class UserFacingError extends Error {
  readonly title: string;

  constructor(title: string, message: string) {
    super(message);
    this.name = "UserFacingError";
    this.title = title;
  }
}