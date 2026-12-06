import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// One queue for every seller lookup keeps the geocoder at a polite pace (convex/geo.ts).
crons.interval("locate sellers", { minutes: 1 }, internal.geo.locatePending, {});
// Photo downloads whose job died are queued again (convex/photos.ts).
crons.interval("retry stalled photos", { minutes: 15 }, internal.photos.retryStalled, {});

export default crons;
