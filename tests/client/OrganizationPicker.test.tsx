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

it("creates an item with a color no other active item of that kind uses (#136)", async () => {
  const create = vi.fn(async () => ({ error: "Could not save", saved: false }));
  const used = (["teal", "violet", "sky", "rose", "gold", "mint", "indigo", "amber"] as const).map((color, index) => ({
    id: `p-${String(index)}`,
    name: `Project ${String(index)}`,
    color,
    archivedAt: null,
  }));
  const archived = { id: "p-old", name: "Old", color: "slate" as const, archivedAt: "2026-03-01T00:00:00.000Z" };
  render(<OrganizationCreation.Provider value={create}>
    <OrganizationPicker {...props} items={[...used, archived]} />
  </OrganizationCreation.Provider>);
  const field = screen.getByRole("combobox");
  fireEvent.change(field, { target: { value: "Planning" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await screen.findByRole("alert");
  expect(create).toHaveBeenCalledWith("project", expect.objectContaining({ name: "Planning", color: "slate" }));
});
