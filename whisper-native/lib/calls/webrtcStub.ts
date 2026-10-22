/**
 * Optional native WebRTC bridge.
 *
 * `react-native-webrtc` is linked only into custom development/production
 * clients. Expo Go does not include its native module, so a static import here
 * would evaluate before a screen can render and take down every route that
 * reaches the call provider. Keep the bridge optional and let the call UI
 * degrade gracefully when the native implementation is not present.
 */

let RTCPeerConnection: any = null;
let RTCSessionDescription: any = null;
let RTCIceCandidate: any = null;
let MediaStream: any = null;
let mediaDevices: any = null;
let RTCView: any = null;

try {
  // The package can be present in node_modules while its native bridge is not
  // linked (the Expo Go case). Check the bridge before loading the package so
  // its event emitter never evaluates against an absent native module.
  const { NativeModules } = require("react-native");
  if (!NativeModules?.WebRTCModule) {
    throw new Error("WebRTC native module is not linked");
  }

  const WebRTC = require("react-native-webrtc");
  RTCPeerConnection = WebRTC.RTCPeerConnection;
  RTCSessionDescription = WebRTC.RTCSessionDescription;
  RTCIceCandidate = WebRTC.RTCIceCandidate;
  MediaStream = WebRTC.MediaStream;
  mediaDevices = WebRTC.mediaDevices;
  RTCView = WebRTC.RTCView;
} catch {
  /* Expo Go has no native WebRTC module. This is an expected capability
     check, not an application error — callers read `WEBRTC_AVAILABLE`
     below and degrade. Deliberately silent: logging it put a scary-looking
     "WebRTC not available" line in every dev bundle, where it read as a
     crash instead of a probe. */
}

export {
  MediaStream,
  RTCPeerConnection,
  RTCIceCandidate,
  RTCSessionDescription,
  RTCView,
  mediaDevices,
};

/** Types are deliberately local so they do not trigger a runtime module load. */
export type MediaStreamTrack = any;
export type NativeMediaStreamTrack = MediaStreamTrack;

/** The small candidate shape the signaling layer serializes over Supabase. */
export type RTCIceCandidateInit = {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
};

/** True only when the native bridge exposes everything a voice call needs. */
export const WEBRTC_AVAILABLE = Boolean(
  RTCPeerConnection &&
    MediaStream &&
    mediaDevices &&
    typeof mediaDevices.getUserMedia === "function" &&
    RTCView
);
