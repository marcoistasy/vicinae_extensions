import { LaunchProps, closeMainWindow, showToast, Toast } from "@vicinae/api";
import { toggleSystemTheme } from "./theme";

export default async function ToggleThemeCommand(_props: LaunchProps<{}>) {
  const { nowDark } = toggleSystemTheme();

  showToast({
    style: Toast.Style.Success,
    title: `${nowDark ? "Dark" : "Light"} Mode Activated`,
  });

  // Let the toast register briefly before closing the launcher window.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  closeMainWindow();

  return null;
}