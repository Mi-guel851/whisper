import { useSyncExternalStore } from "react";
import { callSession } from "./calls/callSession";

export function callHasPriority(status: string): boolean {
  return status !== "idle" && status !== "ended" && status !== "error";
}
const getPriority = () => callHasPriority(callSession.getSnapshot().status);
/** Keep prompt state mounted, but defer its presentation until the call ends. */
export function useCallPriority(): boolean {
  return useSyncExternalStore(callSession.subscribe, getPriority, () => false);
}
