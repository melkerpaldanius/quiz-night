import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

export function bundledAssets(
  mode: "local" | "hosted" | "hosted-cookie" = "local",
  enrollmentBaseUrl?: string,
  recoveryBaseUrl?: string,
) {
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  // Inline CSS so phones need fewer requests when joining a room.
  const css = readFileSync(join(dist, "app.css"), "utf8");
  let html = readFileSync(join(dist, "index.html"), "utf8").replace(
    /<link rel="stylesheet" href="\/app\.css"\s*\/?>/,
    () => "<style>" + css + "</style>",
  );
  if (mode !== "local")
    html = html.replace(
      "</head>",
      '<meta name="quiz-hosted" content="reference" /></head>',
    );
  if (mode === "hosted-cookie")
    html = html.replace(
      "</head>",
      '<meta name="quiz-hosted-session" content="cookie" /></head>',
    );
  if (mode === "hosted-cookie" && enrollmentBaseUrl)
    html = html.replace("</head>", `<meta name="quiz-enrollment" content="${enrollmentBaseUrl}" /></head>`);
  if (mode === "hosted-cookie" && recoveryBaseUrl)
    html = html.replace("</head>", `<meta name="quiz-recovery" content="${recoveryBaseUrl}" /></head>`);
  return (
    [
      [["/", "/index.html"], "html", Buffer.from(html)],
      ["/app.js", "js", readFileSync(join(dist, "app.js"))],
      ["/qr.js", "js", readFileSync(join(dist, "qr.js"))],
      ["/quiz-file.js", "js", readFileSync(join(dist, "quiz-file.js"))],
      ["/app.css", "css", Buffer.from(css)],
      ...(mode === "hosted-cookie" && (enrollmentBaseUrl || recoveryBaseUrl)
        ? [["/neon-enrollment.js", "js", readFileSync(join(dist, "neon-enrollment.js"))] as [string, string, Buffer]]
        : []),
    ] satisfies [string | string[], string, Buffer][]
  ).map(([path, mime, content]) => ({
    path,
    mime,
    content,
    compressed: gzipSync(content),
    tag: 'W/"' + createHash("sha256").update(content).digest("hex") + '"',
  }));
}
