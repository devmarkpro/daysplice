import { expect, it } from "vitest";
import fixture from "../../fixtures/contracts/ai-catalog.v1.json" with { type: "json" };
import {
  starterSchema, starterResultSchema,
  catalogGenerationSchema,
  catalogOutputSchema,
  catalogResultsSchema,
  catalogReviewSchema,
  catalogScopeSchema,
} from "../../src/contracts/aiCatalog.ts";

it("parses the portable catalog name fixture and keeps review to one accepted id", () => {
  expect(catalogGenerationSchema.parse(fixture.generate)).toEqual(fixture.generate);
  expect(catalogOutputSchema.parse(fixture.output)).toEqual(fixture.output);
  const results = catalogResultsSchema.parse(fixture.result);
  expect(catalogResultsSchema.parse(fixture.accepted).created).toMatchObject({ field: "category", name: "Planning" });
  const review = catalogReviewSchema.parse(fixture.review);
  expect(review.ids[0]).toBe(results.items[0]?.id);

  const [first, second] = results.items;
  expect(catalogReviewSchema.safeParse({ ...review, ids: [first?.id, second?.id] }).success).toBe(false);
  expect(catalogReviewSchema.safeParse({ ...review, action: "dismiss", ids: [first?.id, first?.id] }).success).toBe(false);
  expect(catalogReviewSchema.safeParse({ ...review, action: "dismiss", ids: [first?.id, second?.id] }).success).toBe(true);
});

it("rejects a scope with a filter, a reversed range and names the provider can't shape", () => {
  const { filter, approval: _approval, ...scope } = fixture.generate;
  expect(catalogScopeSchema.safeParse(scope).success).toBe(true);
  expect(catalogScopeSchema.safeParse({ ...scope, filter }).success).toBe(false);
  expect(catalogScopeSchema.safeParse({ ...scope, start: scope.end, end: scope.start }).success).toBe(false);
  const [suggestion] = fixture.output.suggestions;
  const output = (changes: object) => catalogOutputSchema.safeParse({ suggestions: [{ ...suggestion, ...changes }] }).success;
  expect(output({ name: "x" })).toBe(false);
  expect(output({ name: "n".repeat(61) })).toBe(false);
  expect(output({ group: "s1" })).toBe(false);
  expect(output({ field: "tag" })).toBe(false);
});

it("binds first-week approval to a preview and keeps local intervals out of the public contract", () => {
  const { starterRequest, starterResult } = fixture;
  expect(starterSchema.parse(starterRequest)).toEqual(starterRequest);
  expect(starterResultSchema.parse(starterResult)).toEqual(starterResult);
  expect(starterSchema.safeParse({ ...starterRequest, confirm: "stale" }).success).toBe(false);
  expect(starterSchema.safeParse({ ...starterRequest, choices: [] }).success).toBe(false);
  expect(starterResultSchema.safeParse({ ...starterResult, intervals: [] }).success).toBe(false);
  expect(starterResultSchema.safeParse({ ...starterResult, categoryMs: -1 }).success).toBe(false);
});
