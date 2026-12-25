import test from "node:test";
import assert from "node:assert/strict";
import { generate, generateDraft } from "../src/generate.ts";
import { parsePaste } from "../src/quiz.ts";

test("local generation uses an installed model and produces editable questions", async () => {
  const calls: string[] = [];
  const mock = async (url: string, init: RequestInit) => {
    calls.push(url);
    if (url.endsWith("tags"))
      return Response.json({
        models: [{ name: "remote:cloud" }, { name: "local" }],
      });
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, "local");
    assert.match(body.prompt, /Paris/);
    return Response.json({
      response: JSON.stringify({
        questions: [
          { prompt: "Where is Paris?", options: ["France", "Italy"] },
        ],
      }),
    });
  };
  assert.equal(
    await generate("Paris", mock),
    "Where is Paris?\n* France\nItaly",
  );
  assert.deepEqual(calls, [
    "http://127.0.0.1:11434/api/tags",
    "http://127.0.0.1:11434/api/generate",
  ]);
});

test("AI rejects malformed, ambiguous or multiline choices", async () => {
  for (const options of [
    [],
    ["one"],
    ["yes", "* no"],
    ["yes", "no\nnew choice"],
    ["yes", "  "],
    ["one", "one"],
    ["a", "b", "c", "d", "e"],
  ]) {
    const request = async (url: string) =>
      url.endsWith("tags")
        ? Response.json({ models: [{ name: "local" }] })
        : Response.json({
            response: JSON.stringify({
              questions: [{ prompt: "Question", options }],
            }),
          });
    await assert.rejects(() => generate("test", request));
  }
});

test("a tab in a generated question does not turn it into a spreadsheet row", async () => {
  const questions = [{ prompt: "Which\tone?", options: ["This\tone", "That"] }];
  const text = await generate("test", async (url) =>
    Response.json(
      url.endsWith("tags")
        ? { models: [{ name: "local" }] }
        : { response: JSON.stringify({ questions }) },
    ),
  );
  const [question] = parsePaste(text);
  assert.equal(question.prompt, "Which\tone?");
  assert.deepEqual(question.options, [{ text: "This\tone" }, { text: "That" }]);
});

// A local AI with these models, which answers with these questions.
const local =
  (
    models: object[],
    questions: object[] = [{ prompt: "Q?", options: ["A", "B"] }],
    used: string[] = [],
  ) =>
  async (url: string, init: RequestInit) => {
    if (url.endsWith("tags")) return Response.json({ models });
    used.push(JSON.parse(String(init.body)).model);
    return Response.json({ response: JSON.stringify({ questions }) });
  };

test("a topic never goes to a model on another computer", async () => {
  const remote = [
    { name: "a", remote_host: "https://example.com" },
    { name: "b", remote_model: "big" },
    { name: "c:cloud" },
  ];
  await assert.rejects(() => generate("Cats", local(remote)));
  const used: string[] = [];
  const models = [...remote, { name: "mine" }];
  await generate("Cats", local(models, undefined, used));
  assert.deepEqual(used, ["mine"]);
});

test("QUIZ_MODEL chooses the model, and a missing one is not replaced", async (t) => {
  const before = process.env.QUIZ_MODEL;
  t.after(() => {
    if (before === undefined) delete process.env.QUIZ_MODEL;
    else process.env.QUIZ_MODEL = before;
  });
  const used: string[] = [];
  const models = [{ name: "first" }, { name: "second" }];
  process.env.QUIZ_MODEL = "second";
  await generate("Cats", local(models, undefined, used));
  assert.deepEqual(used, ["second"]);
  process.env.QUIZ_MODEL = "third";
  await assert.rejects(() => generate("Cats", local(models)));
});

test("the right answer moves from question to question", async () => {
  const questions = Array.from({ length: 5 }, (_, i) => ({
    prompt: "Question " + i,
    options: ["Right", "Wrong 1", "Wrong 2", "Wrong 3"],
  }));
  const text = await generate("Cats", local([{ name: "mine" }], questions));
  const drafts = parsePaste(text);
  assert.deepEqual(
    drafts.map(({ correct }) => correct),
    [[0], [1], [2], [3], [0]],
  );
  for (const { options, correct } of drafts)
    assert.equal(options[Number(correct[0])].text, "Right");
});

const settings = {
  topic: "",
  source: "x".repeat(900) + " Paris",
  language: "Swedish",
  count: 10,
  difficulty: "Easy",
  boolean: true,
  text: true,
};

test("a local model gets the source and settings and only usable questions reach review", async () => {
  const questions = [
    null,
    { prompt: "?", options: ["a", "a"] },
    { prompt: "City?", options: ["Paris", "Oslo"] },
    { type: "boolean", prompt: "Paris ligger i Norge.", answer: false },
    { type: "boolean", prompt: "Sant?", answer: "false" },
    { type: "text", prompt: "Tom?", answer: "  " },
    { type: "text", prompt: "Land?", answer: " Frankrike " },
  ];
  const drafts = await generateDraft(settings, async (url, init) => {
    if (url.endsWith("tags"))
      return Response.json({ models: [{ name: "local" }] });
    const { prompt } = JSON.parse(String(init.body));
    for (const word of [
      "10",
      "Easy",
      "Swedish",
      settings.source,
      "boolean",
      "text",
    ])
      assert.ok(prompt.includes(word));
    return Response.json({ response: JSON.stringify({ questions }) });
  });
  assert.deepEqual(
    drafts.map((q) => [q.type, q.prompt, q.correct]),
    [
      ["single", "City?", [0]],
      ["boolean", "Paris ligger i Norge.", [1]],
      ["text", "Land?", "Frankrike"],
    ],
  );
  assert.deepEqual(drafts[1].options, [{ text: "True" }, { text: "False" }]);
});

test("respect the requested count and kinds, rejecting invalid settings before Ollama", async () => {
  const models = [{ name: "local" }];
  const questions = [
    { type: "text", prompt: "Country?", answer: "France" },
    { type: "boolean", prompt: "Yes?", answer: true },
    { prompt: "Q", options: ["a", "b"] },
    { prompt: "Extra", options: ["a", "b"] },
  ];
  const drafts = await generateDraft(
    { ...settings, count: 1, boolean: false, text: false },
    local(models, questions),
  );
  assert.deepEqual(
    drafts.map((q) => q.prompt),
    ["Q"],
  );
  for (const bad of [
    { count: 0 },
    { count: 21 },
    { count: 2.5 },
    { source: " " },
    { source: "a".repeat(10001) },
  ]) {
    const used: string[] = [];
    await assert.rejects(() =>
      generateDraft({ ...settings, ...bad }, local(models, questions, used)),
    );
    assert.deepEqual(used, []);
  }
});

test("broken JSON or no valid questions fails instead of inserting an empty draft", async () => {
  for (const response of ["bad", '{"questions":[{}]}', '{"questions":[]}']) {
    await assert.rejects(() =>
      generateDraft(settings, async (url) =>
        Response.json(
          url.endsWith("tags") ? { models: [{ name: "mine" }] } : { response },
        ),
      ),
    );
  }
});

test("older editors expecting paste blocks still reject a partial draft", async () => {
  await assert.rejects(() =>
    generate(
      "Paris",
      local([{ name: "local" }], [{ prompt: "Q", options: ["a", "b"] }, {}]),
    ),
  );
});
