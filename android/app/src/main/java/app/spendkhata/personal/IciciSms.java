package app.spendkhata.personal;

import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads ICICI Bank savings-account debit SMS; everything else is ignored.
 * Java port of src/sms/icici.ts. Both must pass tests/sms-fixtures.json
 * (`npm run test:java` runs this class against the same cases).
 *
 * No Android imports on purpose, so it compiles and tests with plain javac.
 */
public final class IciciSms {

    public static final class Result {
        public String kind;        // "debit" or "ignore"
        public String reason;      // why it was ignored
        public String accountLast; // e.g. "777"
        public double amount;
        public String date;        // YYYY-MM-DD
        public String payee;
        public String upiRef;      // 12 digits, or null
        public String info;        // bank's own reference text
        public Double balance;     // available balance after the debit, if the SMS says

        static Result ignore(String reason) {
            Result r = new Result();
            r.kind = "ignore";
            r.reason = reason;
            return r;
        }

        public boolean isDebit() {
            return "debit".equals(kind);
        }
    }

    private static final int CI = Pattern.CASE_INSENSITIVE;

    // DLT header: 2-letter prefix, ICICI's registered header, optional TRAI suffix (-S/-T/-P/-G).
    private static final Pattern SENDER = Pattern.compile("^[A-Z]{2}-ICICI[TB](?:-([STPG]))?$", CI);
    private static final String AMOUNT = "(?:Rs\\.?|INR)\\s*([\\d,]+(?:\\.\\d{1,2})?)";
    private static final String DATE = "(\\d{2}-[A-Za-z]{3}-\\d{2,4})";

    private static final Pattern UPI_DEBIT = Pattern.compile(
            "Acc(?:t|ount)?\\s+XX(\\d{3,6})\\s+debited\\s+(?:for\\s+)?" + AMOUNT + "\\s+on\\s+" + DATE
                    + ";\\s*(.+?)\\s+credited\\.\\s*UPI:?\\s*(\\d{12})", CI);

    // Wording since Dec 2026: "is debited for Rs 75.00 on 24-Dec-26 at 10:15:30 for payment to NAME from UPI App. UPI Ref. No.: ..."
    private static final Pattern UPI_PAYMENT = Pattern.compile(
            "Acc(?:t|ount)?\\s+XX(\\d{3,6})\\s+(?:is\\s+)?debited\\s+(?:for\\s+)?" + AMOUNT + "\\s+on\\s+" + DATE
                    + "(?:\\s+at\\s+[\\d:]+)?\\s+for\\s+payment\\s+to\\s+(.+?)(?:\\s+from\\s+[^.]+)?\\."
                    + "\\s*UPI\\s+Ref\\.?\\s*(?:No\\.?)?\\s*:?\\s*(\\d{12})", CI);

    private static final Pattern OTHER_DEBIT = Pattern.compile(
            "Acc(?:t|ount)?\\s+XX(\\d{3,6})\\s+(?:is\\s+)?debited\\s+(?:for\\s+|with\\s+)?" + AMOUNT + "\\s+on\\s+" + DATE
                    + "\\s*(.*?)\\.?\\s*Av[lb]\\.?\\s*Bal\\.?\\s*" + AMOUNT, CI);

    private static final Pattern OTP = Pattern.compile("\\bOTP\\b|one[- ]time password|do not share", CI);
    private static final Pattern CARD = Pattern.compile("\\bCredit Card\\b|\\bspent (?:using|on) ICICI Bank Card\\b", CI);
    private static final Pattern UPCOMING = Pattern.compile("\\bwill be debited\\b|\\bdue (?:on|by)\\b|towards Autopay", CI);
    private static final Pattern DEBITED = Pattern.compile("\\bdebited\\b", CI);
    private static final Pattern ACCOUNT = Pattern.compile("Acc(?:t|ount)?\\s+XX(\\d{3,6})", CI);

    private static final Map<String, String> MONTHS = new HashMap<>();
    static {
        String[] m = {"jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"};
        for (int i = 0; i < m.length; i++) MONTHS.put(m[i], String.format(Locale.ROOT, "%02d", i + 1));
    }

    private IciciSms() {}

    public static Result parse(String sender, String body, List<String> myAccounts) {
        Matcher s = SENDER.matcher(sender == null ? "" : sender.trim());
        if (!s.matches()) return Result.ignore("not-icici");
        if (s.group(1) != null && s.group(1).matches("(?i)[PG]")) return Result.ignore("promotional");

        String text = (body == null ? "" : body).replaceAll("\\s+", " ").trim();
        if (OTP.matcher(text).find()) return Result.ignore("otp");
        if (CARD.matcher(text).find()) return Result.ignore("card");
        if (UPCOMING.matcher(text).find()) return Result.ignore("upcoming-mandate");
        if (!DEBITED.matcher(text).find()) return Result.ignore("not-a-debit");

        Matcher u = UPI_DEBIT.matcher(text);
        boolean upi = u.find();
        if (!upi) {
            u = UPI_PAYMENT.matcher(text);
            upi = u.find();
        }
        if (upi) {
            if (!owned(u.group(1), myAccounts)) return Result.ignore("other-account");
            String date = isoDate(u.group(3));
            if (date == null) return Result.ignore("unreadable");
            Result r = new Result();
            r.kind = "debit";
            r.accountLast = u.group(1);
            r.amount = money(u.group(2));
            r.date = date;
            r.payee = u.group(4).trim();
            r.upiRef = u.group(5);
            r.info = "UPI " + u.group(5);
            r.balance = null;
            return r;
        }

        Matcher o = OTHER_DEBIT.matcher(text);
        if (o.find()) {
            if (!owned(o.group(1), myAccounts)) return Result.ignore("other-account");
            String date = isoDate(o.group(3));
            if (date == null) return Result.ignore("unreadable");
            Result r = new Result();
            r.kind = "debit";
            r.accountLast = o.group(1);
            r.amount = money(o.group(2));
            r.date = date;
            r.info = o.group(4).trim();
            r.payee = payeeFromInfo(r.info);
            r.upiRef = null;
            r.balance = money(o.group(5));
            return r;
        }

        Matcher a = ACCOUNT.matcher(text);
        if (a.find() && owned(a.group(1), myAccounts)) return Result.ignore("unreadable");
        return Result.ignore("other-account");
    }

    private static boolean owned(String last, List<String> mine) {
        for (String a : mine) if (a.endsWith(last) || last.endsWith(a)) return true;
        return false;
    }

    private static double money(String s) {
        return Double.parseDouble(s.replace(",", ""));
    }

    private static String isoDate(String d) {
        Matcher m = Pattern.compile("^(\\d{2})-([A-Za-z]{3})-(\\d{2}|\\d{4})$").matcher(d);
        if (!m.matches()) return null;
        String mon = MONTHS.get(m.group(2).toLowerCase(Locale.ROOT));
        if (mon == null) return null;
        String year = m.group(3).length() == 2 ? "20" + m.group(3) : m.group(3);
        return year + "-" + mon + "-" + m.group(1);
    }

    private static String payeeFromInfo(String info) {
        if (Pattern.compile("^(CAM|ATM|NFS|VAT|MAT)\\b|\\*CASH|CASH WDL", CI).matcher(info).find()) return "ATM cash withdrawal";
        if (Pattern.compile("^(Info)?BIL\\b|^InfoBIL", CI).matcher(info).find()) return "Bill payment / transfer";
        if (Pattern.compile("^ACH\\b", CI).matcher(info).find()) {
            String p = info.replaceFirst("(?i)^ACH[*/\\s]*", "").split("[*/]")[0].trim();
            return p.isEmpty() ? "Auto-debit (ACH)" : p;
        }
        if (Pattern.compile("^(VPS|IPS|POS)\\b", CI).matcher(info).find()) {
            String p = info.replaceFirst("(?i)^(VPS|IPS|POS)[*/\\s]*", "").split("[*/]")[0].trim();
            return p.isEmpty() ? "Debit card" : p;
        }
        return info.isEmpty() ? "Bank debit" : info;
    }
}
