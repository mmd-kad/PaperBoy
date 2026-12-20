// Paperboy installer entry point. Only a default export, so the bundled
// installer/worker.js pastes cleanly into a dashboard Worker. Logic: app.ts, flow.ts.
import { installer } from "./app";

export default installer;
