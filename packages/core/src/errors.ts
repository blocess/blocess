export type CoreErrorCode =
  | "block-not-found"
  | "outcome-not-found"
  | "trigger-not-found"
  | "actor-not-found"
  | "resource-not-found"
  | "not-a-leaf"
  | "not-a-parent"
  | "self-link"
  | "already-connected"
  | "invalid-selection"
  | "last-block"
  | "actor-name-duplicate"
  | "invalid-value"
  | "invalid-format";

export class CoreError extends Error {
  readonly code: CoreErrorCode;

  constructor(code: CoreErrorCode, message: string) {
    super(message);
    this.name = "CoreError";
    this.code = code;
  }
}
