import * as Sentry from "@sentry/nextjs";
import { sanitizeSentryError, sentryDataCollection } from "./src/lib/sentry-data-collection";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0,
  beforeSend: sanitizeSentryError,
  dataCollection: sentryDataCollection,
});
