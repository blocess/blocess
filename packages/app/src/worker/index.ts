/**
 * Worker の入口。この package を使う project は、次の 1 行を Worker の入口に書く。
 *   export { default } from "@blocess/app/worker";
 */
import { createApp } from "./app.ts";

export { createApp, type AppDeps, type Env } from "./app.ts";
export default createApp();
