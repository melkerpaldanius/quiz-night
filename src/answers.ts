import type { Answer, Question } from "./types.ts";

// Use the actual choice names even if the result list has been sorted into
// the correct order. Letters alone would refer to the old positions.
export function answerText(q: Question, answer: Answer): string {
  if (typeof answer === "string") return answer;
  return answer
    .map((i) =>
      q.type === "rating"
        ? String(i)
        : q.options[i]?.text || "Picture " + "ABCD"[i],
    )
    .join(q.type === "order" ? " → " : " + ");
}
