export type ActivityWatchErrorCode =
  | "activitywatch-unavailable"
  | "activitywatch-auth-required"
  | "activitywatch-invalid-response"
  | "invalid-request";

export type ActivityWatchErrorStatus = 400 | 502 | 503;

export class ActivityWatchAdapterError extends Error {
  readonly code: ActivityWatchErrorCode;
  readonly httpStatus: ActivityWatchErrorStatus;

  constructor(
    code: ActivityWatchErrorCode,
    httpStatus: ActivityWatchErrorStatus,
    message: string,
  ) {
    super(message);
    this.name = "ActivityWatchAdapterError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
