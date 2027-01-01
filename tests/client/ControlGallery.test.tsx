// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ControlGallery from "../../src/client/design/ControlGallery.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("previews selection and disabled states without contacting a service", () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  render(<ControlGallery />);
  const choice = (name: string) => screen.getByRole("button", { name });
  expect(choice("Edited").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(choice("Observed"));
  expect(choice("Observed").getAttribute("aria-pressed")).toBe("true");
  expect(choice("Edited").getAttribute("aria-pressed")).toBe("false");
  expect(choice("Unavailable").hasAttribute("disabled")).toBe(true);
  expect(request).not.toHaveBeenCalled();
});
