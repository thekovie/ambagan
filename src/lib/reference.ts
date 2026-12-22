/** References compare equal ignoring case, spaces and punctuation: "7034 512 840193" == "7034-512-840193". */
export const normalizeReference = (reference: string): string => reference.toUpperCase().replace(/[^A-Z0-9]/g, "");
