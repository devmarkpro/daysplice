import { expect, it } from "vitest";
import fixture from "../../fixtures/contracts/notifications.v1.json" with { type: "json" };
import { notificationCursor, notificationPolicy } from "../../src/contracts/notifications.ts";

it("validates local alert choices and rejects invalid hours and unexpected private fields", () => {
  expect(notificationPolicy.parse(fixture.policy)).toEqual(fixture.policy);
  expect(notificationCursor.parse(fixture.cursor)).toEqual(fixture.cursor);
  expect(notificationPolicy.safeParse({ ...fixture.policy, digestTime: "24:01" }).success).toBe(false);
  expect(notificationCursor.safeParse({ ...fixture.cursor, title: "Draft" }).success).toBe(false);
});
