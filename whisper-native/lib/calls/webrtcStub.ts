/**
 * Native WebRTC bridge.
 *
 * The call engine used to import a deliberately inert placeholder here, which
 * made every call stop at "Voice calls are coming soon" even though the native
 * WebRTC package was already part of the app. Keeping this tiny adapter gives
 * the signaling engine one stable import while the actual peer connection,
 * media devices, streams and RTCView come from react-native-webrtc.
 *
 * This is a custom native build feature, not an Expo Go feature. The Expo
 * config plugin in app.json links the native module during prebuild; a bundle
 * opened in Expo Go will still need to be rebuilt as a development/native
 * client before calls can run.
 */
export {
  MediaStream,
  MediaStreamTrack,
  RTCPeerConnection,
  RTCIceCandidate,
  RTCSessionDescription,
  RTCView,
  mediaDevices,
} from "react-native-webrtc";

export type { MediaStreamTrack as NativeMediaStreamTrack } from "react-native-webrtc";

/** The small candidate shape the signaling layer serializes over Supabase. */
export type RTCIceCandidateInit = {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
};

/** The native implementation is linked by the Expo config plugin. */
export const WEBRTC_AVAILABLE = true;
