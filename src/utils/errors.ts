/** A problem with what the user asked for or configured (exit code 2). */
export class UsageError extends Error {
  override name = "UsageError";
}
