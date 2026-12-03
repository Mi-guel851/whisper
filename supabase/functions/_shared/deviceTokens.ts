/** Keep usable per-device preferences when a rolling migration adds a column.
 * A missing direct-boot flag must not erase an existing chosen message sound. */
export type PushDeviceToken = {
  fcm_token: string; platform?: string | null; client_kind?: string | null;
  notification_sounds?: unknown; custom_sound_version?: number | null; direct_boot_ready?: boolean;
};
type DeviceTokenQuery = {
  select(columns: string): {
    eq(column: string, value: string): PromiseLike<{
      data: PushDeviceToken[] | null;
      error: { code: string; message?: string } | null;
    }>;
  };
};
type DeviceTokenDatabase = { from(table: "device_tokens"): DeviceTokenQuery };

export async function readPushDeviceTokens(db: DeviceTokenDatabase, userId: string): Promise<PushDeviceToken[]> {
  const optional = ['client_kind','notification_sounds','custom_sound_version','direct_boot_ready'];
  for (let attempt = 0; attempt <= 4; attempt++) {
    const result = await db.from('device_tokens').select(['fcm_token','platform',...optional].join(', ')).eq('user_id',userId);
    if (!result.error) return result.data ?? [];
    const error = result.error;
    if (!['42703','PGRST204'].includes(error.code)) throw error;
    const missing = optional.find(column => new RegExp(`\\b${column}\\b`).test(error.message ?? ''));
    if (!missing) throw error;
    optional.splice(optional.indexOf(missing),1);
  }
  throw new Error('Device token columns could not be resolved');
}
