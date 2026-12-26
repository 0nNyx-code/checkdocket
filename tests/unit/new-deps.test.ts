import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateNewDeps } from "../../src/policy/newDeps.js";

test("only new package names are reported", () => {
  const [found] = evaluateNewDeps([
    {
      path: "package.json",
      status: "modified",
      before: '{"dependencies":{"a":"1"}}',
      after: '{"dependencies":{"a":"2","b":"1"}}',
    },
  ] as never);
  assert.match(found?.message ?? "", /: b$/);
});
