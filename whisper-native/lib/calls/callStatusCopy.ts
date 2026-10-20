/**
 * The call-status phrasing, shared by the pill, the sheet and the Android
 * notification. The implementation lives in `callStatusCopyCore` so it can be
 * executed by the regression suite without loading the WebRTC engine.
 */
export { callStatusCopy, formatCallDuration } from "./callStatusCopyCore";
export type { CallStatusName } from "./callStatusCopyCore";
