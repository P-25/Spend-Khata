// Reads ICICI Bank savings-account debit SMS. Everything else is ignored.
//
// This is the reference parser: the Android app's SMS listener (phase 3) ports the
// same rules to Kotlin and must pass the same cases in tests/sms-fixtures.json.
//
// Kept (account debits only):
//   UPI   "ICICI Bank Acct XX777 debited for Rs 75.00 on 30-Nov-26; RAVI KUMAR credited. UPI:111122223333. Call …"
//   UPI   "ICICI Bank Savings Account XX777 is debited for Rs 75.00 on 24-Dec-26 at 10:15:30 for payment to RAVI KUMAR
//          from UPI App. UPI Ref. No.: 111122223333. Call …"  (wording since Dec 2026)
//   Other "ICICI Bank Acc XX777 debited Rs. 2,450.00 on 01-Dec-26 InfoBIL*INFT*FL12.Avl Bal Rs. 52,040.50.To dispute …"
//   ATM   "ICICI Bank Acc XX777 debited Rs. 20,000.00 on 24-Nov-26 CAM*01234ABC*. Avb Bal Rs. 1,24,100.00. To dispute …"
// Ignored:
//   upcoming Autopay/mandate notices ("will be debited … towards Autopay"), credit-card spends
//   ("spent using ICICI Bank Card"), card statements, credits, other banks, OTPs, promotions.

export interface SmsDebit {
  kind: 'debit';
  accountLast: string; // e.g. "777"
  amount: number;
  date: string; // YYYY-MM-DD
  payee: string;
  upiRef: string | null;
  info: string; // the bank's own reference text, e.g. "CAM*01234ABC*"
  balance: number | null;
}

export interface SmsIgnored {
  kind: 'ignore';
  reason:
    | 'not-icici'
    | 'promotional'
    | 'otp'
    | 'upcoming-mandate'
    | 'card'
    | 'not-a-debit'
    | 'other-account'
    | 'unreadable';
}

export type SmsResult = SmsDebit | SmsIgnored;

// DLT sender header: two-letter operator/circle prefix, ICICI's registered header,
// optional TRAI category suffix (-S service, -T transactional, -P promotional, -G govt).
const ICICI_SENDER = /^[A-Z]{2}-ICICI[TB](?:-([STPG]))?$/i;

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

const money = (s: string) => Number(s.replace(/,/g, ''));

function isoDate(d: string): string | null {
  const m = d.match(/^(\d{2})-([A-Za-z]{3})-(\d{2}|\d{4})$/);
  const mon = m && MONTHS[m[2].toLowerCase()];
  if (!m || !mon) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${mon}-${m[1]}`;
}

const AMOUNT = String.raw`(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)`;
const DATE = String.raw`(\d{2}-[A-Za-z]{3}-\d{2,4})`;

// "Acct XX777 debited for Rs 75.00 on 30-Nov-26; RAVI KUMAR credited. UPI:111122223333"
const UPI_DEBIT = new RegExp(
  String.raw`Acc(?:t|ount)?\s+XX(\d{3,6})\s+debited\s+(?:for\s+)?${AMOUNT}\s+on\s+${DATE};\s*(.+?)\s+credited\.\s*UPI:?\s*(\d{12})`,
  'i',
);

// "Account XX777 is debited for Rs 75.00 on 24-Dec-26 at 10:15:30 for payment to RAVI KUMAR from UPI App. UPI Ref. No.: 111122223333"
const UPI_PAYMENT = new RegExp(
  String.raw`Acc(?:t|ount)?\s+XX(\d{3,6})\s+(?:is\s+)?debited\s+(?:for\s+)?${AMOUNT}\s+on\s+${DATE}(?:\s+at\s+[\d:]+)?\s+for\s+payment\s+to\s+(.+?)(?:\s+from\s+[^.]+)?\.\s*UPI\s+Ref\.?\s*(?:No\.?)?\s*:?\s*(\d{12})`,
  'i',
);

// "Acc XX777 debited Rs. 20,000.00 on 24-Nov-26 CAM*01234ABC*. Avb Bal Rs. 1,24,100.00"
const OTHER_DEBIT = new RegExp(
  String.raw`Acc(?:t|ount)?\s+XX(\d{3,6})\s+(?:is\s+)?debited\s+(?:for\s+|with\s+)?${AMOUNT}\s+on\s+${DATE}\s*(.*?)\.?\s*Av[lb]\.?\s*Bal\.?\s*${AMOUNT}`,
  'i',
);

export function parseIciciSms(sender: string, body: string, myAccounts: string[]): SmsResult {
  const s = sender.trim().match(ICICI_SENDER);
  if (!s) return { kind: 'ignore', reason: 'not-icici' };
  if (s[1] && /[PG]/i.test(s[1])) return { kind: 'ignore', reason: 'promotional' };

  const text = body.replace(/\s+/g, ' ').trim();
  if (/\bOTP\b|one[- ]time password|do not share/i.test(text)) return { kind: 'ignore', reason: 'otp' };
  if (/\bCredit Card\b|\bspent (?:using|on) ICICI Bank Card\b/i.test(text)) return { kind: 'ignore', reason: 'card' };
  if (/\bwill be debited\b|\bdue (?:on|by)\b|towards Autopay/i.test(text)) return { kind: 'ignore', reason: 'upcoming-mandate' };
  if (!/\bdebited\b/i.test(text)) return { kind: 'ignore', reason: 'not-a-debit' };

  const owned = (last: string) => myAccounts.some((a) => a.endsWith(last) || last.endsWith(a));

  const u = text.match(UPI_DEBIT) ?? text.match(UPI_PAYMENT);
  if (u) {
    const date = isoDate(u[3]);
    if (!owned(u[1])) return { kind: 'ignore', reason: 'other-account' };
    if (!date) return { kind: 'ignore', reason: 'unreadable' };
    return {
      kind: 'debit',
      accountLast: u[1],
      amount: money(u[2]),
      date,
      payee: u[4].trim(),
      upiRef: u[5],
      info: `UPI ${u[5]}`,
      balance: null,
    };
  }

  const o = text.match(OTHER_DEBIT);
  if (o) {
    const date = isoDate(o[3]);
    if (!owned(o[1])) return { kind: 'ignore', reason: 'other-account' };
    if (!date) return { kind: 'ignore', reason: 'unreadable' };
    const info = o[4].trim();
    return {
      kind: 'debit',
      accountLast: o[1],
      amount: money(o[2]),
      date,
      payee: payeeFromInfo(info),
      upiRef: null,
      info,
      balance: money(o[5]),
    };
  }

  // Says "debited" for one of your accounts but in a format we don't know yet:
  // report it as unreadable so the phone can ask you to add it by hand instead of losing it.
  const acct = text.match(/Acc(?:t|ount)?\s+XX(\d{3,6})/i);
  if (acct && owned(acct[1])) return { kind: 'ignore', reason: 'unreadable' };
  return { kind: 'ignore', reason: 'other-account' };
}

/** Names the bank's reference codes so payee memory and keyword rules can work on them. */
function payeeFromInfo(info: string): string {
  if (/^(CAM|ATM|NFS|VAT|MAT)\b|\*CASH|CASH WDL/i.test(info)) return 'ATM cash withdrawal';
  if (/^(Info)?BIL\b|^InfoBIL/i.test(info)) return 'Bill payment / transfer';
  if (/^ACH\b/i.test(info)) return info.replace(/^ACH[*/\s]*/i, '').split(/[*/]/)[0].trim() || 'Auto-debit (ACH)';
  if (/^(VPS|IPS|POS)\b/i.test(info)) return info.replace(/^(VPS|IPS|POS)[*/\s]*/i, '').split(/[*/]/)[0].trim() || 'Debit card';
  return info || 'Bank debit';
}
