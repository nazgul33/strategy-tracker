/** A plain `YYYY-MM-DD HH:MM:SS` stamp from the driver is UTC text; this is its instant (an invalid Date when it cannot be read). */
export const utcStampDate = (stamp: string): Date => new Date(stamp.replace(' ', 'T') + 'Z')
