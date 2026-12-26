import { useSyncExternalStore } from "react";
import {
  getConnectivityDetail,
  getNetworkState,
  subscribeConnectivity,
  subscribeNetwork,
  useNetworkState,
} from "./net";
import {
  featureAvailability,
  isFeatureAvailable,
  type ConnectivityDetail,
  type FeatureAvailability,
  type FeatureKey,
} from "./connectivityCore";

export type { ConnectivityDetail, FeatureAvailability, FeatureKey };
export { featureAvailability, featureTitle, isFeatureAvailable } from "./connectivityCore";

/** The fine-grained transport/backend picture; re-renders only when it changes. */
export function useConnectivityDetail(): ConnectivityDetail {
  return useSyncExternalStore(subscribeConnectivity, getConnectivityDetail, getConnectivityDetail);
}

/** Feature availability for the current coarse network state. */
export function useFeatureAvailability(feature: FeatureKey): FeatureAvailability {
  const state = useNetworkState();
  return featureAvailability(feature, state);
}

export function useIsFeatureAvailable(feature: FeatureKey): boolean {
  const state = useNetworkState();
  return isFeatureAvailable(feature, state);
}

/** Non-hook read for callbacks that cannot subscribe (sync guards, logging). */
export function currentFeatureAvailability(feature: FeatureKey): FeatureAvailability {
  return featureAvailability(feature, getNetworkState());
}

export function currentIsFeatureAvailable(feature: FeatureKey): boolean {
  return isFeatureAvailable(feature, getNetworkState());
}

export function subscribeFeatureState(listener: () => void): () => void {
  return subscribeNetwork(listener);
}
