import { fireEvent, within } from "@testing-library/react";

export function chooseOrganization(field: HTMLElement, id: string) {
  fireEvent.click(field);
  const list = document.getElementById(field.getAttribute("aria-controls") ?? "");
  if (!list) throw new Error(`Missing options for ${field.getAttribute("aria-label")}`);
  const option = within(list).getAllByRole("option").find((row) => row.dataset.value === id);
  if (!option) throw new Error(`No organization option for ${id}`);
  fireEvent.click(option);
}
