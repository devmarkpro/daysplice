import { expect, type Locator } from "@playwright/test";

export async function chooseOrganization(field: Locator, name: string) {
  await field.click();
  await field.page().getByRole("listbox").getByRole("option", { name, exact: true }).click();
}

export async function createOrganization(field: Locator, name: string) {
  await field.fill(name);
  await field.page().getByRole("option", { name: /^Create (project|category) / }).click();
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect(field).toHaveValue(name);
}
