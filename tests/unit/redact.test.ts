import assert from "node:assert/strict";
import { test } from "node:test";
import { redact } from "../../src/utils/redact.js";

// Fake values are assembled at runtime so scanners do not flag this file.
const gh = `ghp_${"a1B2".repeat(9)}`;
const aws = `AKIA${"ABCD1234".repeat(2)}`;

test("redacts well-known token shapes", () => {
  for (const s of [gh, aws, `sk-${"x9".repeat(20)}`, `github_pat_${"A1_".repeat(10)}`]) {
    assert.ok(!redact(`value ${s} end`).includes(s), s);
  }
});

test("redacts assignments, bearer headers and URL credentials", () => {
  const apiKeyFixture = `abcdef${"123456"}`;
  const out = redact(`password=hunter2hunter2\n"api_key": "${apiKeyFixture}"\nAuthorization: Bearer abc.de.../x`);
  for (const s of ["hunter2hunter2", apiKeyFixture, "abc.def.ghi123", "s3cretpw"]) assert.ok(!out.includes(s), s);
});

test("redacts explicitly supplied values", () => {
  assert.equal(redact("x zebra-giraffe y", ["zebra-giraffe"]), "x [REDACTED] y");
});

test("redacts private key blocks even when cut off", () => {
  const begin = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
  const end = ["-----END", "PRIVATE KEY-----"].join(" ");
  assert.ok(!redact(`${begin}\nMIIBODY\n${end}`).includes("MIIBODY"));
  assert.ok(!redact(`${begin}\nMIIBODY`).includes("MIIBODY"));
  assert.ok(!redact(`MIIBODY\n${end}`).includes("MIIBODY"));
});

test("leaves ordinary output alone", () => {
  const s = "12 tests passed, 0 failed (token count: 5)";
  assert.equal(redact(s), s);
});
