import { Ajv } from "ajv";
import { UsageError } from "../utils/errors.js";
import { readPackageJson } from "../utils/meta.js";
import type { Receipt } from "./types.js";
import { computeVerdict } from "./verdict.js";

const validate = new Ajv({ allErrors: true, strict: true, allowUnionTypes: true }).compile<Receipt>(
  readPackageJson<object>("schemas/verification-receipt.v1.schema.json"),
);

/** Checks shape and internal consistency. It does not authenticate the receipt: receipts are unsigned. */
export function assertValidReceipt(data: unknown): asserts data is Receipt {
  if (!validate(data)) {
    const details = (validate.errors ?? []).slice(0, 10).map((e) => `${e.instancePath || "(root)"} ${e.message}`);
    throw new UsageError(`Receipt does not match schema v1:\n  ${details.join("\n  ")}`);
  }
  const expected = computeVerdict(data.checks, data.findings);
  if (data.run.verdict !== expected) {
    throw new UsageError(
      `Receipt is inconsistent: verdict is ${data.run.verdict} but its evidence implies ${expected}`,
    );
  }
}
