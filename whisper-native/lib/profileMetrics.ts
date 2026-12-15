import { supabase } from "./supabase";
import { cached } from "./offlineCache";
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
export const fetchProfileMetrics = async (authorId: string, viewerId: string | null): Promise<ProfileMetrics> => {
  const result = await cached<ProfileMetrics>({
    deduplicate: true,
    key: `profile:metrics:v1:${authorId}`,
    loader: () => fetchProfileMetricsWith(supabase, authorId, viewerId),
    /* Counts are small but the read fans out over every post. An all-null
       answer is a failed read, not a profile with zero of everything. */
    shouldWrite: (value) => Object.values(value).some((count) => count !== null),
  });
  if (result.data) return result.data;
  if (result.error) throw result.error;
  return { whispers: null, friends: null, reactions: null, views: null };
};
export const fetchProfileLikeSnapshots = (ids: string[], viewerId: string | null): Promise<Record<string, LikeSnapshot>> =>
  fetchProfileLikeSnapshotsWith(supabase, ids, viewerId);
