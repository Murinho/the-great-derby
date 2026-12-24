/** Runtime only probes the schema. Applying migrations remains the separate
 * migrator's responsibility; a reachable pre-M07 database is not ready for M07. */
export class SchemaNotReady extends Error {
  constructor() {
    super("Required database schema is unavailable");
  }
}
export async function checkDatabaseSchema(database: {
  query: (text: string) => Promise<unknown>;
}) {
  try {
    // LIMIT 0 validates the required column and runtime SELECT privileges without
    // reading event data or changing rows. The probe retains no connection.
    await database.query(
      "SELECT presentation_mode, p.photo_key, t.content, t.deleted_at, a.version, a.track_id, a.playing, a.volume, a.transport_version, a.updated_at FROM broadcast_state CROSS JOIN participants p CROSS JOIN broadcast_tracks t CROSS JOIN broadcast_audio_playback a LIMIT 0",
    );
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      ["42P01", "42703"].includes(String(error.code))
    )
      throw new SchemaNotReady();
    throw error;
  }
}
