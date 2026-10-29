import { supabase } from "./supabase";
import {
  fetchProfileLikeSnapshotsWith,
  fetchProfileMetricsWith,
  readAllProfilePostMetricsWith,
  type AuthorPostMetric,
  type LikeSnapshot,
  type ProfileMetrics,
} from "./profileMetricsCore";

export type { AuthorPostMetric, LikeSnapshot, ProfileMetrics };
export const readAllProfilePostMetrics = (authorId: string, excludeOfficial = true): Promise<AuthorPostMetric[]> =>
  readAllProfilePostMetricsWith(supabase, authorId, excludeOfficial);
export const fetchProfileMetrics = (authorId: string, viewerId: string | null): Promise<ProfileMetrics> =>
  fetchProfileMetricsWith(supabase, authorId, viewerId);
export const fetchProfileLikeSnapshots = (ids: string[], viewerId: string | null): Promise<Record<string, LikeSnapshot>> =>
  fetchProfileLikeSnapshotsWith(supabase, ids, viewerId);
