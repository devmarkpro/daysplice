// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useEvidencePage } from "../../src/client/day-review/EvidencePager.tsx";

it("keeps a populated final page when an edit reduces the interval count", () => {
  const { result, rerender } = renderHook((count: number) => useEvidencePage(count, 8), { initialProps: 17 });
  act(() => result.current.go(3));
  expect(result.current).toMatchObject({ page: 3, first: 16, end: 17 });
  rerender(11);
  expect(result.current).toMatchObject({ page: 2, first: 8, end: 11 });
  rerender(0);
  expect(result.current).toMatchObject({ page: 1, first: 0, end: 0 });
});
