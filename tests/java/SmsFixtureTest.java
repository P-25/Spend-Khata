import app.spendkhata.personal.IciciSms;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Runs the Android SMS parser against tests/sms-fixtures.json (the same cases as the TS tests).
 *   npm run test:java
 */
public class SmsFixtureTest {

    public static void main(String[] args) throws Exception {
        String json = new String(Files.readAllBytes(Paths.get(args.length > 0 ? args[0] : "tests/sms-fixtures.json")), StandardCharsets.UTF_8);
        @SuppressWarnings("unchecked")
        Map<String, Object> root = (Map<String, Object>) new Json(json).value();
        List<String> mine = new ArrayList<>();
        for (Object o : (List<?>) root.get("myAccounts")) mine.add((String) o);

        int failed = 0, total = 0;
        for (Object c : (List<?>) root.get("cases")) {
            Map<?, ?> tc = (Map<?, ?>) c;
            Map<?, ?> expect = (Map<?, ?>) tc.get("expect");
            IciciSms.Result r = IciciSms.parse((String) tc.get("sender"), (String) tc.get("body"), mine);
            List<String> errs = new ArrayList<>();
            for (Map.Entry<?, ?> e : expect.entrySet()) {
                Object want = e.getValue();
                Object got = field(r, (String) e.getKey());
                boolean ok = want instanceof Double
                        ? got instanceof Number && Math.abs(((Number) got).doubleValue() - (Double) want) < 0.001
                        : want == null ? got == null : want.equals(got);
                if (!ok) errs.add(e.getKey() + ": want " + want + ", got " + got);
            }
            total++;
            if (errs.isEmpty()) {
                System.out.println("  ok   " + tc.get("name"));
            } else {
                failed++;
                System.out.println("  FAIL " + tc.get("name") + "  " + errs);
            }
        }
        System.out.println((total - failed) + "/" + total + " passed");
        if (failed > 0) System.exit(1);
    }

    private static Object field(IciciSms.Result r, String name) {
        switch (name) {
            case "kind": return r.kind;
            case "reason": return r.reason;
            case "accountLast": return r.accountLast;
            case "amount": return r.amount;
            case "date": return r.date;
            case "payee": return r.payee;
            case "upiRef": return r.upiRef;
            case "info": return r.info;
            case "balance": return r.balance;
            default: throw new IllegalArgumentException("unknown field " + name);
        }
    }

    /** Just enough JSON for the fixtures file. */
    static final class Json {
        private final String s;
        private int i;

        Json(String s) { this.s = s; }

        Object value() {
            ws();
            char c = s.charAt(i);
            if (c == '{') return object();
            if (c == '[') return array();
            if (c == '"') return string();
            if (s.startsWith("null", i)) { i += 4; return null; }
            if (s.startsWith("true", i)) { i += 4; return true; }
            if (s.startsWith("false", i)) { i += 5; return false; }
            int st = i;
            while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
            return Double.parseDouble(s.substring(st, i));
        }

        private Map<String, Object> object() {
            Map<String, Object> m = new LinkedHashMap<>();
            i++;
            ws();
            if (s.charAt(i) == '}') { i++; return m; }
            while (true) {
                ws();
                String k = string();
                ws();
                i++; // :
                m.put(k, value());
                ws();
                if (s.charAt(i++) == '}') return m;
            }
        }

        private List<Object> array() {
            List<Object> a = new ArrayList<>();
            i++;
            ws();
            if (s.charAt(i) == ']') { i++; return a; }
            while (true) {
                a.add(value());
                ws();
                if (s.charAt(i++) == ']') return a;
            }
        }

        private String string() {
            StringBuilder b = new StringBuilder();
            i++;
            while (true) {
                char c = s.charAt(i++);
                if (c == '"') return b.toString();
                if (c == '\\') {
                    char e = s.charAt(i++);
                    switch (e) {
                        case 'n': b.append('\n'); break;
                        case 't': b.append('\t'); break;
                        case 'r': b.append('\r'); break;
                        case 'u': b.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; break;
                        default: b.append(e);
                    }
                } else {
                    b.append(c);
                }
            }
        }

        private void ws() {
            while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++;
        }
    }
}
