import { expect, it } from "vitest";
import fixture from "../../fixtures/contracts/ai-titles.v1.json";
import { titleGenerationSchema, titleResultsSchema, titleReviewSchema, titleOutputSchema } from "../../src/contracts/aiTitles.ts";

it("binds portable title requests to a receipt and prohibits direct targeting by client-supplied bounds", () => {
  expect(titleGenerationSchema.parse(fixture.generate)).toEqual(fixture.generate);
  expect(titleOutputSchema.parse(fixture.output)).toEqual(fixture.output);
  const [row] = titleResultsSchema.parse(fixture.result).items;
  const request = titleReviewSchema.parse(fixture.review);
  expect(request.selected[0]?.id).toBe(row?.id);
  expect(titleReviewSchema.safeParse({ ...request, selected: [{ ...request.selected[0], start: row?.start }] }).success).toBe(false);
  expect(titleReviewSchema.safeParse({ ...request, selected: [...request.selected, ...request.selected] }).success).toBe(false);
});
