import { useMemo, useState } from "react";
import {
  ICON_APP_ENDPOINT_PREFIX,
  ICON_SITE_ENDPOINT_PREFIX,
} from "../../contracts/index.ts";
import { normalizeAppIconKey, normalizePublicIconHost } from "../../domain/index.ts";
import { DayReviewIcon } from "../day-review/Icons.tsx";
import { toolIdentity } from "../day-review/toolIdentity.ts";
import { lookupBundledIconKey, renderBundledToolIcon } from "../icons/bundledIcons.tsx";
import { useIconsContext } from "../icons/IconsContext.tsx";
import styles from "./ToolIcon.module.css";

export interface ToolIconProps {
  readonly label: string;
  readonly kind: "site" | "app";
  readonly size?: "default" | "compact" | "tile";
  readonly className?: string;
}

function buildLoopbackIconSrc(
  label: string,
  kind: "site" | "app",
  cacheVersion: number,
): string | null {
  if (kind === "site") {
    const domain = normalizePublicIconHost(label);
    if (domain === null) {
      return null;
    }
    return `${ICON_SITE_ENDPOINT_PREFIX}/${encodeURIComponent(domain)}?v=${String(cacheVersion)}`;
  }

  const appKey = normalizeAppIconKey(label);
  if (appKey === null) {
    return null;
  }
  return `${ICON_APP_ENDPOINT_PREFIX}/${encodeURIComponent(appKey)}?v=${String(cacheVersion)}`;
}

/**
 * Fixed-size decorative app/website icon (`alt=""`, zero layout shift).
 *
 * - When `icons.enabled === false`: renders monochrome `toolIdentity.ts` glyph only.
 * - In Demo mode: renders bundled local vector icons or `toolIdentity.ts` glyphs with zero network calls.
 * - In Live mode: requests loopback `/api/v1/icons/{site|app}/*?v=<cacheVersion>` strictly for
 *   eligible public hosts / normalized app keys, places loaded raster icons on `--ds-icon-plate`
 *   for dark-mode legibility, and falls back smoothly to bundled or `toolIdentity.ts` glyphs on miss.
 */
export function ToolIcon({
  label,
  kind,
  size = "default",
  className,
}: ToolIconProps) {
  const { mode, settings, cacheVersion, loaded } = useIconsContext();
  const identity = useMemo(() => toolIdentity(label, kind === "site"), [label, kind]);
  const bundledKey = useMemo(() => lookupBundledIconKey(label, kind), [label, kind]);

  const imgSrc = useMemo(() => {
    if (!settings.enabled || !loaded || mode !== "live") {
      return null;
    }
    return buildLoopbackIconSrc(label, kind, cacheVersion);
  }, [cacheVersion, kind, label, loaded, mode, settings.enabled]);

  // Track load outcome keyed to the exact `imgSrc` so cacheVersion bumps reset automatically
  const [imgState, setImgState] = useState<{
    readonly src: string;
    readonly status: "loaded" | "error";
  } | null>(null);

  const activeStatus =
    imgSrc !== null && imgState !== null && imgState.src === imgSrc ? imgState.status : "loading";
  const showImageElement = imgSrc !== null && activeStatus !== "error";
  const showRasterLoaded = showImageElement && activeStatus === "loaded";

  const pixelDim = size === "tile" ? 40 : 18;
  const fallbackElement = settings.enabled && bundledKey !== null
    ? renderBundledToolIcon(bundledKey, styles.bundledSvg)
    : <DayReviewIcon name={identity.icon} />;

  const rootClassName = className !== undefined ? `${styles.root} ${className}` : styles.root;

  return (
    <span
      className={rootClassName}
      data-testid="tool-icon"
      data-size={size}
      data-icon-kind={kind}
      data-raster={showRasterLoaded ? "loaded" : "fallback"}
      aria-hidden="true"
    >
      {!showRasterLoaded && fallbackElement}
      {showImageElement && (
        <img
          key={imgSrc}
          src={imgSrc}
          alt=""
          width={pixelDim}
          height={pixelDim}
          decoding="async"
          loading="lazy"
          className={showRasterLoaded ? styles.image : styles.imageHidden}
          onLoad={() => setImgState({ src: imgSrc, status: "loaded" })}
          onError={() => setImgState({ src: imgSrc, status: "error" })}
        />
      )}
    </span>
  );
}
