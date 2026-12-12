export const isDuplicateKeyError = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: number }).code === 11000;

/** Timeline entry pushed in the same atomic update as the change it describes. */
export const timelinePush = (entry: { at: Date; type: string; message: string; actor?: string }) => ({
  timeline: { $each: [entry], $slice: -300 },
});
