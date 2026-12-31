import { useMemo } from "react";
import {
  createDayspliceClient,
  createHttpTransport,
  type DayspliceClient,
} from "./api/index.ts";
import { AppearanceProvider } from "./appearance/AppearanceProvider.tsx";
import { DayReview } from "./day-review/DayReview.tsx";
import type { ReviewMode, TimelineRangeView } from "./day-review/useDayReview.ts";

export interface AppProps {
  readonly client?: DayspliceClient;
  readonly initialMode?: ReviewMode;
  readonly initialDate?: string;
  readonly initialDeviceId?: string;
  readonly initialRangeView?: TimelineRangeView;
}

export function App({
  client,
  initialMode,
  initialDate,
  initialDeviceId,
  initialRangeView,
}: AppProps) {
  const activeClient = useMemo(
    () => client ?? createDayspliceClient(createHttpTransport()),
    [client],
  );

  return (
    <AppearanceProvider>
      <DayReview
        liveClient={activeClient}
        {...(initialMode !== undefined ? { initialMode } : {})}
        {...(initialDate !== undefined ? { initialDate } : {})}
        {...(initialDeviceId !== undefined ? { initialDeviceId } : {})}
        {...(initialRangeView !== undefined ? { initialRangeView } : {})}
      />
    </AppearanceProvider>
  );
}
