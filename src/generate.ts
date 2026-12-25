import { z } from "zod";

export async function generate(
  topic: string,
  request: (url: string, opts: RequestInit) => Promise<Response> = fetch,
) {
  const base = "http://127.0.0.1:11434/api/";
  const tags = await (
    await request(base + "tags", {
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    })
  ).json();
  const model = tags.models.find(
    (m: { name: string; remote_host?: string; remote_model?: string }) =>
      !m.remote_host &&
      !m.remote_model &&
      !/cloud/i.test(m.name) &&
      (!process.env.QUIZ_MODEL || m.name === process.env.QUIZ_MODEL),
  )?.name;
  if (!model) throw Error();
  const response = await request(base + "generate", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(180000),
    body: JSON.stringify({
      model,
      stream: false,
      format: "json",
      prompt:
        "Create five trivia questions on this topic: " +
        topic +
        '. Return JSON {"questions":[{"prompt":"question text","options":["correct answer","wrong answer","wrong answer","wrong answer"]}]}. Always put the correct answer first. No line breaks in fields.',
    }),
  });
  if (!response.ok) throw Error("Local model unavailable");
  return formatQuestions((await response.json()).response);
}

function formatQuestions(text: string) {
  const line = z
    .string()
    .trim()
    .min(1)
    .regex(/^[^*\r\n][^\r\n]*$/);
  const generated = z
    .object({
      questions: z
        .array(
          z.object({
            prompt: line.max(300),
            options: z
              .array(line.max(120))
              .min(2)
              .max(4)
              .refine(
                (choices) =>
                  new Set(choices.map((text) => text.toLowerCase())).size ===
                  choices.length,
              ),
          }),
        )
        .min(1)
        .max(100),
    })
    .parse(JSON.parse(text));
  return generated.questions
    .map(
      (
        { prompt, options }: { prompt: string; options: string[] },
        i: number,
      ) => {
        const choices = options.slice(1);
        choices.splice(i % options.length, 0, "* " + options[0]);
        // A tab would read as the edge of a spreadsheet cell.
        return [prompt, ...choices].join("\n").replaceAll("\t", " ");
      },
    )
    .join("\n\n");
}
