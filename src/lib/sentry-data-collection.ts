import type { ErrorEvent } from "@sentry/nextjs";

// POS errors must not include customer details, payment data or request bodies.
export const sentryDataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [] as [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
} as const;

function stackFilename(filename: string | undefined) {
  if (!filename) return undefined;
  const [path] = filename.split(/[?#]/, 1);
  if (!/^https?:\/\//i.test(path)) return path;
  try {
    const { origin, pathname } = new URL(path);
    return pathname.startsWith("/_next/static/") ? `${origin}${pathname}` : undefined;
  } catch {
    return undefined;
  }
}

/** Send stack locations without POS data embedded in error messages or URLs. */
export function sanitizeSentryError(event: ErrorEvent): ErrorEvent {
  return {
    type: event.type,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    release: event.release,
    environment: event.environment,
    level: event.level,
    exception: event.exception && {
      values: event.exception.values?.map(({ type, stacktrace }) => ({
        type,
        stacktrace: stacktrace && {
          frames: stacktrace.frames?.map(({ filename, function: name, lineno, colno, in_app }) => ({
            filename: stackFilename(filename),
            function: name,
            lineno,
            colno,
            in_app,
          })),
        },
      })),
    },
  };
}
