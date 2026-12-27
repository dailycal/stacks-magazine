/**
 * Pacific-time helpers for print sale end times, which issues.json stores as
 * ISO 8601 timestamps with an explicit UTC offset ("2027-01-01T00:00:00-08:00",
 * -08:00 in winter and -07:00 in summer). Editors pick a Pacific wall-clock
 * time; these work out the right offset for it.
 */
const ZONE = "America/Los_Angeles";

const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** The Pacific wall-clock time of an instant, as "YYYY-MM-DDTHH:mm:ss". */
function pacificWallTime(ms: number): string {
  const parts = Object.fromEntries(formatter.formatToParts(ms).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

/** Milliseconds since the epoch of a wall time read as if it were UTC. */
function wallAsUtc(wall: string): number {
  return Date.parse(`${wall}Z`);
}

/**
 * An ISO timestamp as a Pacific wall-clock time for a datetime-local input
 * ("2027-01-18T23:59:59"), or "" if it isn't a valid timestamp.
 */
export function isoToPacificInput(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? "" : pacificWallTime(ms);
}

/**
 * A Pacific wall-clock time from a datetime-local input ("2027-01-18T23:59" or
 * with seconds) as an ISO timestamp with that moment's Pacific UTC offset
 * ("2027-01-18T23:59:00-08:00"), or "" if the input is empty or invalid.
 */
export function pacificInputToIso(input: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(input)) return "";
  const wall = input.length === 16 ? `${input}:00` : input;
  const target = wallAsUtc(wall);
  // Find the instant whose Pacific wall time is `wall`: start from the offset
  // at the wall time read as UTC, then correct once (enough across DST changes).
  let offsetMinutes = (wallAsUtc(pacificWallTime(target)) - target) / 60000;
  const instant = target - offsetMinutes * 60000;
  offsetMinutes = (wallAsUtc(pacificWallTime(instant)) - instant) / 60000;
  const sign = offsetMinutes <= 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  return `${wall}${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}
