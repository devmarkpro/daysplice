import { expect, it } from "vitest";
import sample from "../../fixtures/contracts/corrections.v1.json" with { type: "json" };
import { correctionRequest, correctionResult, learnedMatches } from "../../src/contracts/corrections.ts";

it("rejects contradictory matches, unbound confirmation and unexpected activity details", () => {
  expect(correctionRequest.parse(sample.request)).toEqual(sample.request);
  expect(correctionResult.parse(sample.result)).toEqual(sample.result);
  const selection = sample.result.suggestions[0];
  expect(learnedMatches.safeParse([selection, selection]).success).toBe(false);
  expect(correctionRequest.safeParse({ ...sample.request, confirm: "a".repeat(64) }).success).toBe(false);
  expect(correctionRequest.safeParse({ ...sample.request, selection: { ...selection, title: "Example" } }).success).toBe(false);
  expect(correctionResult.safeParse({ ...sample.result, count: 61 }).success).toBe(false);
});
