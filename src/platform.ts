import { win32, posix } from "node:path";

export function dataFolder(
  platform: NodeJS.Platform,
  home: string,
  env: NodeJS.ProcessEnv,
) {
  if (env.QUIZ_DIR) return env.QUIZ_DIR;
  if (platform === "win32")
    return win32.join(
      env.LOCALAPPDATA || win32.join(home, "AppData", "Local"),
      "Quiz Night",
    );
  const root =
    platform === "darwin"
      ? posix.join(home, "Library", "Application Support")
      : env.XDG_DATA_HOME || posix.join(home, ".local", "share");
  return posix.join(root, "Quiz Night");
}

export function browserCommand(
  platform: NodeJS.Platform,
  url: string,
  env: NodeJS.ProcessEnv,
): [string, string[]] {
  if (platform === "win32")
    return [
      win32.join(env.SystemRoot || "C:\\Windows", "System32", "cmd.exe"),
      ["/d", "/c", "start", "", url],
    ];
  if (platform === "darwin") return ["/usr/bin/open", [url]];
  return ["xdg-open", [url]];
}
