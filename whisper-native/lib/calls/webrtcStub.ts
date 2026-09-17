export type MediaStreamTrack = { stop: () => void; enabled?: boolean };
export type RTCIceCandidateInit = any;
export type RTCSessionDescription = any;

export const WEBRTC_AVAILABLE = false;

export const mediaDevices = {
  getUserMedia: async (..._args: any[]): Promise<MediaStream> => {
    throw new Error("Voice calls are coming soon on this device.");
  },
};

export class RTCPeerConnection {
  [key: string]: any;

  constructor(..._args: any[]) {
    throw new Error("Voice calls are coming soon on this device.");
  }
}

export class MediaStream {
  [key: string]: any;

  constructor(..._args: any[]) {
    throw new Error("Voice calls are coming soon on this device.");
  }

  getTracks(): MediaStreamTrack[] { return []; }
  getAudioTracks(): MediaStreamTrack[] { return []; }
}
