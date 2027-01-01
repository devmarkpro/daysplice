// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { IconsProvider } from "../../src/client/icons/IconsContext.tsx";
import { ToolIcon } from "../../src/client/ui/ToolIcon.tsx";
import { DEFAULT_ICON_SETTINGS_V1 } from "../../src/contracts/index.ts";

afterEach(() => {
  cleanup();
});

describe("<ToolIcon> accessibility, isolation, cache-busting, and fallbacks (#116)", () => {
  it("renders loopback-only img with alt=\"\" and ?v=<cacheVersion> in Live mode, activates dark-mode plate on load, and falls back cleanly on error", () => {
    const { rerender } = render(
      <IconsProvider
        value={{
          mode: "live",
          settings: { ...DEFAULT_ICON_SETTINGS_V1 },
          cacheVersion: 2,
          loaded: true,
        }}
      >
        <ToolIcon label="github.com" kind="site" />
      </IconsProvider>,
    );

    const root = screen.getByTestId("tool-icon");
    expect(root.getAttribute("aria-hidden")).toBe("true");
    expect(root.getAttribute("data-raster")).toBe("fallback");

    const img = root.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("/api/v1/icons/site/github.com?v=2");
    expect(img?.getAttribute("alt")).toBe("");
    expect(img?.getAttribute("width")).toBe("18");
    expect(img?.getAttribute("height")).toBe("18");

    fireEvent.load(img as HTMLImageElement);
    expect(root.getAttribute("data-raster")).toBe("loaded");

    // On image error, broken <img> unmounts and bundled/glyph SVG fallback displays cleanly
    fireEvent.error(img as HTMLImageElement);
    expect(root.querySelector("img")).toBeNull();
    expect(root.getAttribute("data-raster")).toBe("fallback");
    expect(root.querySelector("svg")).not.toBeNull();

    // Bumping cacheVersion immediately mounts a fresh cache-busted loopback <img>
    rerender(
      <IconsProvider
        value={{
          mode: "live",
          settings: { ...DEFAULT_ICON_SETTINGS_V1 },
          cacheVersion: 3,
          loaded: true,
        }}
      >
        <ToolIcon label="github.com" kind="site" />
      </IconsProvider>,
    );
    const refreshedImg = root.querySelector("img");
    expect(refreshedImg?.getAttribute("src")).toBe("/api/v1/icons/site/github.com?v=3");

    // Tile size fills container box (40px intrinsic hint, data-size="tile") for both app and site icons
    rerender(
      <IconsProvider
        value={{
          mode: "live",
          settings: { ...DEFAULT_ICON_SETTINGS_V1 },
          cacheVersion: 3,
          loaded: true,
        }}
      >
        <ToolIcon label="Obsidian" kind="app" size="tile" />
      </IconsProvider>,
    );
    const tileRoot = screen.getByTestId("tool-icon");
    expect(tileRoot.getAttribute("data-size")).toBe("tile");
    expect(tileRoot.getAttribute("data-icon-kind")).toBe("app");
    const tileImg = tileRoot.querySelector("img");
    expect(tileImg?.getAttribute("width")).toBe("40");
    expect(tileImg?.getAttribute("height")).toBe("40");
  });

  it("never renders <img> for private/internal/test domains, Demo mode, or when icons.enabled is false", () => {
    // 1. Private/internal domain in Live mode -> zero <img>
    const { rerender } = render(
      <IconsProvider
        value={{
          mode: "live",
          settings: { ...DEFAULT_ICON_SETTINGS_V1 },
          cacheVersion: 0,
          loaded: true,
        }}
      >
        <ToolIcon label="wiki.internal" kind="site" />
      </IconsProvider>,
    );
    expect(screen.getByTestId("tool-icon").querySelector("img")).toBeNull();

    // 2. Demo mode -> bundled local SVG icon with zero <img>
    rerender(
      <IconsProvider
        value={{
          mode: "demo",
          settings: { ...DEFAULT_ICON_SETTINGS_V1 },
          cacheVersion: 0,
          loaded: true,
        }}
      >
        <ToolIcon label="Code Studio" kind="app" size="compact" />
      </IconsProvider>,
    );
    const demoRoot = screen.getByTestId("tool-icon");
    expect(demoRoot.querySelector("img")).toBeNull();
    expect(demoRoot.querySelector('svg[data-bundled-icon="code-studio"]')).not.toBeNull();
    expect(demoRoot.getAttribute("data-size")).toBe("compact");

    // 3. icons.enabled=false -> plain monochrome DayReviewIcon glyph (no bundled badge, no <img>)
    rerender(
      <IconsProvider
        value={{
          mode: "live",
          settings: { enabled: false, fetchOnline: false, source: "auto" },
          cacheVersion: 0,
          loaded: true,
        }}
      >
        <ToolIcon label="Code Studio" kind="app" />
      </IconsProvider>,
    );
    const disabledRoot = screen.getByTestId("tool-icon");
    expect(disabledRoot.querySelector("img")).toBeNull();
    expect(disabledRoot.querySelector("svg[data-bundled-icon]")).toBeNull();
    expect(disabledRoot.querySelector("svg")).not.toBeNull();

    // 4. Prototype-inherited app labels ("constructor", "toString") render safely without throwing
    for (const label of ["constructor", "toString", "__proto__"]) {
      rerender(
        <IconsProvider
          value={{
            mode: "demo",
            settings: { ...DEFAULT_ICON_SETTINGS_V1 },
            cacheVersion: 0,
            loaded: true,
          }}
        >
          <ToolIcon label={label} kind="app" />
        </IconsProvider>,
      );
      const safeRoot = screen.getByTestId("tool-icon");
      expect(safeRoot.querySelector("svg")).not.toBeNull();
      expect(safeRoot.querySelector("svg[data-bundled-icon]")).toBeNull();
    }
  });
});
