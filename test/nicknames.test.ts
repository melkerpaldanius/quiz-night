import test from "node:test";
import assert from "node:assert/strict";
import { nicknames, suggestNickname } from "../src/nicknames.ts";
import { readAs } from "../src/text.ts";

test("every suggested name fits, is made of two plain words and comes up once", () => {
  assert.ok(nicknames.length >= 400);
  for (const name of nicknames) {
    assert.ok(name.length <= 24, name);
    assert.match(name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  }
  assert.equal(new Set(nicknames.map(readAs)).size, nicknames.length);
});

test("another tap always gives another name, and each name can come up", () => {
  const seen = new Set<string>();
  for (let i = 0; i < nicknames.length; i++) {
    const name = suggestNickname("", () => i / nicknames.length);
    seen.add(name);
    assert.notEqual(
      suggestNickname(name, () => i / nicknames.length),
      name,
    );
  }
  assert.equal(seen.size, nicknames.length);
  for (const chance of [0, 0.999999])
    assert.ok(nicknames.includes(suggestNickname("Ari", () => chance)));
});
