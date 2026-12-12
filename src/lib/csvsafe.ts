// Spreadsheet apps execute cells starting with = + - @ ; neutralise user-supplied text (team names, member names...).
export const csvSafe = (v: unknown): string => {
  const s = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};
