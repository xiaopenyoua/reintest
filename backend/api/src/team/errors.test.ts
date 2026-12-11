import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TeamApiError,
  classifyOutboxFailure,
  toTeamUnavailable,
} from "./errors.js";

test("forbidden and not_found are dead letters", () => {
  assert.equal(
    classifyOutboxFailure(new TeamApiError("forbidden", "no", 403)),
    "dead",
  );
  assert.equal(
    classifyOutboxFailure(new TeamApiError("not_found", "gone", 404)),
    "dead",
  );
});

test("auth, timeout and server errors retry", () => {
  for (const kind of ["unauthorized", "timeout", "server", "network"] as const) {
    assert.equal(classifyOutboxFailure(new TeamApiError(kind, "retry")), "retry");
  }
  assert.equal(classifyOutboxFailure(new Error("boom")), "retry");
});

test("read-through normalizes unknown failures", () => {
  const error = toTeamUnavailable(new Error("socket closed"));
  assert.ok(error instanceof TeamApiError);
  assert.equal(error.kind, "network");
  const passthrough = new TeamApiError("timeout", "slow");
  assert.equal(toTeamUnavailable(passthrough), passthrough);
});
