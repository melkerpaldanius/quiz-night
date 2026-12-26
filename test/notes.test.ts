import test from "node:test";
import assert from "node:assert/strict";
import {
  largeRoom,
  linesOf,
  maxColumns,
  notePages,
  room,
} from "../src/notes.ts";

const notes = (count: number, text: string, name?: string) =>
  Array.from({ length: count }, (_, i) => ({ text: i + " " + text, name }));
const longest = "W".repeat(177);

test("every note is on one page, in order, and no column is too full", () => {
  const mixed = [
    ...notes(1, longest, "Mimi"),
    ...notes(6, "A knife"),
    ...notes(30, longest, "Mimi"),
    ...notes(30, "🏝️".repeat(60)),
    ...notes(40, "Nothing but a long and very good book"),
  ];
  for (const all of [
    notes(1, "A knife"),
    notes(1, longest, "Mimi"),
    notes(9, "A knife"),
    notes(100, "A knife", "Bo"),
    notes(100, longest),
    mixed,
    mixed.slice(0, 7),
  ]) {
    const { large, pages } = notePages(all);
    const { lines, letters } = large ? largeRoom : room;
    assert.deepEqual(pages.flat(2), all);
    for (const columns of pages) {
      assert.ok(columns.length <= maxColumns);
      for (const column of columns) {
        assert.ok(column.length);
        const used = column.map((note) => linesOf(note, { lines, letters }));
        const sum = used.reduce((a, b) => a + b, 0);
        assert.ok(sum <= lines, `${sum} lines, large ${large}`);
      }
    }
  }
  assert.deepEqual(notePages([]).pages, []);
});

test("few notes are large and spread out, and many short ones share a page", () => {
  const shape = (count: number) => {
    const { large, pages } = notePages(notes(count, "A knife"));
    return [large, pages.map((page) => page.map(({ length }) => length))];
  };
  assert.deepEqual(shape(1), [true, [[1]]]);
  assert.deepEqual(shape(3), [true, [[1, 1, 1]]]);
  assert.deepEqual(shape(7), [true, [[3, 3, 1]]]);
  assert.deepEqual(shape(18), [false, [[6, 6, 6]]]);
  assert.deepEqual(shape(100), [
    false,
    [
      [7, 7, 7],
      [7, 7, 7],
      [7, 7, 7],
      [7, 7, 7],
      [6, 6, 4],
    ],
  ]);
  assert.equal(notePages(notes(1, longest)).large, false);
});

test("wide letters, names and long words take their room, and one emoji is one sign", () => {
  const lines = (text: string, name?: string) => linesOf({ text, name });
  assert.equal(lines("A knife"), 2);
  assert.equal(lines("A knife", "Mimi"), 3);
  assert.equal(lines("x".repeat(26)), 2);
  assert.equal(lines("x".repeat(27)), 3);
  assert.equal(lines("x".repeat(20) + " " + "y".repeat(20)), 3);
  assert.equal(lines("x".repeat(12) + " " + "y".repeat(13)), 2);
  assert.ok(lines("W".repeat(180)) > lines("i".repeat(180)));
  assert.ok(lines("魚".repeat(60)) > lines("i".repeat(60)));
  assert.equal(lines("👨‍👩‍👧‍👦".repeat(8)), 2);
  assert.equal(lines("🇸🇪".repeat(8)), 2);
  assert.ok(lines("W".repeat(180), "Mimi") <= room.lines);
});
