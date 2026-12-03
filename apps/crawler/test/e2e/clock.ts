// Loaded with --import into the crawler run by the e2e test: the process's
// clock starts at E2E_NOW and runs on from there, so "today" is the
// scenario's day while timeouts still measure real time.

const target = Date.parse(process.env.E2E_NOW ?? "");
if (Number.isNaN(target)) throw new Error("E2E_NOW must be an ISO timestamp");
const RealDate = Date;
const offset = target - RealDate.now();
const now = () => RealDate.now() + offset;

globalThis.Date = new Proxy(RealDate, {
  construct: (date, args, newTarget) =>
    Reflect.construct(date, args.length === 0 ? [now()] : args, newTarget),
  get: (date, key, receiver) => (key === "now" ? now : Reflect.get(date, key, receiver)),
});
