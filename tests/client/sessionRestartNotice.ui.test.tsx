// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionRestartNotice } from "../../src/client/day-review/SessionRestartNotice.tsx";

afterEach(cleanup);

describe("session restart notice (#148)", () => {
  it("explains the restart and reloads straight away without unsaved changes", () => {
    const reload = vi.fn();
    render(<SessionRestartNotice hasUnsavedChanges={() => false} reload={reload} />);
    const notice = screen.getByRole("alert");
    expect(notice).toHaveTextContent("Daysplice restarted");
    expect(notice).toHaveTextContent("reports stay readable");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("warns before a reload discards unsaved changes", () => {
    const reload = vi.fn();
    render(<SessionRestartNotice hasUnsavedChanges={() => true} reload={reload} />);
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Reloading discards your unsaved changes.");

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByText(/Reloading discards/)).toBeNull();
    expect(reload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    fireEvent.click(screen.getByRole("button", { name: "Reload anyway" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
