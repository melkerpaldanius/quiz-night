// This path is controlled by the deployment operator, not by HTTP clients.
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { runHostedProcess } from "./hostedProcess.ts";

try {
  const path = process.env.QUIZ_HOSTED_WIRING;
  const host = process.env.QUIZ_HOSTED_BIND;
  if (!path || !isAbsolute(path) || !host) throw Error("Missing configuration");
  const module = await import(pathToFileURL(path).href);
  if (typeof module.createHostedWiring !== "function")
    throw Error("Missing wiring");
  const wiring = await module.createHostedWiring();
  const app = await runHostedProcess(wiring, process.env.PORT, host);
  if (app) console.log("Hosted Quiz Night listening.");
} catch {
  // Provider errors can contain connection strings or credentials.
  console.error("Could not start hosted Quiz Night.");
  process.exitCode = 1;
}
