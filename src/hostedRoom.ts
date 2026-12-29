import type { Server } from "socket.io";
import { games } from "./game.ts";
import type { AccountId } from "./identity.ts";
import type { LiveReportWriter } from "./liveReport.ts";
import type { AsyncQuizStorage } from "./store.ts";

// The owner and adapter factory are trusted room composition inputs. Socket
// middleware must validate credentials and set socket.data.principal.
export function hostedRoom(
  io: Server,
  owner: AccountId,
  bind: (owner: AccountId) => {
    quizzes: AsyncQuizStorage;
    saveReport: LiveReportWriter;
  },
) {
  if (typeof owner !== "string" || !owner)
    throw Error("Room owner is required");
  const { quizzes, saveReport } = bind(owner);
  return games(
    io,
    (id) => quizzes.get(id),
    saveReport,
    undefined,
    undefined,
    undefined,
    (principal) => {
      if (!principal || typeof principal !== "object") return false;
      return (
        "role" in principal &&
        principal.role === "host" &&
        "account" in principal &&
        principal.account === owner
      );
    },
  );
}
