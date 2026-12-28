import { createHash } from "node:crypto";
import type { Quiz } from "./types.ts";

export const checksum = (text: string) =>
  createHash("sha256").update(text).digest("hex");

export const quizVersion = (quiz?: Quiz) =>
  quiz ? checksum(JSON.stringify(quiz)) : undefined;
