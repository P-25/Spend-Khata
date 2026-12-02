export type Direction = 'debit' | 'credit';

export interface Account {
  id: number;
  name: string;
  kind: 'bank' | 'cash';
  last_digits: string | null;
  sort: number;
  archived: boolean;
}

export interface Category {
  id: number;
  name: string;
  emoji: string;
  kind: 'expense' | 'income' | 'transfer';
  cash_flow: 'in' | 'out' | null;
  uses: number;
  sort: number;
  archived: boolean;
}

export interface Txn {
  id: string;
  account_id: number;
  direction: Direction;
  amount: number;
  occurred_on: string;
  occurred_at: string;
  payee: string | null;
  payee_key: string | null;
  description: string | null;
  category_id: number | null;
  suggested_category_id: number | null;
  status: 'review' | 'confirmed' | 'rejected';
  one_off: boolean;
  note: string | null;
  source: 'sms' | 'manual' | 'statement';
  upi_ref?: string | null;
  bank_ref?: string | null;
  original_amount?: number | null;
  /** Paid back in the same month; the month counts amount − got_back. */
  got_back?: number;
  sms_text?: string | null;
  sms_sender?: string | null;
  deleted_at?: string | null;
}

export interface MonthSummary {
  total: number;
  one_off: number;
  count: number;
  unreviewed: number;
  by_category: { category_id: number | null; total: number; n: number }[];
  by_account: { account_id: number; total: number }[];
  top_payees: { payee: string; total: number; n: number }[];
  daily: Record<string, number>;
}
