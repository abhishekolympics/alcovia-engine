/** Normalises Indian mobile numbers to E.164 (+91XXXXXXXXXX). Returns null if it can't. */
export function normalizeIndianPhone(input: string | undefined | null): string | null {
  if (!input) return null;
  const digits = input.replace(/[^\d]/g, '');
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2)
    : digits.length === 11 && digits.startsWith('0') ? digits.slice(1)
    : digits;
  return /^[6-9]\d{9}$/.test(ten) ? `+91${ten}` : null;
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
