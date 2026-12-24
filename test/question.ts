import type { Answer, Question } from "../src/types.ts";

export function item(
  count = 4,
  type: Question["type"] = "single",
  correct: Answer = [0],
): Question {
  return {
    type,
    prompt: "Pick one",
    image: "/images/question",
    options: Array.from({ length: count }, (_, i) => ({
      text: "Option " + i,
      image: "/images/" + i,
    })),
    correct,
    seconds: 20,
  };
}
