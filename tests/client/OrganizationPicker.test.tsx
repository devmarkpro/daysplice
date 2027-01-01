// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OrganizationCreation, OrganizationPicker } from "../../src/client/day-review/OrganizationPicker.tsx";

afterEach(cleanup);

const props = {
  id: "picker", label: "Project", kind: "project", value: "", items: [], onChange: vi.fn(),
} as const;

it("releases a failed creation guard when its rule disappears, even without blur", async () => {
  const guard = vi.fn();
  const create = vi.fn(async () => ({ error: "Could not save", saved: false }));
  const view = render(<OrganizationCreation.Provider value={create}>
    <OrganizationPicker {...props} onCreationError={guard} />
  </OrganizationCreation.Provider>);
  const field = screen.getByRole("combobox");
  fireEvent.change(field, { target: { value: "Planning" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save");
  expect(guard).toHaveBeenLastCalledWith(true);
  view.unmount();
  expect(guard).toHaveBeenLastCalledWith(false);
});

it("cannot reopen a stale popup on re-enable or select an empty result", () => {
  const select = vi.fn();
  const view = render(<OrganizationPicker {...props} filter onChange={select} />);
  const field = screen.getByRole("combobox");
  fireEvent.change(field, { target: { value: "Missing" } });
  for (const key of ["ArrowUp", "ArrowDown", "Enter"]) fireEvent.keyDown(field, { key });
  expect(select).not.toHaveBeenCalled();
  expect(field).not.toHaveAttribute("aria-activedescendant");
  view.rerender(<OrganizationPicker {...props} filter disabled />);
  expect(screen.queryByRole("listbox")).toBeNull();
  view.rerender(<OrganizationPicker {...props} filter />);
  expect(field).toHaveValue("Unassigned");
  expect(field).toHaveAttribute("aria-expanded", "false");
});
