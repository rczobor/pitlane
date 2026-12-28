import { cronJobs } from "convex/server";

// No periodic jobs, including on dev and previews. Saves schedule their own work.
export default cronJobs();
