// Server configuration from the environment. Pure: the entry point passes `process.env` and the
// system time zone, so tests never depend on the machine they run on.
import path from 'node:path';
import { DEFAULT_CUTOFF_HOUR, validateDaySettings } from '../src/domain/day.ts';
import { err, ok, type Result } from '../src/domain/result.ts';

export interface ServerConfig {
  /** Absolute path of the data folder (holds `backups/` and `outbox/`). */
  readonly dataDir: string;
  /** IANA time zone for study days (the app's settings are device-local, not in backups). */
  readonly timeZone: string;
}

export type Env = Readonly<Record<string, string | undefined>>;

export const DATA_DIR_VARIABLE = 'HANZI_DATA_DIR';
export const TIME_ZONE_VARIABLE = 'HANZI_TIME_ZONE';

/** Reads the configuration, or a message for stderr explaining what is missing or wrong. */
export function readConfig(env: Env, systemTimeZone: string): Result<ServerConfig, string> {
  const dataDir = env[DATA_DIR_VARIABLE];
  if (dataDir === undefined || dataDir.trim() === '') {
    return err(
      `${DATA_DIR_VARIABLE} is not set: point it to the folder with backups/ and outbox/.`,
    );
  }
  if (dataDir.includes('\0') || !path.isAbsolute(dataDir)) {
    return err(`${DATA_DIR_VARIABLE} must be an absolute path.`);
  }
  const timeZone = env[TIME_ZONE_VARIABLE] ?? systemTimeZone;
  if (!validateDaySettings({ timeZone, cutoffHour: DEFAULT_CUTOFF_HOUR }).ok) {
    return err(`${TIME_ZONE_VARIABLE} is not a valid IANA time zone: ${timeZone}`);
  }
  return ok({ dataDir: path.normalize(dataDir), timeZone });
}
