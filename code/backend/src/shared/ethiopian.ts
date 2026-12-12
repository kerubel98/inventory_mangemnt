/**
 * Ethiopian locale utilities: Africa/Addis_Ababa (UTC+3), +251 phone normalization,
 * and Unicode NFC + fuzzy Amharic/Latin name matching.
 */
export function normalizeEthiopianPhone(raw: string): string {
  const digits = raw.replace(/[\s\-()]/g, '');
  if (/^\+251(9|7)\d{8}$/.test(digits)) return digits;
  if (/^251(9|7)\d{8}$/.test(digits)) return `+${digits}`;
  if (/^0(9|7)\d{8}$/.test(digits)) return `+251${digits.slice(1)}`;
  throw new Error(`Invalid Ethiopian phone number: ${raw}`);
}

export function maskPhone(phone: string): string {
  if (phone.length < 7) return '****';
  return `${phone.slice(0, 5)}****${phone.slice(-3)}`;
}

export function maskAccount(account: string): string {
  if (account.length <= 4) return '****';
  return `${account.slice(0, 4)}****${account.slice(-4)}`;
}

/**
 * Parses timestamps in UTC or local Africa/Addis_Ababa (UTC+3) into UTC Date.
 */
export function parseAddisTimestampToUtc(raw: string): Date {
  const trimmed = raw.trim();
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return d;
  }
  // Support DD/MM/YYYY HH:mm(:ss)? or YYYY-MM-DD HH:mm(:ss)?
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (dmy) {
    const [, dd, mm, yyyy, hh, min, ss = '00'] = dmy;
    return new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+03:00`);
  }
  const ymd = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (ymd) {
    const [, yyyy, mm, dd, hh, min, ss = '00'] = ymd;
    return new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+03:00`);
  }
  throw new Error(`Unrecognized Addis Ababa timestamp: ${raw}`);
}

export function toAddisBusinessDate(utcDate: Date): string {
  const addisMs = utcDate.getTime() + 3 * 60 * 60 * 1000;
  return new Date(addisMs).toISOString().slice(0, 10);
}

export function normalizeName(name: string): string {
  return name
    .normalize('NFC')
    .replace(/\b(Mr\.?|Mrs\.?|Ms\.?|Ato|W\/ro|አቶ|ወ\/ሮ)\b/giu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function nameSimilarity(a: string, b: string): number {
  const s1 = normalizeName(a);
  const s2 = normalizeName(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const maxLen = Math.max(s1.length, s2.length);
  const dist = levenshtein(s1, s2);
  return 1 - dist / maxLen;
}

function levenshtein(a: string, b: string): number {
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : Math.min(prev, dp[j - 1], dp[j]) + 1;
      prev = temp;
    }
  }
  return dp[b.length];
}
