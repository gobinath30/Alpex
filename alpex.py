"""Alpex - local expense sheet app (bills + photos -> PDF / Excel report in the Alpitronic expense format).
Runs only on this PC: http://127.0.0.1:8770  (data in .\\data, exports in .\\Exports)."""
import base64, datetime as dt, hashlib, io, json, os, re, shutil, sqlite3, sys, threading, uuid, webbrowser
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, quote

BASE = getattr(sys, "_MEIPASS", None) or os.path.dirname(os.path.abspath(__file__))   # _MEIPASS = inside the installed Alpex.exe
# Data folder. The app folder lives in OneDrive, so once sync is on the data moves to this device's own local folder
# (a database file shared through OneDrive by two devices gets damaged). The old folder then holds MOVED_TO_LOCAL.txt.
OLD_DATA = os.environ.get("ALPEX_OLDDATA") or os.path.join(BASE, "data")
LOCAL_DATA = os.environ.get("ALPEX_LOCALDATA") or os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "Alpex", "data")
MOVED_MARK = "MOVED_TO_LOCAL.txt"
def pick_data():
    if os.environ.get("ALPEX_DATA"): return os.environ["ALPEX_DATA"]
    if os.path.exists(os.path.join(LOCAL_DATA, "alpex.db")) or os.path.exists(os.path.join(OLD_DATA, MOVED_MARK)): return LOCAL_DATA
    return OLD_DATA
EXPORTS = os.environ.get("ALPEX_EXPORTS") or os.path.join(BASE, "Exports"); STATIC = os.path.join(BASE, "static")
PORT = int(os.environ.get("ALPEX_PORT", 8770))
def set_data(d):
    global DATA, REC, ORIG, DB
    DATA = d; REC = os.path.join(DATA, "receipts"); ORIG = os.path.join(REC, "original"); DB = os.path.join(DATA, "alpex.db")
    for p in (DATA, REC, ORIG, EXPORTS, os.path.join(DATA, "backup")): os.makedirs(p, exist_ok=True)
set_data(pick_data())
LOCK = threading.Lock()

# ---------------------------------------------------------------- reference data
HEADS = ["Road/Train/Taxi Travel", "Toll Tax", "Petrol Bills", "Food / Others", "Domestic Travel", "Selling & Advertisement",
         "Car Hire Charges", "Business Promotion / Entertainment", "Office & Admin", "Courier & Postage", "Printing & Stationery",
         "Office Expenses", "International Travel - Local Currency", "International Travel - Foreign Currency"]
CONVEYANCE = 4  # first 4 heads sit under "Conveyance & Local travel"
CUR = {  # code: (symbol, decimals)
    "INR": ("₹", 2), "EUR": ("€", 2), "USD": ("$", 2), "GBP": ("£", 2), "CHF": ("CHF", 2), "AED": ("AED", 2), "SAR": ("SAR", 2),
    "QAR": ("QAR", 2), "OMR": ("OMR", 3), "KWD": ("KWD", 3), "BHD": ("BHD", 3), "SGD": ("S$", 2), "MYR": ("RM", 2), "THB": ("฿", 2),
    "IDR": ("Rp", 0), "VND": ("₫", 0), "PHP": ("₱", 2), "JPY": ("¥", 0), "KRW": ("₩", 0), "CNY": ("CN¥", 2), "HKD": ("HK$", 2),
    "AUD": ("A$", 2), "NZD": ("NZ$", 2), "CAD": ("C$", 2), "MXN": ("MX$", 2), "BRL": ("R$", 2), "CLP": ("CLP", 0), "COP": ("COP", 0),
    "DKK": ("DKK", 2), "SEK": ("SEK", 2), "NOK": ("NOK", 2), "PLN": ("zł", 2), "CZK": ("Kč", 2), "HUF": ("Ft", 2), "RON": ("lei", 2),
    "TRY": ("₺", 2), "ZAR": ("R", 2), "EGP": ("E£", 2), "KES": ("KSh", 2), "NGN": ("₦", 2), "MAD": ("MAD", 2), "LKR": ("Rs", 2),
    "NPR": ("Rs", 2), "BDT": ("৳", 2), "PKR": ("Rs", 2), "ILS": ("₪", 2), "JOD": ("JOD", 3), "KZT": ("₸", 2), "RSD": ("RSD", 2), "ISK": ("kr", 0),
}
COUNTRIES = {
    "India": "INR", "Italy": "EUR", "Germany": "EUR", "Austria": "EUR", "France": "EUR", "Spain": "EUR", "Portugal": "EUR",
    "Netherlands": "EUR", "Belgium": "EUR", "Luxembourg": "EUR", "Ireland": "EUR", "Finland": "EUR", "Greece": "EUR", "Slovenia": "EUR",
    "Slovakia": "EUR", "Croatia": "EUR", "Estonia": "EUR", "Latvia": "EUR", "Lithuania": "EUR", "Malta": "EUR", "Cyprus": "EUR",
    "Switzerland": "CHF", "United Kingdom": "GBP", "United States": "USD", "United Arab Emirates": "AED", "Saudi Arabia": "SAR",
    "Qatar": "QAR", "Oman": "OMR", "Kuwait": "KWD", "Bahrain": "BHD", "Singapore": "SGD", "Malaysia": "MYR", "Thailand": "THB",
    "Indonesia": "IDR", "Vietnam": "VND", "Philippines": "PHP", "Japan": "JPY", "South Korea": "KRW", "China": "CNY", "Hong Kong": "HKD",
    "Australia": "AUD", "New Zealand": "NZD", "Canada": "CAD", "Mexico": "MXN", "Brazil": "BRL", "Chile": "CLP", "Colombia": "COP",
    "Denmark": "DKK", "Sweden": "SEK", "Norway": "NOK", "Poland": "PLN", "Czech Republic": "CZK", "Hungary": "HUF", "Romania": "RON",
    "Turkey": "TRY", "South Africa": "ZAR", "Egypt": "EGP", "Kenya": "KES", "Nigeria": "NGN", "Morocco": "MAD", "Sri Lanka": "LKR",
    "Nepal": "NPR", "Bangladesh": "BDT", "Pakistan": "PKR", "Israel": "ILS", "Jordan": "JOD", "Kazakhstan": "KZT", "Serbia": "RSD", "Iceland": "ISK",
}
DEFAULT_LISTS = {
    "description": ["BREAKFAST", "LUNCH", "DINNER", "SNACK", "DRINKS", "COOKING THINGS", "SIMCARD EXPENSE", "TRAVEL", "BUS", "TRAIN",
                    "TAXI", "FLIGHT", "EXTRA LUGGAGE", "HOTEL", "TAX AT HOTEL", "FUEL", "PARKING", "TOLL"],
    "category": ["FOOD", "GROCERIES", "TRAVEL", "COMMUNICATION", "ACCOMMODATION", "FUEL", "OFFICE", "OTHERS"],
    "person": ["SINGLE", "GROUP"],
    "payment": ["FOREX CARD", "CREDIT CARD", "DEBIT CARD", "CASH", "UPI", "COMPANY PAID"],
    "site": [],
}
DESC_CAT = {"BREAKFAST": "FOOD", "LUNCH": "FOOD", "DINNER": "FOOD", "SNACK": "FOOD", "DRINKS": "FOOD", "COOKING THINGS": "GROCERIES",
            "SIMCARD EXPENSE": "COMMUNICATION", "TRAVEL": "TRAVEL", "BUS": "TRAVEL", "TRAIN": "TRAVEL", "TAXI": "TRAVEL", "FLIGHT": "TRAVEL",
            "EXTRA LUGGAGE": "TRAVEL", "HOTEL": "ACCOMMODATION", "TAX AT HOTEL": "TRAVEL", "FUEL": "FUEL", "PARKING": "TRAVEL", "TOLL": "TRAVEL"}
CAT_HEAD = {"FOOD": "Food / Others", "GROCERIES": "Food / Others", "TRAVEL": "Road/Train/Taxi Travel", "FUEL": "Petrol Bills",
            "COMMUNICATION": "Office & Admin", "OFFICE": "Office Expenses", "OTHERS": "Food / Others", "ACCOMMODATION": "Domestic Travel"}
DESC_HEAD = {"TOLL": "Toll Tax", "FUEL": "Petrol Bills"}


# ---------------------------------------------------------------- money helpers
def norm_amount(s):
    """same rule as the phone (parseAmt): 10,000 / 1,00,000 = thousands, 10,5 = decimal, both marks -> the last one is the decimal mark"""
    s = re.sub(r"[\s'’]", "", str(s if s is not None else ""))
    lc, ld = s.rfind(","), s.rfind(".")
    if lc >= 0 and ld >= 0: s = s.replace(".", "").replace(",", ".") if lc > ld else s.replace(",", "")
    elif lc >= 0: s = s.replace(",", "") if re.fullmatch(r"\d{1,3}(,\d{2,3})*,\d{3}", s) else (s.replace(",", ".") if s.count(",") == 1 else s)
    elif s.count(".") > 1 and re.fullmatch(r"\d{1,3}(\.\d{3})+", s): s = s.replace(".", "")
    if not re.fullmatch(r"\d+(\.\d+)?", s): raise InvalidOperation
    return s

AMT_RE = re.compile(r"(?<![\d.,])(\d{1,3}(?:[,.' ]\d{2,3})+(?:[.,]\d{1,2})?|\d+[.,]\d{1,2}|\d+)(?![\d%])")
KEYS = [(7, r"importo\s*pa[gc]at|amount\s*paid|total\s*paid|bezahlt"),
        (6, r"grand\s*total|gesamt\s*betrag|totale\s*comp|tot\s*al\s*e\s*comp|net\s*payable|amount\s*payable|total\s*payable|to\s*pay\b|zu\s*zahlen"),
        (5, r"total\s*amount|net\s*amount|bill\s*amount|invoice\s*total|total\s*due|amount\s*due|summe|totale|importo|betrag|total\s*(?:inr|eur|rs)"),
        (4, r"\btota[l1i]\w*"), (2, r"\bamount\b|\bamt\b|\bnet\b")]
NOT_TOTAL = r"sub\s*-?\s*total|tax|gst|vat|mwst|iva|cgst|sgst|qty|quantity|items|discount|saving|round|tip|change|cash\s*tend|balance"

def ocr_rows(out):
    """OCR lines 'page|top|bottom|left|text' -> one text line per printed row (label + its amount column joined)"""
    L = []
    for s in out.splitlines():
        p = s.split("|", 4)
        if len(p) == 5:
            try: L.append((int(p[0]), float(p[1]), float(p[2]), float(p[3]), p[4]))
            except ValueError: pass
    rows = []
    for pg, t, b, x, s in sorted(L, key=lambda q: (q[0], (q[1] + q[2]) / 2)):
        c, h = (t + b) / 2, b - t
        r = next((r for r in rows if r[0] == pg and r[1] - h * .1 <= c <= r[2] + h * .1 and abs((r[2] - r[1]) - h) < max(h, r[2] - r[1]) * .8), None)
        if r: r[1], r[2] = min(r[1], t), max(r[2], b); r[3].append((x, s))
        else: rows.append([pg, t, b, [(x, s)]])
    return "\n".join("  ".join(s for _, s in sorted(r[3])) for r in rows)

def detect_text(name, raw):
    """text of a bill: PDF text layer, else Windows OCR (images + scanned PDFs). Never fails – returns '' instead."""
    txt = ""
    if name.lower().endswith(".pdf"):
        try:
            from pypdf import PdfReader
            txt = "\n".join((pg.extract_text() or "") for pg in PdfReader(io.BytesIO(raw)).pages[:5])
        except Exception: txt = ""
    if len(re.sub(r"\s", "", txt)) < 15:
        import subprocess, tempfile
        ext = os.path.splitext(name)[1].lower() or ".jpg"
        fd, tmp = tempfile.mkstemp(suffix=ext); os.write(fd, raw); os.close(fd)
        try:
            r = subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", os.path.join(BASE, "ocr.ps1"), tmp],
                               capture_output=True, timeout=60, creationflags=0x08000000)
            txt = ocr_rows(r.stdout.decode("utf-8", "replace"))
        except Exception: pass
        finally:
            try: os.remove(tmp)
            except OSError: pass
    return txt

def words_to_num(s):
    """'one thousand five hundred' -> Decimal(1500) (Indian lakh/crore too); None if a word is not a number"""
    W = dict(zip("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(), range(20)))
    W.update(dict(zip("twenty thirty forty fifty sixty seventy eighty ninety".split(), range(20, 100, 10))))
    BIG = {"thousand": 1000, "lakh": 100000, "lakhs": 100000, "lac": 100000, "crore": 10000000, "crores": 10000000, "million": 1000000}
    tot = cur = 0; seen = False
    for w in re.split(r"[\s-]+", s.lower().strip()):
        if w == "and" or not w: continue
        if w in W: cur += W[w]; seen = True
        elif w == "hundred": cur = (cur or 1) * 100; seen = True
        elif w in BIG: tot += (cur or 1) * BIG[w]; cur = 0; seen = True
        else: return None
    return Decimal(tot + cur) if seen and tot + cur > 0 else None

def detect_fields(txt):
    """best guess of total amount, date and currency from bill text"""
    txt = re.sub(r"(\d) ?([,.]) ?(\d{2})(?!\d)", r"\1\2\3", txt)          # OCR "10, 10" -> 10,10
    lines = [re.sub(r"\d{1,2}:\d{2}(:\d{2})?", " ", l).strip() for l in txt.splitlines() if l.strip()]   # times are never amounts
    def nums(l):
        a = nums0(l); d = [v for v in a if v != v.to_integral_value() or re.search(r"\d[.,]00\b", l)]
        return d or a
    def nums0(l):
        out = []
        for m in AMT_RE.findall(l):
            try:
                v = Decimal(norm_amount(m.replace(" ", "")))
                if Decimal("0") < v < Decimal("10000000") and not (len(m) == 4 and m.isdigit() and 1990 < int(m) < 2100): out.append(v)
            except Exception: pass
        return out
    best, amt = 0, None
    for i, l in enumerate(lines):
        low = l.lower()
        sc = next((s for s, k in KEYS if re.search(k, low)), 0)
        if not sc or (sc < 6 and re.search(NOT_TOTAL, low)): continue
        ns = nums(re.sub(r"\d{1,2}[./-]\d{1,2}[./-]\d{2,4}", " ", l)) or (nums(lines[i + 1]) if i + 1 < len(lines) and re.fullmatch(r"[^\w]*[\d.,' ]+\s*(eur|inr|rs|€|₹)?[^\w]*", lines[i + 1], re.I) else [])
        if ns and (sc > best or (sc == best and max(ns) > amt)): best, amt = sc, max(ns)
    if amt is None:   # "Rupees One Thousand Five Hundred Only" (UPI / Paytm screenshots)
        m = re.search(r"rupees\s+([a-z\s-]+?)\s+only", txt, re.I)
        if m: amt = words_to_num(m.group(1))
    if amt is None:
        dec_ns = [v for l in lines for v in nums(l) if v != v.to_integral_value()]
        amt = max(dec_ns) if dec_ns else None
    if amt is None:   # no total line, whole-number prices: sum the last number of each item row under an "Amount" header
        hdr = next((i for i, l in enumerate(lines) if re.search(r"\bamount\b|\bamt\b", l, re.I)), None)
        if hdr is not None:
            items = [nums0(l)[-1] for l in lines[hdr + 1:] if len(nums0(l)) >= 2 and nums0(l)[-1] < 100000]
            amt = sum(items) if items else None
    mon = "jan feb mar apr may jun jul aug sep oct nov dec".split()
    def ok(y, mo, d):
        try:
            y = y + 2000 if y < 100 else y; x = dt.date(y, mo, d)
            return x.isoformat() if dt.date(2015, 1, 1) <= x <= dt.date.today() else None
        except ValueError: return None
    date = None   # month written in letters is unambiguous -> first; then ISO; then numeric day/month/year
    for m in re.finditer(r"\b([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})\b|\b(\d{1,2})(?:st|nd|rd|th)?[ -]([A-Za-z]{3})[a-z]*[ -,]*'?(\d{2,4})\b", txt):
        g = m.groups()
        try: date = ok(int(g[2]), mon.index(g[0].lower()) + 1, int(g[1])) if g[0] else ok(int(g[5]), mon.index(g[4].lower()) + 1, int(g[3]))
        except ValueError: pass
        if date: break
    if not date:
        for m in re.finditer(r"(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})", txt):
            g = m.groups()
            date = ok(int(g[0]), int(g[1]), int(g[2])) if g[0] else ok(int(g[5]), int(g[4]), int(g[3]))
            if date: break
    # currency: symbol/code first, else country hints (OCR often reads ₹ as "e"/"z"/"?")
    if re.search(r"€|\bEURO?\b", txt, re.I): cur = "EUR"
    elif re.search(r"₹|\bINR\b|\bRs\.?\s?\d|\bRupees?\b", txt, re.I): cur = "INR"
    elif re.search(r"\b(GSTIN|GST ?NO|CGST|SGST|IGST|UPI|PAYTM|PHONEPE|IRCTC|FASTAG)\b|\bIndia\b|\b\d{6}\b.*\b(Maharashtra|Karnataka|Telangana|Tamil|Delhi|Haryana|Gujarat|Kerala|Rajasthan|Gurgaon|Gurugram|Pune|Mumbai|Bengaluru|Bangalore|Hyderabad|Chennai)\b", txt, re.I): cur = "INR"
    elif re.search(r"\b(P\.? ?IVA|IVA|MwSt|USt|TVA|scontrino|ricevuta|Italia)\b", txt, re.I): cur = "EUR"
    else: cur = None
    return {"amount": str(amt) if amt is not None else "", "date": date, "currency": cur}

def detect_bill(b):
    raw = base64.b64decode(b["data"].split(",", 1)[-1])
    txt = detect_text(b.get("name", "bill.jpg"), raw)
    with LOCK, db() as c: dup = file_dups(c, hashlib.sha1(raw).hexdigest())
    return dict(detect_fields(txt), chars=len(txt), text=txt[:6000], dup=dup)

def to_cents(s, cur):
    try:
        d = Decimal(norm_amount(s))
    except InvalidOperation:
        raise ValueError("Amount is not a number")
    if d <= 0: raise ValueError("Amount must be more than 0")
    q = Decimal(1).scaleb(-CUR.get(cur, ("", 2))[1])
    if d != d.quantize(q): raise ValueError(f"{cur} allows {CUR.get(cur, ('', 2))[1]} decimals")
    return int((d * 100).to_integral_value(ROUND_HALF_UP))


def group(intpart, cur):
    s = str(intpart)
    if cur == "INR" and len(s) > 3:  # Indian grouping 12,34,567
        head, tail = s[:-3], s[-3:]
        head = re.sub(r"(\d)(?=(\d\d)+$)", r"\1,", head)
        return head + "," + tail
    return f"{intpart:,}"


def fmt(cents, cur, sym=True):
    dec = CUR.get(cur, ("", 2))[1]
    v = (Decimal(cents) / 100).quantize(Decimal(1).scaleb(-dec), ROUND_HALF_UP)
    neg = v < 0; v = abs(v)
    ip = int(v); fp = f"{v:.{dec}f}".split(".")[1] if dec else ""
    s = group(ip, cur) + ("." + fp if dec else "")
    s = ("-" if neg else "") + s
    return f"{CUR.get(cur, (cur, 2))[0]} {s}" if sym else s


def xl_fmt(cur):
    sym, dec = CUR.get(cur, (cur, 2))
    z = "0." + "0" * dec if dec else "0"
    if cur == "INR":  # zero shows "₹ -" like the company sheet; Indian grouping up to 99,99,999
        return f'[=0]"₹ -";[>=100000]"₹ "##\\,##\\,##{z};"₹ "##,##{z}'
    return f'"{sym} "#,##{z};-"{sym} "#,##{z};"{sym} -"'


# ---------------------------------------------------------------- database
def db():
    c = sqlite3.connect(DB, timeout=30); c.row_factory = sqlite3.Row
    return c


def init_db():
    if os.path.exists(DB):   # backup BEFORE any schema change
        b = os.path.join(DATA, "backup", f"alpex_before_sync_schema.db")
        with db() as c0: has = "mtime" in [r["name"] for r in c0.execute("PRAGMA table_info(expenses)")]
        if not has and not os.path.exists(b): shutil.copy2(DB, b)
    with db() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
        CREATE TABLE IF NOT EXISTS lists(kind TEXT, value TEXT, custom INTEGER DEFAULT 1, PRIMARY KEY(kind,value));
        CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY AUTOINCREMENT, seq INTEGER UNIQUE NOT NULL, receipt_no TEXT UNIQUE NOT NULL,
            date TEXT NOT NULL, description TEXT NOT NULL, category TEXT, person TEXT, head TEXT NOT NULL, country TEXT, currency TEXT NOT NULL,
            amount_cents INTEGER NOT NULL, payment TEXT, remarks TEXT, deleted INTEGER DEFAULT 0, created TEXT, updated TEXT);
        CREATE TABLE IF NOT EXISTS attachments(id INTEGER PRIMARY KEY AUTOINCREMENT, expense_id INTEGER NOT NULL, file TEXT NOT NULL,
            orig_name TEXT, kind TEXT, pos INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS trips(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, site TEXT NOT NULL,
            start TEXT NOT NULL, "end" TEXT NOT NULL, purpose TEXT, created TEXT);
        """)
        c.execute("""CREATE TABLE IF NOT EXISTS team_rows(id INTEGER PRIMARY KEY AUTOINCREMENT, employee TEXT NOT NULL, date TEXT NOT NULL,
            description TEXT, identifier TEXT, person TEXT, head TEXT, amount_cents INTEGER NOT NULL, currency TEXT NOT NULL, receipt TEXT,
            trip TEXT, source TEXT, uploaded TEXT)""")
        if "trip_id" not in [r["name"] for r in c.execute("PRAGMA table_info(expenses)")]:
            c.execute("ALTER TABLE expenses ADD COLUMN trip_id INTEGER")
        # sync: every bill / trip / own list value gets a global id + last-change time (UTC); triggers keep mtime current on every change
        NOW = "strftime('%Y-%m-%dT%H:%M:%f','now')"
        for t in ("expenses", "trips", "lists"):
            cols = [r["name"] for r in c.execute(f"PRAGMA table_info({t})")]
            if t != "lists" and "uid" not in cols: c.execute(f"ALTER TABLE {t} ADD COLUMN uid TEXT")
            if t == "expenses" and "dev" not in cols: c.execute("ALTER TABLE expenses ADD COLUMN dev TEXT")   # device that created the bill
            if "mtime" not in cols: c.execute(f"ALTER TABLE {t} ADD COLUMN mtime TEXT")
            if t != "lists": c.execute(f"UPDATE {t} SET uid=lower(hex(randomblob(16))) WHERE uid IS NULL")
            c.execute(f"UPDATE {t} SET mtime={NOW} WHERE mtime IS NULL")
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS ix_e_uid ON expenses(uid)"); c.execute("CREATE UNIQUE INDEX IF NOT EXISTS ix_t_uid ON trips(uid)")
        c.execute("CREATE TABLE IF NOT EXISTS sync_dead(uid TEXT PRIMARY KEY, kind TEXT, mtime TEXT)")
        if "hash" not in [r["name"] for r in c.execute("PRAGMA table_info(attachments)")]:   # fingerprint of the file as it was added -> same-file check
            c.execute("ALTER TABLE attachments ADD COLUMN hash TEXT")
        c.executescript(f"""
        CREATE TRIGGER IF NOT EXISTS e_ins AFTER INSERT ON expenses WHEN NEW.uid IS NULL OR NEW.mtime IS NULL BEGIN
          UPDATE expenses SET uid=COALESCE(NEW.uid, lower(hex(randomblob(16)))), mtime=COALESCE(NEW.mtime, {NOW}) WHERE id=NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS e_upd AFTER UPDATE ON expenses WHEN NEW.mtime IS OLD.mtime BEGIN UPDATE expenses SET mtime={NOW} WHERE id=NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS a_ins AFTER INSERT ON attachments BEGIN UPDATE expenses SET mtime={NOW} WHERE id=NEW.expense_id; END;
        CREATE TRIGGER IF NOT EXISTS a_del AFTER DELETE ON attachments BEGIN UPDATE expenses SET mtime={NOW} WHERE id=OLD.expense_id; END;
        CREATE TRIGGER IF NOT EXISTS t_ins AFTER INSERT ON trips WHEN NEW.uid IS NULL OR NEW.mtime IS NULL BEGIN
          UPDATE trips SET uid=COALESCE(NEW.uid, lower(hex(randomblob(16)))), mtime=COALESCE(NEW.mtime, {NOW}) WHERE id=NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS t_upd AFTER UPDATE ON trips WHEN NEW.mtime IS OLD.mtime BEGIN UPDATE trips SET mtime={NOW} WHERE id=NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS t_del AFTER DELETE ON trips BEGIN INSERT OR REPLACE INTO sync_dead VALUES(OLD.uid,'trip',{NOW}); END;
        CREATE TRIGGER IF NOT EXISTS l_ins AFTER INSERT ON lists WHEN NEW.mtime IS NULL BEGIN UPDATE lists SET mtime={NOW} WHERE kind=NEW.kind AND value=NEW.value; END;
        CREATE TRIGGER IF NOT EXISTS l_del AFTER DELETE ON lists WHEN OLD.custom=1 BEGIN INSERT OR REPLACE INTO sync_dead VALUES('list|'||OLD.kind||'|'||OLD.value,'list',{NOW}); END;
        """)
        for k, vals in DEFAULT_LISTS.items():
            for v in vals: c.execute("INSERT OR IGNORE INTO lists(kind,value,custom) VALUES(?,?,0)", (k, v))
    # one backup per day
    if os.path.exists(DB):
        b = os.path.join(DATA, "backup", f"alpex_{dt.date.today():%Y%m%d}.db")
        if not os.path.exists(b): shutil.copy2(DB, b)


def get_set(k, default=None):
    with db() as c:
        r = c.execute("SELECT v FROM settings WHERE k=?", (k,)).fetchone()
    return json.loads(r["v"]) if r else default


def put_set(k, v, c=None):
    own = c is None; c = c or db()
    c.execute("INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)", (k, json.dumps(v)))
    if own: c.commit(); c.close()


def receipt_no(p, seq):
    return f"{p['id_prefix']}{p['id_sep']}{str(seq).zfill(int(p['id_digits']))}"


def max_seq(c):
    return c.execute("SELECT COALESCE(MAX(seq),0) m FROM expenses").fetchone()["m"]


def seq_block():
    """(start, end) of this device's receipt-number range when sync is on, else None. end = next device's start - 1 (None = open)."""
    s = get_set("sync") or {}
    if not s.get("device_id"): return None   # once a device has a range it keeps it, also while sync is switched off
    start = int(s.get("block_start") or 1)
    ends = [int(v["block_start"]) for k, v in (s.get("peers") or {}).items() if k != s.get("device_id") and int(v.get("block_start") or 0) > start]
    return start, (min(ends) - 1 if ends else None)


def next_seq(c, p):
    b = seq_block()
    if not b:   # bills imported from the phone keep the phone's numbers and do not push the PC's own numbering; used numbers are skipped
        n = max(int(p["id_next"]), c.execute("SELECT COALESCE(MAX(seq),0) m FROM expenses WHERE dev IS NOT 'phone'").fetchone()["m"] + 1)
        while c.execute("SELECT 1 FROM expenses WHERE seq=? OR upper(receipt_no)=upper(?)", (n, receipt_no(p, n))).fetchone(): n += 1   # typed 'gs-150' blocks GS-150 too
        return n
    start, end = b
    m = c.execute("SELECT MAX(seq) m FROM expenses WHERE seq>=? AND (? IS NULL OR seq<=?)", (start, end, end)).fetchone()["m"]
    n = m + 1 if m else start
    if end is not None and n > end:
        raise ValueError(f"This device's receipt numbers {start}–{end} are all used – give it a new start number in Settings → Sync")
    return n


# ---------------------------------------------------------------- files
def save_upload(data_url, name, rno, n):
    m = re.match(r"data:([^;]*);base64,(.*)$", data_url, re.S)
    if not m: raise ValueError(f"{name}: not a valid file")
    raw = base64.b64decode(m.group(2)); mime = m.group(1).lower()
    tag = f"{re.sub(r'[^A-Za-z0-9_-]', '_', rno)}_{n}_{uuid.uuid4().hex[:6]}"
    ext = os.path.splitext(name)[1].lower()
    if mime == "application/pdf" or ext == ".pdf":
        from pypdf import PdfReader
        try:
            if len(PdfReader(io.BytesIO(raw)).pages) == 0: raise ValueError
        except Exception:
            raise ValueError(f"{name}: PDF cannot be read")
        fn = tag + ".pdf"; open(os.path.join(REC, fn), "wb").write(raw)
        return fn, "pdf"
    from PIL import Image, ImageOps
    try:
        im = Image.open(io.BytesIO(raw)); im = ImageOps.exif_transpose(im)
    except Exception:
        raise ValueError(f"{name}: picture format not supported (use JPG/PNG; set the phone camera to 'Most compatible' instead of HEIC)")
    open(os.path.join(ORIG, tag + (ext or ".bin")), "wb").write(raw)  # keep original untouched
    if im.mode not in ("RGB", "L"):
        bg = Image.new("RGB", im.size, "white")
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA"); bg.paste(im, mask=im.split()[-1]); im = bg
        else:
            im = im.convert("RGB")
    im.thumbnail((2200, 2200)); fn = tag + ".jpg"
    im.save(os.path.join(REC, fn), "JPEG", quality=88)
    return fn, "image"


# ---------------------------------------------------------------- queries
def rows(frm=None, to=None, deleted=0, q=None, trip=None):
    sql = """SELECT e.*, t.code trip_code, t.site trip_site, t.start trip_start, t."end" trip_end
             FROM expenses e LEFT JOIN trips t ON t.id=e.trip_id WHERE e.deleted=?"""; a = [deleted]
    if frm: sql += " AND e.date>=?"; a.append(frm)
    if to: sql += " AND e.date<=?"; a.append(to)
    if trip == "none": sql += " AND e.trip_id IS NULL"
    elif trip: sql += " AND e.trip_id=?"; a.append(int(trip))
    if q:
        sql += " AND (e.receipt_no LIKE ? OR e.description LIKE ? OR e.remarks LIKE ? OR e.category LIKE ? OR e.country LIKE ? OR t.code LIKE ? OR t.site LIKE ?)"; a += [f"%{q}%"] * 7
    sql += " ORDER BY e.date, e.seq"
    with db() as c:
        out = [dict(r) for r in c.execute(sql, a)]
        for r in out:
            r["attachments"] = [dict(x) for x in c.execute("SELECT id,file,orig_name,kind FROM attachments WHERE expense_id=? ORDER BY pos,id", (r["id"],))]
    return out


def state():
    with db() as c:
        lists = {}
        for r in c.execute("SELECT kind,value,custom FROM lists ORDER BY custom, rowid"):
            lists.setdefault(r["kind"], []).append({"v": r["value"], "custom": r["custom"]})
        p = get_set("profile"); nxt = nseq = None
        if p:
            try: nseq = next_seq(c, p); nxt = receipt_no(p, nseq)
            except ValueError as e: nxt = "⚠ " + str(e)
    return {"profile": p, "lists": lists, "heads": HEADS, "countries": COUNTRIES,
            "currencies": {k: {"sym": v[0], "dec": v[1]} for k, v in CUR.items()},
            "learn": get_set("learn", {"desc_cat": DESC_CAT, "cat_head": CAT_HEAD, "desc_head": DESC_HEAD}),
            "last": get_set("last", {}), "next_receipt": nxt, "next_seq": nseq, "has_signature": bool(p and p.get("signature")),
            "trips": trips_list()}


# ---------------------------------------------------------------- trips (HQ -> site and back)
# open trip = end date not known yet: stored as "" and covers every day from its start (also across months) until an end date is set
TEND = """COALESCE(NULLIF("end",''),'9999-12-31')"""
TTEND = """COALESCE(NULLIF(t."end",''),'9999-12-31')"""


def trip_end_eff(e):   # last day a trip covers (open = no limit)
    return e or "9999-12-31"


def trip_days(start, end):   # leave day and return day both count; open trip = up to today
    if not start: return None
    e = dt.date.fromisoformat(end) if end else max(dt.date.today(), dt.date.fromisoformat(start))
    return (e - dt.date.fromisoformat(start)).days + 1


def trips_list():
    with db() as c:
        return [dict(r) for r in c.execute('SELECT id,code,site,start,"end",purpose FROM trips ORDER BY start DESC, id DESC')]


def trip_for_date(c, d):
    r = c.execute(f'SELECT id FROM trips WHERE start<=? AND {TEND}>=?', (d, d)).fetchone()
    return r["id"] if r else None


def save_trip(body, tid=None):
    site = (body.get("site") or "").strip().upper()
    if not site: raise ValueError("Site / destination is missing")
    try:
        s = dt.date.fromisoformat(body.get("start") or "")
    except ValueError:
        raise ValueError("Trip start date is needed")
    try:
        e = dt.date.fromisoformat(body["end"]) if body.get("end") else None   # None = trip still running, end date not known yet
    except ValueError:
        raise ValueError("Trip end date is not a valid date")
    if e and e < s: raise ValueError("Trip end date is before the start date")
    es, ee = (e.isoformat() if e else ""), trip_end_eff(e.isoformat() if e else "")
    purpose = (body.get("purpose") or "").strip()
    with LOCK, db() as c:
        ov = c.execute(f'SELECT id,code,site,start,"end" FROM trips WHERE start<=? AND {TEND}>=? AND id IS NOT ? ORDER BY start', (ee, s.isoformat(), tid)).fetchone()
        if ov and not ov["end"] and ov["start"] < s.isoformat():
            # an open trip is still running: it ends the day before this trip starts (only when the user agreed)
            if not body.get("close_open"):
                raise ValueError(f"OPEN_TRIP|Trip {ov['code']} ({ov['site']}) is still open since {dmy(ov['start'])}. Close it on {dmy((s - dt.timedelta(days=1)).isoformat())} (the day before this trip)?")
            ce = (s - dt.timedelta(days=1)).isoformat()
            c.execute('UPDATE trips SET "end"=? WHERE id=?', (ce, ov["id"]))
            c.execute("UPDATE expenses SET trip_id=NULL WHERE trip_id=? AND date>?", (ov["id"], ce))
            ov = c.execute(f'SELECT id,code,site,start,"end" FROM trips WHERE start<=? AND {TEND}>=? AND id IS NOT ? ORDER BY start', (ee, s.isoformat(), tid)).fetchone()
        if ov: raise ValueError(f"Dates overlap with trip {ov['code']} ({dmy(ov['start'])} to {dmy(ov['end']) if ov['end'] else 'open'}) – one day can belong to one trip only")
        old = c.execute("SELECT code,start FROM trips WHERE id=?", (tid,)).fetchone() if tid else None
        if tid and not old: raise ValueError("Trip not found")
        if old and old["start"][:7] == s.isoformat()[:7]:
            code = old["code"]
        else:  # code = T-yymm-n : n-th trip starting in that month (never reused)
            pre = f"T-{s:%y%m}-"
            ns = [int(r["code"][len(pre):]) for r in c.execute("SELECT code FROM trips WHERE code LIKE ?", (pre + "%",))]
            code = pre + str(max(ns, default=0) + 1)
        if tid:
            c.execute('UPDATE trips SET code=?,site=?,start=?,"end"=?,purpose=? WHERE id=?', (code, site, s.isoformat(), es, purpose, tid))
        else:
            tid = c.execute('INSERT INTO trips(code,site,start,"end",purpose,created) VALUES(?,?,?,?,?,?)',
                            (code, site, s.isoformat(), es, purpose, dt.datetime.now().isoformat(timespec="seconds"))).lastrowid
        # dates changed: this trip's bills that are now outside its dates leave it (and join a trip that covers their date, if any)
        out_ = 0
        if old:
            out_ = c.execute(f"""UPDATE expenses SET trip_id=(SELECT t.id FROM trips t WHERE t.id<>? AND t.start<=expenses.date AND {TTEND}>=expenses.date)
                                WHERE trip_id=? AND (date<? OR date>?)""", (tid, tid, s.isoformat(), ee)).rowcount
        # bills inside the trip dates that have no trip yet join this trip (bills already in another trip are never moved)
        n = c.execute("UPDATE expenses SET trip_id=? WHERE trip_id IS NULL AND deleted=0 AND date>=? AND date<=?", (tid, s.isoformat(), ee)).rowcount
        c.execute("INSERT OR IGNORE INTO lists(kind,value,custom) VALUES('site',?,1)", (site,))
    return {"id": tid, "code": code, "attached": n, "detached": out_}


def delete_trip(tid):
    with LOCK, db() as c:
        n = c.execute("UPDATE expenses SET trip_id=NULL WHERE trip_id=?", (tid,)).rowcount
        c.execute("DELETE FROM trips WHERE id=?", (tid,))
    return {"ok": True, "detached": n}


def validate_expense(e):
    out = {}
    try:
        dt.date.fromisoformat(e.get("date", ""))
    except ValueError:
        raise ValueError("Date is missing or wrong")
    out["date"] = e["date"]
    for k in ("description", "category", "person", "head", "country", "currency", "payment"):
        out[k] = (e.get(k) or "").strip()
    if not out["description"]: raise ValueError("Description is missing")
    if out["head"] not in HEADS: raise ValueError("Expense column is missing")
    if out["currency"] not in CUR: raise ValueError("Currency is missing")
    out["amount_cents"] = to_cents(e.get("amount"), out["currency"])
    out["remarks"] = (e.get("remarks") or "").strip()
    out["trip"] = e.get("trip_id", "auto")
    return out


def resolve_trip(c, e):
    t = e["trip"]
    if t in (None, "", "none", 0): return None
    if t == "auto": return trip_for_date(c, e["date"])
    if not c.execute("SELECT 1 FROM trips WHERE id=?", (int(t),)).fetchone(): raise ValueError("Trip not found")
    return int(t)


def learn_and_remember(c, e):
    L = get_set("learn", {"desc_cat": DESC_CAT, "cat_head": CAT_HEAD, "desc_head": DESC_HEAD})
    if e["category"]: L["desc_cat"][e["description"]] = e["category"]; L["cat_head"][e["category"]] = e["head"]
    put_set("learn", L, c)
    put_set("last", {"date": e["date"], "country": e["country"], "currency": e["currency"], "person": e["person"], "payment": e["payment"]}, c)
    for kind, key in (("description", "description"), ("category", "category"), ("person", "person"), ("payment", "payment")):
        if e[key]: c.execute("INSERT OR IGNORE INTO lists(kind,value,custom) VALUES(?,?,1)", (kind, e[key]))


def file_hash(data_url):
    return hashlib.sha1(base64.b64decode(data_url.split(",", 1)[-1])).hexdigest()

def fill_hashes(c):
    """fingerprint for files saved before the same-file check existed (original upload if kept, else the stored file)"""
    todo = c.execute("SELECT id,file FROM attachments WHERE hash IS NULL").fetchall()
    if not todo: return
    orig = {os.path.splitext(f)[0]: f for f in (os.listdir(ORIG) if os.path.isdir(ORIG) else [])}
    for a in todo:
        o = orig.get(os.path.splitext(a["file"])[0])
        fp = os.path.join(ORIG, o) if o else os.path.join(REC, a["file"])
        if os.path.exists(fp): c.execute("UPDATE attachments SET hash=? WHERE id=?", (hashlib.sha1(open(fp, "rb").read()).hexdigest(), a["id"]))

def file_dups(c, h, skip_eid=None):
    """saved bills that already have this exact file"""
    fill_hashes(c)
    return [dict(r) for r in c.execute("""SELECT DISTINCT e.receipt_no, e.date, e.description, e.amount_cents, e.currency, e.deleted FROM attachments a
                                          JOIN expenses e ON e.id=a.expense_id WHERE a.hash=? AND e.id IS NOT ?""", (h, skip_eid))]

def add_files(c, eid, rno, files, start=0):
    for i, f in enumerate(files or []):
        fn, kind = save_upload(f["data"], f.get("name", "file"), re.sub(r"[^A-Za-z0-9_-]", "_", rno), start + i + 1)
        c.execute("INSERT INTO attachments(expense_id,file,orig_name,kind,pos,hash) VALUES(?,?,?,?,?,?)", (eid, fn, f.get("name"), kind, start + i, file_hash(f["data"])))


def own_rno(c, body, eid=None):
    """receipt number typed by the user ('' = automatic). Refused if ANY other bill (deleted too) already has it."""
    if (get_set("profile") or {}).get("rno_mode") == "auto": return ""   # setting "Automatic only": typed numbers are not used
    rno = re.sub(r"\s+", " ", str(body.get("receipt_no") or "")).strip()[:40]
    if rno:
        o = c.execute("SELECT receipt_no,date,description FROM expenses WHERE upper(receipt_no)=upper(?) AND id IS NOT ?", (rno, eid)).fetchone()
        if o: raise ValueError(f"Receipt number {rno} is already used by another bill ({o['receipt_no']}, {dmy(o['date'])}, {o['description']}). Every bill needs its own number.")
    return rno

def create_expense(body):
    e = validate_expense(body)
    with LOCK, db() as c:
        p = get_set("profile")
        if not p: raise ValueError("Register first")
        own = own_rno(c, body)
        if own:   # typed number: own sort slot below 0, so the automatic numbers keep counting without gaps
            seq = min(0, c.execute("SELECT COALESCE(MIN(seq),0) m FROM expenses").fetchone()["m"]) - 1; rno = own
        else: seq = next_seq(c, p); rno = receipt_no(p, seq)
        now = dt.datetime.now().isoformat(timespec="seconds")
        cur = c.execute("""INSERT INTO expenses(seq,receipt_no,date,description,category,person,head,country,currency,amount_cents,payment,remarks,created,updated,trip_id)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", (seq, rno, e["date"], e["description"], e["category"], e["person"], e["head"],
                                                                   e["country"], e["currency"], e["amount_cents"], e["payment"], e["remarks"], now, now,
                                                                   resolve_trip(c, e)))
        eid = cur.lastrowid
        sy = get_set("sync") or {}
        if sy.get("device_id"): c.execute("UPDATE expenses SET dev=? WHERE id=?", (sy["device_id"], eid))
        add_files(c, eid, rno, body.get("files"))
        if not own: p["id_next"] = seq + 1; put_set("profile", p, c)
        learn_and_remember(c, e)
    return {"id": eid, "receipt_no": rno}


def update_expense(eid, body):
    e = validate_expense(body)
    with LOCK, db() as c:
        r = c.execute("SELECT receipt_no FROM expenses WHERE id=?", (eid,)).fetchone()
        if not r: raise ValueError("Bill not found")
        own = own_rno(c, body, eid)   # empty = keep the current number
        if own and own != r["receipt_no"]:
            c.execute("UPDATE expenses SET receipt_no=? WHERE id=?", (own, eid)); r = {"receipt_no": own}
        c.execute("""UPDATE expenses SET date=?,description=?,category=?,person=?,head=?,country=?,currency=?,amount_cents=?,payment=?,remarks=?,updated=?,trip_id=?
                     WHERE id=?""", (e["date"], e["description"], e["category"], e["person"], e["head"], e["country"], e["currency"],
                                     e["amount_cents"], e["payment"], e["remarks"], dt.datetime.now().isoformat(timespec="seconds"), resolve_trip(c, e), eid))
        for aid in body.get("remove_attachments", []):
            c.execute("DELETE FROM attachments WHERE id=? AND expense_id=?", (aid, eid))  # file kept on disk (audit)
        n = c.execute("SELECT COUNT(*) n FROM attachments WHERE expense_id=?", (eid,)).fetchone()["n"]
        add_files(c, eid, r["receipt_no"], body.get("files"), n)
        learn_and_remember(c, e)
    return {"id": eid, "receipt_no": r["receipt_no"]}


# ---------------------------------------------------------------- report data
def report_data(q):
    frm, to = q.get("from") or None, q.get("to") or None
    data = rows(frm, to, trip=q.get("trip") or None)
    p = get_set("profile")
    home = p.get("home_currency", "INR")
    rates = {}
    for k, v in (q.get("rates") or {}).items():
        try:
            d = Decimal(str(v))
            if d > 0: rates[k] = d
        except InvalidOperation:
            pass
    curs = sorted({r["currency"] for r in data}, key=lambda c: (c != home, c))
    conv = bool(rates) and all(c == home or c in rates for c in curs) and any(c != home for c in curs)
    for r in data:
        r["conv_cents"] = int((Decimal(r["amount_cents"]) * (Decimal(1) if r["currency"] == home else rates.get(r["currency"], Decimal(0)))).to_integral_value(ROUND_HALF_UP)) if conv else None
    if not frm and data: frm = data[0]["date"]
    if not to and data: to = data[-1]["date"]
    # trip groups in date order; bills without a trip go last as "No trip"
    groups = {}
    for r in data:
        k = r["trip_id"] or 0
        g = groups.setdefault(k, {"code": r["trip_code"] or "No trip", "site": r["trip_site"] or "HQ / local (no trip)",
                                  "start": r["trip_start"], "end": r["trip_end"], "rows": []})
        g["rows"].append(r)
    trips = sorted(groups.values(), key=lambda g: (g["start"] is None, g["start"] or "", g["code"]))
    tsel = trips[0]["code"] if q.get("trip") and trips else None
    return {"rows": data, "p": p, "home": home, "rates": rates, "curs": curs, "conv": conv, "from": frm, "to": to, "trips": trips, "tsel": tsel,
            "trip_page": False,   # trip-wise summary (PDF page + Excel Trips sheet) not wanted in the export (user, 19 Dec 2026)
            "purpose": q.get("purpose") or p.get("purpose", ""), "subdate": q.get("subdate") or dt.date.today().isoformat()}


def dmy(s):
    return dt.date.fromisoformat(s).strftime("%d-%b-%y") if s else ""


def out_name(R, ext):
    nm = re.sub(r"[^A-Za-z0-9]+", "_", R["p"]["name"]).strip("_")
    if R.get("tsel"): return f"Expenses_{nm}_{R['tsel']}_{R['from']}_to_{R['to']}.{ext}"
    return f"Expenses_{nm}_{R['from'] or 'all'}_to_{R['to'] or 'all'}.{ext}"


# ---------------------------------------------------------------- PDF
def emp_name(p):
    """Title + name as on the reports. A profile saved before the Title field existed has no title -> "Mr." (same default as registration
    and the iPhone app); a title deliberately set to empty stays empty."""
    t = p.get("title"); t = "Mr." if t is None else t
    return f"{t} {p['name']}".strip()


def shown_name(a):
    """file name as the user knows it (a PDF imported from the phone is stored as phone_<hash>__<original name>)"""
    n = a["orig_name"] or a["file"]; m = re.match(r"phone_[0-9a-f]{16}__(.+)$", n)
    return m.group(1) if m else n


def stamp(label, page):
    """receipt number (e.g. 'GS-131') at the top of an attached PDF page (white box so it is readable on any page)"""
    from reportlab.pdfgen import canvas
    wd, ht = float(page.mediabox.width), float(page.mediabox.height)
    b = io.BytesIO(); c = canvas.Canvas(b, pagesize=(wd, ht)); c.setFont("Helvetica-Bold", 11)
    tw = c.stringWidth(label, "Helvetica-Bold", 11)
    c.setFillColorRGB(1, 1, 1); c.setStrokeColorRGB(0, 0, 0); c.rect(wd - tw - 22, ht - 26, tw + 14, 18, fill=1)
    c.setFillColorRGB(0, 0, 0); c.drawString(wd - tw - 15, ht - 21, label); c.save()
    from pypdf import PdfReader
    return PdfReader(io.BytesIO(b.getvalue())).pages[0]

def make_pdf(R):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, A3, landscape
    from reportlab.lib.units import mm
    from reportlab.platypus.tables import LongTable   # same look as Table, fast page-splitting for thousands of bills
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Table, TableStyle, Spacer, Image as RLImage,
                                    KeepTogether, NextPageTemplate, PageBreak, CondPageBreak, Flowable)
    from xml.sax.saxutils import escape as esc_x
    fd = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts")
    pdfmetrics.registerFont(TTFont("Ar", os.path.join(fd, "arial.ttf"))); pdfmetrics.registerFont(TTFont("ArB", os.path.join(fd, "arialbd.ttf")))
    p, data = R["p"], R["rows"]
    # ---- summary page: same layout as the company expense sheet (all 14 columns, empty ones shown)
    st = lambda size, bold=False, al=0: ParagraphStyle("s", fontName="ArB" if bold else "Ar", fontSize=size, leading=size * 1.2, alignment=al)
    s7, s7b, s7r, s7c, s7bc = st(7), st(7, True), st(7, False, 2), st(7, False, 1), st(7, True, 1)
    s7br = st(7, True, 2)
    page = landscape(A3); PW, PH = page; usable = PW / mm - 20
    widths = [9, 16, None, 24, 14, 16] + [17] * len(HEADS) + [20] + ([21] if R["conv"] else [])
    widths[2] = usable - sum(w for w in widths if w)
    emp = emp_name(p)
    dash = lambda cur: f"{CUR.get(cur, (cur, 2))[0]} -"

    def on_summary(c, d):
        c.saveState()
        c.drawImage(os.path.join(STATIC, "logo.png"), PW - 10 * mm - 60 * mm, PH - 22 * mm, 60 * mm, 12 * mm, mask="auto")
        c.setFont("ArB", 12); c.drawCentredString(PW / 2, PH - 11 * mm, p.get("company", ""))
        c.setFont("Ar", 9); c.drawCentredString(PW / 2, PH - 16 * mm, p.get("company_address", ""))
        c.restoreState()

    def on_rec(c, d): pass

    buf = io.BytesIO()
    doc = BaseDocTemplate(buf, pagesize=page, title=f"Expense report {p['name']}", author=p["name"], creator="Alpex")
    doc.addPageTemplates([
        PageTemplate("sum", [Frame(10 * mm, 10 * mm, PW - 20 * mm, PH - 30 * mm, id="f1")], onPage=on_summary, pagesize=page),
        PageTemplate("rec", [Frame(15 * mm, 14 * mm, A4[0] - 30 * mm, A4[1] - 26 * mm, id="f2")], onPage=on_rec, pagesize=A4)])
    E = []
    # header block: left = submission / purpose / name / period, right = currency / rate
    cur_txt = R["home"] if R["conv"] else " / ".join(R["curs"] or [R["home"]])
    rate_txt = ", ".join(f"1 {k} = {v}" for k, v in R["rates"].items() if k in R["curs"]) if R["conv"] else "1.00"
    left = Table([["Date of submission", dmy(R["subdate"])], ["Purpose", Paragraph(esc_x(R["purpose"] or ""), s7)],
                  ["Name of Employee :", emp], ["Period of expense :", f"{dmy(R['from']).replace('-', '-')} to {dmy(R['to'])}"]],
                 colWidths=[32 * mm, 75 * mm])
    left.setStyle(TableStyle([("FONT", (0, 0), (-1, -1), "Ar", 8), ("FONT", (0, 0), (0, -1), "ArB", 8),
                              ("BOX", (0, 0), (-1, -1), 0.5, colors.black), ("INNERGRID", (0, 0), (-1, -1), 0.3, colors.grey),
                              ("VALIGN", (0, 0), (-1, -1), "MIDDLE")]))
    right = Table([["Currency", "Rate"], [cur_txt, Paragraph(rate_txt, s7c)]], colWidths=[28 * mm, 38 * mm])
    right.setStyle(TableStyle([("FONT", (0, 0), (-1, -1), "Ar", 8), ("FONT", (0, 0), (-1, 0), "ArB", 8), ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                               ("BOX", (0, 0), (-1, -1), 0.5, colors.black), ("INNERGRID", (0, 0), (-1, -1), 0.3, colors.grey),
                               ("VALIGN", (0, 0), (-1, -1), "MIDDLE")]))
    top = Table([[left, "", right]], colWidths=[110 * mm, (usable - 180) * mm, 70 * mm], hAlign="LEFT")
    top.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "BOTTOM"), ("LEFTPADDING", (0, 0), (-1, -1), 0)]))
    E += [top, Spacer(1, 4 * mm)]
    # main table: 2 header rows ("Conveyance & Local travel" spans the first 4 expense columns)
    H = lambda x: Paragraph(x, s7bc)
    info_cols = ["Sr No", "Date [dd/mm/yy]", "Full Description of expense made", "Identifier", "Person", "Receipt No."]
    h0 = [H(x) for x in info_cols] + [H("Conveyance & Local travel"), "", "", ""] + [H(h) for h in HEADS[CONVEYANCE:]] + [H("Total")]
    h1 = [""] * len(info_cols) + [H(h) for h in HEADS[:CONVEYANCE]] + [""] * (len(HEADS) - CONVEYANCE) + [""]
    if R["conv"]: h0.append(H(f"Total ({R['home']})")); h1.append("")
    body = [h0, h1]; hc0 = len(info_cols); tc = hc0 + len(HEADS)
    for i, r in enumerate(data, 1):
        row = [str(i), dmy(r["date"]), Paragraph(esc_x(r["description"]), s7), Paragraph(esc_x(r["category"] or ""), s7), Paragraph(esc_x(r["person"] or ""), s7), r["receipt_no"]]
        row += [Paragraph(fmt(r["amount_cents"], r["currency"]), s7r) if r["head"] == h else "" for h in HEADS]
        row += [Paragraph(fmt(r["amount_cents"], r["currency"]), s7r)]
        if R["conv"]: row += [Paragraph(fmt(r["conv_cents"], R["home"]), s7r)]
        body.append(row)
    tot_start = len(body)
    single = len(R["curs"]) <= 1
    for cur in (R["curs"] or [R["home"]]):
        sub = [r for r in data if r["currency"] == cur]
        row = ["", Paragraph("TOTAL" if single else f"TOTAL {cur}", s7b), "", "", "", ""]
        for h in HEADS:
            v = sum(r["amount_cents"] for r in sub if r["head"] == h)
            row.append(Paragraph(fmt(v, cur) if v else dash(cur), s7br))
        row.append(Paragraph(fmt(sum(r["amount_cents"] for r in sub), cur), s7br))
        if R["conv"]: row.append(Paragraph(fmt(sum(r["conv_cents"] for r in sub), R["home"]), s7br))
        body.append(row)
    if R["conv"] and not single:
        row = ["", Paragraph(f"GRAND TOTAL ({R['home']})", s7b)] + [""] * (tc - 1)
        row += [Paragraph(fmt(sum(r["conv_cents"] for r in data), R["home"]), s7br)]
        body.append(row)
    t = LongTable(body, colWidths=[w * mm for w in widths], repeatRows=2)
    ts = [("FONT", (0, 0), (-1, -1), "Ar", 7), ("GRID", (0, 0), (-1, -1), 0.4, colors.black),
          ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("ALIGN", (0, 2), (1, -1), "CENTER"), ("ALIGN", (5, 2), (5, -1), "CENTER"),
          ("LEFTPADDING", (0, 0), (-1, -1), 2), ("RIGHTPADDING", (0, 0), (-1, -1), 2),
          ("SPAN", (hc0, 0), (hc0 + CONVEYANCE - 1, 0)), ("BACKGROUND", (0, 0), (-1, 1), colors.HexColor("#F2F2F2"))]
    for c_ in list(range(hc0)) + list(range(hc0 + CONVEYANCE, len(h0))):
        ts.append(("SPAN", (c_, 0), (c_, 1)))
    ts += [("FONT", (0, tot_start), (-1, -1), "ArB", 7), ("LINEABOVE", (0, tot_start), (-1, tot_start), 1, colors.black),
           ] + [("SPAN", (1, rr_), (5, rr_)) for rr_ in range(tot_start, len(body))]
    t.setStyle(TableStyle(ts)); E += [t, Spacer(1, 10 * mm)]
    # signatures (employee left, supervisor right)
    sig = os.path.join(DATA, p["signature"]) if p.get("signature") else None
    simg = RLImage(sig, width=45 * mm, height=16 * mm, kind="proportional") if sig and os.path.exists(sig) else Spacer(1, 16 * mm)
    st_ = Table([["Signature of Employee", "", "Signature of Supervisor"], [simg, "", ""], [emp, "", p.get("supervisor", "")]],
                colWidths=[80 * mm, (usable - 160) * mm, 80 * mm], hAlign="LEFT")
    st_.setStyle(TableStyle([("FONT", (0, 0), (-1, -1), "Ar", 9), ("FONT", (0, 0), (-1, 0), "ArB", 9), ("FONT", (0, 2), (-1, 2), "ArB", 9),
                             ("VALIGN", (0, 0), (-1, -1), "BOTTOM")]))
    E.append(KeepTogether(st_))
    # trip-wise summary page (same columns as the expense sheet, one row per trip and currency)
    if R["trip_page"]:
        E += [PageBreak(), Paragraph("TRIP-WISE SUMMARY", ParagraphStyle("tt", fontName="ArB", fontSize=12, leading=15)),
              Paragraph(f"{esc_x(emp)} · Period {dmy(R['from'])} to {dmy(R['to'])} · {len(R['trips'])} group(s), {len(data)} bills", st(8)), Spacer(1, 4 * mm)]
        tinfo = ["Trip No.", "Site / destination", "From", "To", "Days", "Bills"]
        tw = [18, None, 16, 16, 10, 10] + [17] * len(HEADS) + [20] + ([21] if R["conv"] else [])
        tw[1] = usable - sum(w for w in tw if w)
        g0 = [H(x) for x in tinfo] + h0[len(info_cols):]
        tb = [g0, h1]; spans = []
        for g in R["trips"]:
            gc = [c_ for c_ in R["curs"] if any(r["currency"] == c_ for r in g["rows"])]
            r_first = len(tb)
            days = str(trip_days(g["start"], g["end"])) if g["start"] else ""
            for k, cur in enumerate(gc):
                sub = [r for r in g["rows"] if r["currency"] == cur]
                row = ([g["code"], Paragraph(esc_x(g["site"]) + ("" if len(gc) == 1 else f"  ({cur})"), s7), dmy(g["start"]), (dmy(g["end"]) if g["end"] or not g["start"] else "open"), days, str(len(g["rows"]))]
                       if k == 0 else ["", Paragraph(f"({cur})", s7), "", "", "", ""])
                for h in HEADS:
                    v = sum(r["amount_cents"] for r in sub if r["head"] == h)
                    row.append(Paragraph(fmt(v, cur), s7r) if v else "")
                row.append(Paragraph(fmt(sum(r["amount_cents"] for r in sub), cur), s7br))
                if R["conv"]: row.append(Paragraph(fmt(sum(r["conv_cents"] for r in sub), R["home"]), s7br))
                tb.append(row)
            if len(gc) > 1:
                last_cur = len(tb) - 1
                if R["conv"]:  # trip total in home currency
                    tb.append(["", Paragraph(f"Trip total ({R['home']})", s7b), "", "", "", ""] + [""] * (len(HEADS) + 1) +
                              [Paragraph(fmt(sum(r["conv_cents"] for r in g["rows"]), R["home"]), s7br)])
                spans.append(("SPAN", (0, r_first), (0, len(tb) - 1)))
                for c_ in (2, 3, 4, 5): spans.append(("SPAN", (c_, r_first), (c_, last_cur)))
        t_tot = len(tb)
        for cur in (R["curs"] or [R["home"]]):  # must equal the TOTAL rows of the expense sheet
            sub = [r for r in data if r["currency"] == cur]
            row = [Paragraph("TOTAL" if single else f"TOTAL {cur}", s7b), "", "", "", "", ""]
            for h in HEADS:
                v = sum(r["amount_cents"] for r in sub if r["head"] == h)
                row.append(Paragraph(fmt(v, cur) if v else dash(cur), s7br))
            row.append(Paragraph(fmt(sum(r["amount_cents"] for r in sub), cur), s7br))
            if R["conv"]: row.append(Paragraph(fmt(sum(r["conv_cents"] for r in sub), R["home"]), s7br))
            tb.append(row)
        if R["conv"] and not single:
            tb.append([Paragraph(f"GRAND TOTAL ({R['home']})", s7b)] + [""] * (len(g0) - 2) + [Paragraph(fmt(sum(r["conv_cents"] for r in data), R["home"]), s7br)])
        tt = LongTable(tb, colWidths=[w * mm for w in tw], repeatRows=2)
        tts = [("FONT", (0, 0), (-1, -1), "Ar", 7), ("GRID", (0, 0), (-1, -1), 0.4, colors.black), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
               ("ALIGN", (0, 2), (0, -1), "CENTER"), ("ALIGN", (2, 2), (5, -1), "CENTER"),
               ("LEFTPADDING", (0, 0), (-1, -1), 2), ("RIGHTPADDING", (0, 0), (-1, -1), 2),
               ("SPAN", (6, 0), (6 + CONVEYANCE - 1, 0)), ("BACKGROUND", (0, 0), (-1, 1), colors.HexColor("#F2F2F2")),
               ("FONT", (0, t_tot), (-1, -1), "ArB", 7), ("LINEABOVE", (0, t_tot), (-1, t_tot), 1, colors.black)]
        for c_ in list(range(6)) + list(range(6 + CONVEYANCE, len(g0))): tts.append(("SPAN", (c_, 0), (c_, 1)))
        tts += [("SPAN", (0, rr_), (5, rr_)) for rr_ in range(t_tot, len(tb))] + spans
        tt.setStyle(TableStyle(tts)); E.append(tt)
    # receipts
    class Mark(Flowable):
        def __init__(s, key): super().__init__(); s.key = key; s.width = s.height = 0
        def draw(s): marks.append((s.key, s.canv.getPageNumber()))
    marks, pdf_atts = [], {}
    if any(r["attachments"] for r in data):
        E += [NextPageTemplate("rec"), PageBreak()]
        hs = ParagraphStyle("rh", fontName="ArB", fontSize=12, leading=15); ds = st(8.5)
        maxw = A4[0] - 30 * mm
        for r in data:
            if not r["attachments"]: continue
            if E and not isinstance(E[-1], PageBreak): E.append(CondPageBreak(60 * mm))   # receipt no never alone at a page bottom
            head = [Paragraph(esc_x(r["receipt_no"]), hs)]
            if r["remarks"]: head.append(Paragraph(f"Remarks: {esc_x(r['remarks'])}", ds))
            head.append(Spacer(1, 2 * mm))
            first = True
            for a in r["attachments"]:
                fp = os.path.join(REC, a["file"])
                if not os.path.exists(fp): continue
                if a["kind"] == "pdf":   # its pages are put right after this page, stamped with the receipt no -> new page after it
                    key = f"{r['id']}_{a['id']}"; pdf_atts[key] = (fp, r["receipt_no"])
                    blk = [Paragraph(f"PDF attachment: {esc_x(shown_name(a))} (pages follow)", ds), Mark(key)]
                    E.append(KeepTogether((head if first else []) + blk)); E.append(PageBreak()); first = False
                    continue
                else:
                    from PIL import Image as PI
                    w, h = PI.open(fp).size
                    maxh = (235 if h / w > 2.2 else 104) * mm  # 2 normal receipts per page, long strips get a full page
                    sc = min(maxw / w, maxh / h)
                    blk = [RLImage(fp, width=w * sc, height=h * sc), Spacer(1, 4 * mm)]
                E.append(KeepTogether((head if first else []) + blk)); first = False
    doc.build(E)
    out = buf.getvalue()
    from pypdf import PdfReader, PdfWriter
    base = PdfReader(io.BytesIO(out)); w = PdfWriter(); after = {}
    for key, pg in marks: after.setdefault(pg, []).append(pdf_atts[key])
    for i, pg in enumerate(base.pages, 1):
        w.add_page(pg)
        for fp, label in after.get(i, []):
            for ap in PdfReader(fp).pages: w.add_page(ap).merge_page(stamp(label, ap))
    w.add_metadata({"/Title": f"Expense report {p['name']}", "/Author": p["name"]})
    # machine-readable copy of the bills -> exact re-import in Alpex "Team analysis"
    w.add_attachment(DATA_NAME, json.dumps(export_payload(R), ensure_ascii=False).encode("utf-8"))
    b2 = io.BytesIO(); w.write(b2); return b2.getvalue()


# ---------------------------------------------------------------- Excel
def make_xlsx(R):
    from openpyxl import Workbook
    from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
    from openpyxl.utils import get_column_letter as L
    from openpyxl.drawing.image import Image as XImg
    from openpyxl.worksheet.datavalidation import DataValidation
    p, data, home = R["p"], R["rows"], R["home"]
    wb = Workbook(); ws = wb.active; ws.title = "Expense Report"
    F = lambda sz=10, b=False, col="000000": Font(name="Arial", size=sz, bold=b, color=col)
    thin = Side(style="thin", color="999999"); BOX = Border(left=thin, right=thin, top=thin, bottom=thin)
    DARK = PatternFill("solid", fgColor="262626"); GREY = PatternFill("solid", fgColor="F2F2F2"); TOT = PatternFill("solid", fgColor="E8E8E8")
    DASH = PatternFill("solid", fgColor="FFF4D6")
    # same column order as the company sheet; Alpex extras (currency, country, payment, remarks) come after Total
    C = ["Sr No", "Date [dd/mm/yy]", "Full Description of expense made", "Identifier", "Person", "Receipt No."]
    hc0 = len(C) + 1                                    # first head column
    tcol = hc0 + len(HEADS)                             # Total (bill currency)
    ccol = tcol + 1 if R["conv"] else None              # Total converted
    curcol = (ccol or tcol) + 1; cntcol = curcol + 1; paycol = cntcol + 1
    rcol = paycol + 1                                   # Remarks
    tripcol = rcol + 1                                  # Trip No.
    last = tripcol
    widths = {1: 6, 2: 11, 3: 36, 4: 16, 5: 10, 6: 11, tcol: 14, curcol: 9, cntcol: 12, paycol: 13, rcol: 40, tripcol: 12}
    if ccol: widths[ccol] = 16
    emp = emp_name(p)
    for c in range(1, last + 1): ws.column_dimensions[L(c)].width = widths.get(c, 13)
    # header
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=last - 3)
    ws["A1"] = p.get("company", ""); ws["A1"].font = F(14, True)
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=last - 3)
    ws["A2"] = p.get("company_address", ""); ws["A2"].font = F(9)
    try:
        lg = XImg(os.path.join(STATIC, "logo.png")); lg.width, lg.height = 200, 40; ws.add_image(lg, f"{L(last - 1)}1")
    except Exception:
        pass
    info = [("Date of submission", dt.date.fromisoformat(R["subdate"])), ("Purpose", R["purpose"]), ("Name of Employee :", emp),
            ("Period of expense :", f"{dmy(R['from'])} to {dmy(R['to'])}")]
    for i, (k, v) in enumerate(info, 4):
        ws.cell(i, 1, k).font = F(10, True); ws.merge_cells(start_row=i, start_column=1, end_row=i, end_column=2)
        c = ws.cell(i, 3, v); c.font = F(10); c.alignment = Alignment(horizontal="left")
        if isinstance(v, dt.date): c.number_format = "DD-MMM-YY"
        for cc in (1, 2, 3): ws.cell(i, cc).border = BOX
    cur_txt = home if R["conv"] else " / ".join(R["curs"] or [home])
    rate_txt = ", ".join(f"1 {k} = {v}" for k, v in R["rates"].items() if k in R["curs"]) if R["conv"] else "1.00"
    for (rr, cc, v, b) in ((4, tcol - 2, "Currency", True), (4, tcol - 1, "Rate", True), (5, tcol - 2, cur_txt, False), (5, tcol - 1, rate_txt, False)):
        c = ws.cell(rr, cc, v); c.font = F(10, b); c.border = BOX; c.alignment = Alignment(horizontal="center", wrap_text=True)
    # table rows layout
    n = len(data); curs = R["curs"] or [home]
    dash_top = 11
    hdr_row = dash_top + 3 + len(curs) + (1 if R["conv"] else 0) + 2
    first = hdr_row + 2; lastr = first + max(n, 1) - 1
    rng = lambda col: f"${L(col)}${first}:${L(col)}${lastr}"
    # dashboard (top): editable From / To drives every figure
    ws.cell(dash_top, 1, "DASHBOARD").font = F(12, True)
    ws.cell(dash_top, 3, "Change From / To to recalculate").font = F(8, False, "777777")
    ws.cell(dash_top + 1, 1, "From").font = F(10, True); ws.cell(dash_top + 2, 1, "To").font = F(10, True)
    fc, tc = ws.cell(dash_top + 1, 2, dt.date.fromisoformat(R["from"]) if R["from"] else None), ws.cell(dash_top + 2, 2, dt.date.fromisoformat(R["to"]) if R["to"] else None)
    for c in (fc, tc): c.number_format = "DD-MMM-YY"; c.fill = DASH; c.font = F(10, True); c.border = BOX
    FROM, TO = f"$B${dash_top + 1}", f"$B${dash_top + 2}"
    dcrit = f'{rng(2)},">="&{FROM},{rng(2)},"<="&{TO}'
    ws.cell(dash_top + 1, 3, "Bills in range").font = F(10, True)
    ws.cell(dash_top + 1, 4, f"=COUNTIFS({dcrit})").font = F(10, True)
    r0 = dash_top + 3
    for j, h in enumerate(HEADS):
        c = ws.cell(r0, hc0 + j, h); c.font = F(8, True); c.alignment = Alignment(wrap_text=True, horizontal="center", vertical="center"); c.fill = GREY; c.border = BOX
    for c_, txt in ((tcol, "TOTAL"), (6, "Currency")):
        c = ws.cell(r0, c_, txt); c.font = F(9, True); c.fill = GREY; c.border = BOX; c.alignment = Alignment(horizontal="center")
    if ccol:
        c = ws.cell(r0, ccol, f"TOTAL ({home})"); c.font = F(9, True); c.fill = GREY; c.border = BOX
    ws.row_dimensions[r0].height = 36
    for k, cur in enumerate(curs):
        rr = r0 + 1 + k
        ws.cell(rr, 3, "Spent in range").font = F(10, True)
        c = ws.cell(rr, 6, cur); c.font = F(10, True); c.border = BOX; c.alignment = Alignment(horizontal="center")
        for col in list(range(hc0, tcol + 1)) + ([ccol] if ccol else []):
            c = ws.cell(rr, col, f'=SUMIFS({rng(col)},{dcrit},{rng(curcol)},"{cur}")')
            c.number_format = xl_fmt(home if col == ccol else cur); c.fill = DASH; c.border = BOX; c.font = F(10, col in (tcol, ccol))
    if R["conv"]:
        rr = r0 + 1 + len(curs)
        ws.cell(rr, 3, f"Grand total in {home}").font = F(10, True)
        c = ws.cell(rr, ccol, f"=SUMIFS({rng(ccol)},{dcrit})"); c.number_format = xl_fmt(home); c.font = F(11, True); c.fill = DASH; c.border = BOX
        ws.cell(rr + 0, hc0, "Rates: " + ", ".join(f"1 {k} = {v} {home}" for k, v in R["rates"].items() if k in curs)).font = F(8)
    # table header (2 rows, conveyance group)
    for j, h in enumerate(C):
        ws.merge_cells(start_row=hdr_row, start_column=j + 1, end_row=hdr_row + 1, end_column=j + 1); ws.cell(hdr_row, j + 1, h)
    ws.merge_cells(start_row=hdr_row, start_column=hc0, end_row=hdr_row, end_column=hc0 + CONVEYANCE - 1)
    ws.cell(hdr_row, hc0, "Conveyance & Local travel")
    for j, h in enumerate(HEADS):
        if j < CONVEYANCE: ws.cell(hdr_row + 1, hc0 + j, h)
        else:
            ws.merge_cells(start_row=hdr_row, start_column=hc0 + j, end_row=hdr_row + 1, end_column=hc0 + j); ws.cell(hdr_row, hc0 + j, h)
    for col, txt in ((tcol, "Total"), (ccol, f"Total ({home})"), (curcol, "Currency"), (cntcol, "Country"), (paycol, "Payment"), (rcol, "Remarks"), (tripcol, "Trip No.")):
        if col: ws.merge_cells(start_row=hdr_row, start_column=col, end_row=hdr_row + 1, end_column=col); ws.cell(hdr_row, col, txt)
    for rr in (hdr_row, hdr_row + 1):
        ws.row_dimensions[rr].height = 30
        for col in range(1, last + 1):
            c = ws.cell(rr, col); c.fill = GREY; c.font = F(9, True); c.border = BOX
            c.alignment = Alignment(wrap_text=True, horizontal="center", vertical="center")
    # data
    for i, r in enumerate(data):
        rr = first + i
        vals = [i + 1, dt.date.fromisoformat(r["date"]), r["description"], r["category"], r["person"], r["receipt_no"]]
        for j, v in enumerate(vals):
            c = ws.cell(rr, j + 1, v); c.font = F(10); c.border = BOX
            if j == 1: c.number_format = "DD-MMM-YY"
            if j in (0, 1, 5): c.alignment = Alignment(horizontal="center")
        for col, v in ((curcol, r["currency"]), (cntcol, r["country"]), (paycol, r["payment"]), (tripcol, r["trip_code"] or "No trip")):
            c = ws.cell(rr, col, v); c.font = F(10); c.border = BOX; c.alignment = Alignment(horizontal="center")
        for j, h in enumerate(HEADS):
            c = ws.cell(rr, hc0 + j, float(Decimal(r["amount_cents"]) / 100) if r["head"] == h else None)
            c.number_format = xl_fmt(r["currency"]); c.border = BOX; c.font = F(10)
        c = ws.cell(rr, tcol, f"=SUM({L(hc0)}{rr}:{L(tcol - 1)}{rr})"); c.number_format = xl_fmt(r["currency"]); c.font = F(10, True); c.border = BOX
        if ccol:
            rate = Decimal(1) if r["currency"] == home else R["rates"][r["currency"]]
            c = ws.cell(rr, ccol, f"=ROUND({L(tcol)}{rr}*{rate},2)"); c.number_format = xl_fmt(home); c.border = BOX; c.font = F(10)
        c = ws.cell(rr, rcol, r["remarks"]); c.font = F(9); c.border = BOX; c.alignment = Alignment(wrap_text=True, vertical="top")
    # bottom totals per currency
    br = lastr + 2
    for k, cur in enumerate(curs):
        rr = br + k
        ws.cell(rr, 2, "TOTAL" if len(curs) == 1 else f"TOTAL {cur}").font = F(11, True); ws.cell(rr, curcol, cur).font = F(10, True)
        for col in list(range(hc0, tcol + 1)) + ([ccol] if ccol else []):
            c = ws.cell(rr, col, f'=SUMIF({rng(curcol)},"{cur}",{rng(col)})'); c.number_format = xl_fmt(home if col == ccol else cur); c.font = F(10, True)
        for col in range(1, last + 1):
            ws.cell(rr, col).fill = TOT; ws.cell(rr, col).border = BOX
    if ccol:
        rr = br + len(curs)
        ws.cell(rr, 2, f"GRAND TOTAL ({home})").font = F(11, True)
        c = ws.cell(rr, ccol, f"=SUM({rng(ccol)})"); c.number_format = xl_fmt(home); c.font = F(11, True)
        for col in range(1, last + 1): ws.cell(rr, col).fill = TOT; ws.cell(rr, col).border = BOX
    # signatures
    sr = br + len(curs) + 3
    ws.cell(sr, 2, "Signature of Employee").font = F(10, True); ws.cell(sr, rcol - 3, "Signature of Supervisor").font = F(10, True)
    sig = os.path.join(DATA, p["signature"]) if p.get("signature") else None
    if sig and os.path.exists(sig):
        from PIL import Image as PI
        w, h = PI.open(sig).size; im = XImg(sig); sc = min(160 / w, 55 / h); im.width, im.height = w * sc, h * sc
        ws.add_image(im, f"B{sr + 1}")
    ws.cell(sr + 4, 2, emp).font = F(10, True)
    ws.cell(sr, tcol - 2, "Signature of Supervisor").font = F(10, True); ws.cell(sr, rcol - 3).value = None
    ws.cell(sr + 4, tcol - 2, p.get("supervisor", "")).font = F(10, True)
    ws.freeze_panes = ws.cell(first, 4)
    if n: ws.auto_filter.ref = f"A{hdr_row + 1}:{L(last)}{lastr}"
    ws.page_setup.orientation = "landscape"; ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True; ws.print_title_rows = f"{hdr_row}:{hdr_row + 1}"
    # trip-wise sheet: live SUMIFS on the expense sheet (Trip No. + Currency), totals cross-checked against the sheet
    if R["trip_page"] and any(r["trip_id"] for r in data):   # off: trip-wise summary not wanted in the export
        ts = wb.create_sheet("Trips", 1); SH = "'Expense Report'!"
        xr = lambda col: f"{SH}${L(col)}${first}:${L(col)}${lastr}"
        ts["A1"] = "TRIP-WISE SUMMARY"; ts["A1"].font = F(14, True)
        ts["A2"] = f"{emp} · Period {dmy(R['from'])} to {dmy(R['to'])}"; ts["A2"].font = F(10)
        th = ["Trip No.", "Site / destination", "From", "To", "Days", "Bills", "Currency"] + HEADS + ["TOTAL"] + ([f"TOTAL ({home})"] if ccol else [])
        h0c = 8; ttc = h0c + len(HEADS); tcc = ttc + 1 if ccol else None
        for j, h in enumerate(th):
            c = ts.cell(4, j + 1, h); c.font = F(9, True); c.fill = GREY; c.border = BOX
            c.alignment = Alignment(wrap_text=True, horizontal="center", vertical="center")
            ts.column_dimensions[L(j + 1)].width = {1: 12, 2: 26, 3: 11, 4: 11, 5: 6, 6: 6, 7: 9}.get(j + 1, 14)
        ts.row_dimensions[4].height = 42
        rr = 5; t_first = rr
        for g in R["trips"]:
            for cur in [c_ for c_ in curs if any(r["currency"] == c_ for r in g["rows"])]:
                vals = [g["code"], g["site"], dt.date.fromisoformat(g["start"]) if g["start"] else None, dt.date.fromisoformat(g["end"]) if g["end"] else ("open" if g["start"] else None),
                        trip_days(g["start"], g["end"]),
                        f'=COUNTIFS({xr(tripcol)},A{rr},{xr(curcol)},G{rr})', cur]
                for j, v in enumerate(vals):
                    c = ts.cell(rr, j + 1, v); c.font = F(10, j == 0); c.border = BOX
                    if j in (2, 3): c.number_format = "DD-MMM-YY"
                    if j != 1: c.alignment = Alignment(horizontal="center")
                for j in range(len(HEADS) + 1 + (1 if ccol else 0)):
                    src = hc0 + j if j <= len(HEADS) else ccol
                    c = ts.cell(rr, h0c + j, f'=SUMIFS({xr(src)},{xr(tripcol)},$A{rr},{xr(curcol)},$G{rr})')
                    c.number_format = xl_fmt(home if src == ccol else cur); c.border = BOX; c.font = F(10, j >= len(HEADS))
                rr += 1
        t_last = rr - 1; rr += 1
        for cur in curs:
            ts.cell(rr, 1, "TOTAL" if len(curs) == 1 else f"TOTAL {cur}").font = F(11, True); ts.cell(rr, 7, cur).font = F(10, True)
            ts.cell(rr, 6, f'=SUMIF($G${t_first}:$G${t_last},"{cur}",F${t_first}:F${t_last})').font = F(10, True)
            for j in range(len(HEADS) + 1 + (1 if ccol else 0)):
                col = h0c + j
                c = ts.cell(rr, col, f'=SUMIF($G${t_first}:$G${t_last},"{cur}",{L(col)}${t_first}:{L(col)}${t_last})')
                c.number_format = xl_fmt(home if col == tcc else cur); c.font = F(10, True)
            # cross-check against the expense sheet (all bills of this currency)
            ok = ts.cell(rr, ttc + (2 if ccol else 1), f'=IF(ROUND({L(ttc)}{rr}-SUMIF({xr(curcol)},"{cur}",{xr(tcol)}),2)=0,"✔ matches expense sheet","✖ CHECK")')
            ok.font = F(9, True, "137333")
            for col in range(1, (tcc or ttc) + 1): ts.cell(rr, col).fill = TOT; ts.cell(rr, col).border = BOX
            rr += 1
        if ccol:
            ts.cell(rr, 1, f"GRAND TOTAL ({home})").font = F(11, True)
            c = ts.cell(rr, tcc, f"=SUM({L(tcc)}{t_first}:{L(tcc)}{t_last})"); c.number_format = xl_fmt(home); c.font = F(11, True)
            for col in range(1, tcc + 1): ts.cell(rr, col).fill = TOT; ts.cell(rr, col).border = BOX
        ts.freeze_panes = "B5"
        ts.page_setup.orientation = "landscape"; ts.page_setup.fitToWidth = 1; ts.page_setup.fitToHeight = 0; ts.sheet_properties.pageSetUpPr.fitToPage = True
    # receipts sheet with pictures
    rs = wb.create_sheet("Receipts"); rs.column_dimensions["A"].width = 14; rs.column_dimensions["B"].width = 60
    row = 1
    from PIL import Image as PI
    for r in data:
        rs.cell(row, 1, r["receipt_no"]).font = F(12, True)
        rs.cell(row, 2, f"{dmy(r['date'])} | {r['description']} | {fmt(r['amount_cents'], r['currency'])}" + (f" | {r['remarks']}" if r["remarks"] else "")).font = F(10)
        row += 1
        for a in r["attachments"]:
            fp = os.path.join(REC, a["file"])
            if a["kind"] != "image" or not os.path.exists(fp):
                rs.cell(row, 2, f"PDF attachment: {shown_name(a)} (see PDF report)").font = F(9, False, "777777"); row += 1; continue
            w, h = PI.open(fp).size; sc = min(420 / w, 520 / h)
            th = io.BytesIO(); t = PI.open(fp); t.thumbnail((int(w * sc * 1.5), int(h * sc * 1.5))); t.save(th, "JPEG", quality=80); th.seek(0)
            xi = XImg(th); xi.width, xi.height = w * sc, h * sc; rs.add_image(xi, f"B{row}")
            row += int(h * sc / 20) + 2
        row += 1
    # hidden machine-readable copy of the bills -> exact re-import in Alpex "Team analysis"
    ad = wb.create_sheet("AlpexData"); js = json.dumps(export_payload(R), ensure_ascii=False)
    for i in range(0, len(js), 30000): ad.cell(i // 30000 + 1, 1, js[i:i + 30000])
    ad.sheet_state = "veryHidden"
    wb.properties.creator = p["name"]; wb.properties.title = "Expense report"
    b = io.BytesIO(); wb.save(b); return b.getvalue()


# ---------------------------------------------------------------- team analysis: read uploaded expense files
DATA_NAME = "alpex_data.json"           # machine-readable copy embedded in every Alpex export (PDF attachment / hidden Excel sheet)
HEAD_KEYS = [("road", 0), ("taxi", 0), ("toll", 1), ("petrol", 2), ("food", 3), ("domestic", 4), ("selling", 5), ("advert", 5), ("car hire", 6),
             ("business", 7), ("entertain", 7), ("admin", 8), ("courier", 9), ("postage", 9), ("printing", 10), ("stationery", 10),
             ("office exp", 11), ("local currency", 12), ("foreign currency", 13)]


def export_payload(R):
    p = R["p"]
    return {"app": "Alpex", "version": 1, "employee": p["name"], "from": R["from"], "to": R["to"],
            "bills": [{"receipt": r["receipt_no"], "date": r["date"], "description": r["description"], "identifier": r["category"] or "",
                       "person": r["person"] or "", "head": r["head"], "currency": r["currency"], "amount_cents": r["amount_cents"],
                       "trip": r["trip_code"] or "", "country": r["country"] or "", "payment": r["payment"] or ""} for r in R["rows"]]}


def clean_name(s):
    s = re.sub(r"^(mr|ms|mrs|dr)\.?\s+", "", re.sub(r"\s+", " ", str(s or "")).strip(), flags=re.I)
    return s.strip(" :")


def head_of(label):
    l = re.sub(r"\s+", " ", str(label or "").lower())
    if "international" in l: return HEADS[13] if "foreign" in l else HEADS[12]
    for k, i in HEAD_KEYS:
        if k in l: return HEADS[i]
    return ""


def cur_of_format(fmtstr, default):
    f = str(fmtstr or "")
    for sym, c in (("€", "EUR"), ("₹", "INR"), ("Rs", "INR"), ("£", "GBP"), ("$", "USD"), ("CHF", "CHF")):
        if sym in f: return c
    return default


def to_date(v):
    if isinstance(v, dt.datetime): return v.date()
    if isinstance(v, dt.date): return v
    s = str(v or "").strip()
    for f in ("%d-%b-%y", "%d-%b-%Y", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y", "%Y-%m-%d"):
        try: return dt.datetime.strptime(s, f).date()
        except ValueError: pass
    return None


def parse_xlsx(raw, fname, home):
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(raw), data_only=True)
    if "AlpexData" in wb.sheetnames:                      # exact copy written by Alpex
        return [json.loads("".join(str(r[0]) for r in wb["AlpexData"].iter_rows(values_only=True) if r[0]))]
    out = []
    for ws in wb.worksheets:
        name, hdr = None, None
        for row in ws.iter_rows(min_row=1, max_row=min(ws.max_row, 40)):
            for c in row:
                v = str(c.value or "")
                if name is None and v.lower().startswith("name of employee"):
                    rest = v.split(":", 1)[1] if ":" in v and v.split(":", 1)[1].strip() else None
                    if rest: name = clean_name(rest)
                    else:
                        for c2 in row[c.column:]:
                            if c2.value not in (None, ""): name = clean_name(c2.value); break
                if hdr is None and v.lower().startswith("full description"): hdr = c.row
        if not name or not hdr: continue
        lab = {}                                            # column -> label from the 2 header rows
        for rr in (hdr, hdr + 1):
            for c in ws[rr]:
                if c.value not in (None, ""): lab.setdefault(c.column, str(c.value).strip())
        find = lambda pred: next((k for k, v in sorted(lab.items()) if pred(v.lower())), None)
        cdate, cdesc = find(lambda v: v.startswith("date")), find(lambda v: v.startswith("full description"))
        cid = find(lambda v: v == "identifier") or (cdesc + 1); cper = find(lambda v: v == "person") or (cdesc + 2)
        crec = find(lambda v: v.startswith("receipt")); ctot = find(lambda v: v == "total")
        heads = {k: head_of(v) for k, v in lab.items() if crec and ctot and crec < k < ctot and head_of(v)}
        bills, sheet_total, curs = [], None, set()
        for row in ws.iter_rows(min_row=hdr + 1):
            vals = {c.column: c for c in row}
            first = " ".join(str(vals[k].value) for k in (cdate, cdesc) if k in vals and vals[k].value)
            d = to_date(vals[cdate].value) if cdate in vals else None
            if d is None:
                if "TOTAL" in first.upper() and ctot in vals and isinstance(vals[ctot].value, (int, float)): sheet_total = vals[ctot].value
                continue
            num = lambda k: vals[k].value if k in vals and isinstance(vals[k].value, (int, float)) else 0
            hv = [(heads[k], num(k)) for k in heads if num(k)]
            amt = num(ctot) if ctot else 0
            if not amt: amt = sum(v for _, v in hv)
            if not amt: continue
            cur = cur_of_format(vals[ctot].number_format if ctot in vals else "", "")
            if not cur: cur = next((cur_of_format(vals[k].number_format, "") for k in heads if num(k)), "") or home
            curs.add(cur)
            bills.append({"receipt": str(vals[crec].value or "") if crec in vals else "", "date": d.isoformat(),
                          "description": str(vals[cdesc].value or "").strip() if cdesc in vals else "",
                          "identifier": str(vals[cid].value or "").strip().upper() if cid in vals else "",
                          "person": str(vals[cper].value or "").strip().upper() if cper in vals else "",
                          "head": hv[0][0] if len(hv) == 1 else "", "currency": cur,
                          "amount_cents": int((Decimal(str(amt)) * 100).to_integral_value(ROUND_HALF_UP))})
        if not bills: continue
        if sheet_total is not None and len(curs) == 1:     # safety: every bill read must add up to the sheet's own TOTAL
            got = sum(b["amount_cents"] for b in bills); want = int((Decimal(str(sheet_total)) * 100).to_integral_value(ROUND_HALF_UP))
            if got != want: raise ValueError(f"{fname} / sheet {ws.title}: read {len(bills)} bills = {got / 100:.2f} but the sheet TOTAL is {want / 100:.2f} – file not imported")
        out.append({"employee": name, "bills": bills, "sheet": ws.title})
    if not out: raise ValueError(f"{fname}: no expense sheet found (needs 'Name of Employee' and a 'Full Description' header)")
    return out


def parse_pdf(raw, fname, home):
    from pypdf import PdfReader
    rd = PdfReader(io.BytesIO(raw))
    try:
        att = rd.attachments
    except Exception:
        att = {}
    if DATA_NAME in att:                                  # exact copy written by Alpex
        return [json.loads(att[DATA_NAME][0])]
    text = "\n".join((pg.extract_text() or "") for pg in rd.pages[:6])
    m = re.search(r"Name of Employee\s*:?\s*(?:(?:Mr|Ms|Mrs|Dr)\.?\s+)?([A-Za-z][A-Za-z .'-]*?)\s*(?:Currency|Rate|Period|\n|$)", text)
    name = clean_name(m.group(1)) if m else os.path.splitext(fname)[0]
    starts = list(re.finditer(r"(?m)^\s*(\d{1,4})\s+(\d{1,2}[-/.][A-Za-z]{3}[-/.]\d{2,4}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\s+", text))
    tot_m = re.search(r"(?m)^\s*TOTAL\b(.*)$", text)
    bills = []
    for i, s in enumerate(starts):
        end = starts[i + 1].start() if i + 1 < len(starts) else (tot_m.start() if tot_m and tot_m.start() > s.start() else len(text))
        rec = re.sub(r"\s+", " ", text[s.end():end]).strip()
        mm = re.match(r"(.*?)\s+(\S+)\s+(\S+)\s+([A-Za-z]{1,6}[-/_]?\d{1,6})\s+(.*)$", rec)
        amounts = re.findall(r"\d[\d,]*\.\d{2}", rec)
        d = to_date(s.group(2))
        if not mm or not amounts or not d: continue
        cur = "EUR" if "€" in rec else "INR" if ("₹" in rec or "INR" in rec) else "USD" if "$" in rec else home
        bills.append({"receipt": mm.group(4), "date": d.isoformat(), "description": mm.group(1).strip(), "identifier": mm.group(2).upper(),
                      "person": mm.group(3).upper(), "head": "", "currency": cur,
                      "amount_cents": int((Decimal(amounts[-1].replace(",", "")) * 100).to_integral_value(ROUND_HALF_UP))})
    if not bills: raise ValueError(f"{fname}: no bills could be read from this PDF – upload the Excel file instead")
    tam = re.findall(r"\d[\d,]*\.\d{2}", tot_m.group(1)) if tot_m else []
    if tot_m and not tam:  # Alpex layout: each total cell on its own line after TOTAL, up to the signatures; only one TOTAL row allowed
        seg = re.split(r"Signature of Employee|TRIP-WISE|GRAND TOTAL", text[tot_m.end():])[0]
        if not re.search(r"(?m)^\s*TOTAL\b", seg): tam = re.findall(r"\d[\d,]*\.\d{2}", seg)
    got = sum(b["amount_cents"] for b in bills)
    if not tam or int(Decimal(tam[-1].replace(",", "")) * 100) != got or len(starts) != len(bills):
        raise ValueError(f"{fname}: read {len(bills)} of {len(starts)} rows = {got / 100:.2f}, sheet TOTAL {tam[-1] if tam else 'not found'} – "
                         "not imported (numbers must match exactly). Upload the Excel file instead.")
    return [{"employee": name, "bills": bills}]


def team_upload(body):
    m = re.match(r"data:[^;]*;base64,(.*)$", body.get("data", ""), re.S)
    if not m: raise ValueError("No file")
    raw, fname = base64.b64decode(m.group(1)), body.get("name", "file")
    home = (get_set("profile") or {}).get("home_currency", "INR")
    ext = os.path.splitext(fname)[1].lower()
    if ext == ".pdf": sets = parse_pdf(raw, fname, home)
    elif ext in (".xlsx", ".xlsm"): sets = parse_xlsx(raw, fname, home)
    else: raise ValueError(f"{fname}: only PDF or Excel (.xlsx / .xlsm) files")
    now = dt.datetime.now().isoformat(timespec="seconds"); res = []
    with LOCK, db() as c:
        for s in sets:
            emp = clean_name(s["employee"]) or "Unknown"
            old = c.execute("SELECT COUNT(*) n FROM team_rows WHERE employee=?", (emp,)).fetchone()["n"]
            c.execute("DELETE FROM team_rows WHERE employee=?", (emp,))   # one employee = latest upload
            for b in s["bills"]:
                c.execute("""INSERT INTO team_rows(employee,date,description,identifier,person,head,amount_cents,currency,receipt,trip,source,uploaded)
                             VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""", (emp, b["date"], b.get("description", ""), b.get("identifier", ""), b.get("person", ""),
                                                                 b.get("head", ""), int(b["amount_cents"]), b["currency"], b.get("receipt", ""),
                                                                 b.get("trip", ""), fname, now))
            tot = {}
            for b in s["bills"]: tot[b["currency"]] = tot.get(b["currency"], 0) + int(b["amount_cents"])
            res.append({"employee": emp, "bills": len(s["bills"]), "replaced": old, "totals": tot, "exact": s.get("app") == "Alpex",
                        "from": min(b["date"] for b in s["bills"]), "to": max(b["date"] for b in s["bills"])})
    return {"file": fname, "employees": res}


PHONE_F = ["date", "description", "category", "person", "head", "country", "currency", "amount_cents", "payment", "remarks"]


def phone_import(body):
    """Bills exported by Alpex mobile (PDF, data v2) become own bills here, with their photos (exact JPEG bytes from the PDF).
    Same bill again (same permanent uid) = updated, never duplicated. All or nothing: any problem -> nothing is changed."""
    m = re.match(r"data:[^;]*;base64,(.*)$", body.get("data", ""), re.S)
    if not m: raise ValueError("No file")
    raw, fname = base64.b64decode(m.group(1)), body.get("name", "file")
    if not fname.lower().endswith(".pdf"): raise ValueError(f"{fname}: choose the PDF that Alpex on the iPhone created")
    from pypdf import PdfReader
    try:
        rd = PdfReader(io.BytesIO(raw)); att = rd.attachments
    except Exception:
        raise ValueError(f"{fname}: PDF cannot be read")
    if DATA_NAME not in att: raise ValueError(f"{fname}: this PDF was not made by Alpex (no Alpex data inside)")
    d = json.loads(att[DATA_NAME][0])
    if d.get("source") != "Alpex mobile": raise ValueError(f"{fname}: this report was made on the PC, its bills are already here (use Analysis → Team for colleagues' files)")
    if int(d.get("version", 1)) < 2: raise ValueError(f"{fname}: made by an older phone version – open Alpex on the iPhone again (it updates) and export once more")
    imgs = {}
    for pg in rd.pages:
        xo = (pg.get("/Resources") or {}).get("/XObject") or {}
        for k, v in xo.items():
            o = v.get_object()
            if o.get("/Filter") == "/DCTDecode": imgs[str(k)[1:]] = bytes(o._data)
    p = get_set("profile")
    if not p: raise ValueError("Register first")
    bills = d.get("bills") or []
    for b in bills:   # check everything before changing anything
        rn = b.get("receipt") or "?"
        if not b.get("uid") or not b.get("receipt") or not isinstance(b.get("seq"), int): raise ValueError(f"{rn}: bill data incomplete – nothing imported")
        if b.get("head") not in HEADS: raise ValueError(f"{rn}: unknown expense column '{b.get('head')}' – nothing imported")
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", b.get("date") or ""): raise ValueError(f"{rn}: bad date – nothing imported")
        if not isinstance(b.get("amount_cents"), int) or b["amount_cents"] <= 0: raise ValueError(f"{rn}: bad amount – nothing imported")
        if not b.get("currency"): raise ValueError(f"{rn}: no currency – nothing imported")
        for nm in b.get("photos") or []:
            if not imgs.get(nm, b"")[:2] == b"\xff\xd8": raise ValueError(f"{rn}: photo {nm} missing in the PDF – nothing imported")
        for x in b.get("pdfs") or []:   # bill PDF (e.g. Uber receipt): the original file is embedded in the phone's report
            if not (att.get(x.get("att")) or [b""])[0][:4] == b"%PDF": raise ValueError(f"{rn}: bill PDF {x.get('name')} missing in the report – nothing imported")
    res = {"file": fname, "added": [], "updated": [], "same": 0, "restored": [], "deleted": [], "photos": 0, "trips": [], "totals": {},
           "from": d.get("from"), "to": d.get("to")}
    now = dt.datetime.now().isoformat(timespec="seconds")
    with LOCK, db() as c:
        clash = []
        for b in bills:
            o = c.execute("SELECT uid FROM expenses WHERE upper(receipt_no)=upper(?) AND uid IS NOT ?", (b["receipt"], b["uid"])).fetchone()   # only the bill NUMBER must be unique
            if o: clash.append(b["receipt"])
        if clash:
            raise ValueError(f"Nothing imported: {', '.join(clash[:8])}{' …' if len(clash) > 8 else ''} already exist on this PC as different bills. "
                             f"On the phone give these bills other numbers, or for new bills set Settings → Edit details → next number above {max_seq(c)} (e.g. 500), so phone and PC numbers never repeat.")
        tmap = {}
        for b in bills:
            t = b.get("trip_info")
            if not t or t["uid"] in tmap: continue
            t["end"] = t.get("end") or ""   # "" = trip still open on the phone
            r = c.execute("SELECT id FROM trips WHERE uid=?", (t["uid"],)).fetchone() or \
                c.execute('SELECT id FROM trips WHERE site=? AND start=? AND "end"=?', (t["site"], t["start"], t["end"])).fetchone()
            if r:
                c.execute('UPDATE trips SET site=?,start=?,"end"=?,purpose=? WHERE id=? AND (site IS NOT ? OR start IS NOT ? OR "end" IS NOT ? OR purpose IS NOT ?)',
                          (t["site"], t["start"], t["end"], t["purpose"], r["id"], t["site"], t["start"], t["end"], t["purpose"]))
                tmap[t["uid"]] = r["id"]; continue
            code = t["code"]; n = 1
            while c.execute("SELECT 1 FROM trips WHERE code=?", (code,)).fetchone(): code = f"{t['code']}-P{n}"; n += 1
            tmap[t["uid"]] = c.execute('INSERT INTO trips(code,site,start,"end",purpose,created,uid) VALUES(?,?,?,?,?,?,?)',
                                       (code, t["site"], t["start"], t["end"], t["purpose"], now, t["uid"])).lastrowid
            res["trips"].append(code)
        nseq = None
        for b in bills:
            v = {"date": b["date"], "description": b.get("description", ""), "category": b.get("identifier") or None, "person": b.get("person") or None,
                 "head": b["head"], "country": b.get("country") or None, "currency": b["currency"], "amount_cents": b["amount_cents"],
                 "payment": b.get("payment") or None, "remarks": b.get("remarks") or None}
            tid = tmap.get((b.get("trip_info") or {}).get("uid"))
            shots = [(imgs[nm], "phone_" + hashlib.sha1(imgs[nm]).hexdigest()[:16] + ".jpg") for nm in b.get("photos") or []] + \
                    [(att[x["att"]][0], "phone_" + hashlib.sha1(att[x["att"]][0]).hexdigest()[:16] + "__" + re.sub(r'[\\/:*?"<>|]', "_", x.get("name") or "bill") + ("" if (x.get("name") or "").lower().endswith(".pdf") else ".pdf")) for x in b.get("pdfs") or []]
            res["totals"][b["currency"]] = res["totals"].get(b["currency"], 0) + b["amount_cents"]
            old = c.execute("SELECT * FROM expenses WHERE uid=?", (b["uid"],)).fetchone()
            if old:
                eid = old["id"]; have = [r["orig_name"] for r in c.execute("SELECT orig_name FROM attachments WHERE expense_id=? ORDER BY pos,id", (eid,))]
                diff = any((old[k] or None) != (v[k] or None) for k in PHONE_F) or old["trip_id"] != tid
                pdiff = have != [s[1] for s in shots]
                if old["deleted"]: res["restored"].append(b["receipt"])
                if old["receipt_no"] != b["receipt"]:   # number re-typed on the phone
                    c.execute("UPDATE expenses SET receipt_no=? WHERE id=?", (b["receipt"], eid)); diff = True
                if diff or old["deleted"]:
                    c.execute(f"UPDATE expenses SET {','.join(k + '=?' for k in PHONE_F)},trip_id=?,deleted=0,updated=? WHERE id=?",
                              [v[k] for k in PHONE_F] + [tid, now, eid])
                if diff or pdiff: res["updated"].append(b["receipt"])
                elif not old["deleted"]: res["same"] += 1
                if not pdiff: continue
                c.execute("DELETE FROM attachments WHERE expense_id=?", (eid,))   # photo set changed on the phone: take the phone's set (old files stay on disk)
            else:
                if nseq is None:   # sort numbers below 0 (never block or skip the PC's own numbers), rising in the phone's order -> same order as on the phone
                    n_new = sum(1 for x in bills if not c.execute("SELECT 1 FROM expenses WHERE uid=?", (x["uid"],)).fetchone())
                    nseq = min(0, c.execute("SELECT COALESCE(MIN(seq),0) m FROM expenses").fetchone()["m"]) - n_new
                sq = nseq; nseq += 1
                eid = c.execute(f"INSERT INTO expenses(seq,receipt_no,{','.join(PHONE_F)},created,updated,trip_id,uid,dev) VALUES(?,?,{','.join('?' * len(PHONE_F))},?,?,?,?,'phone')",
                                [sq, b["receipt"]] + [v[k] for k in PHONE_F] + [now, now, tid, b["uid"]]).lastrowid
                res["added"].append(b["receipt"])
            for i, (data, nm) in enumerate(shots):
                ext = nm.rsplit(".", 1)[1]   # jpg = photo, pdf = bill PDF
                fn = f"{re.sub(r'[^A-Za-z0-9_-]', '_', b['receipt'])}_{i + 1}_{uuid.uuid4().hex[:6]}.{ext}"
                open(os.path.join(REC, fn), "wb").write(data)
                c.execute("INSERT INTO attachments(expense_id,file,orig_name,kind,pos) VALUES(?,?,?,?,?)", (eid, fn, nm, "pdf" if ext == "pdf" else "image", i))
                res["photos"] += 1
        for u in d.get("deleted") or []:
            r = c.execute("SELECT id,receipt_no FROM expenses WHERE uid=? AND dev='phone' AND deleted=0", (u,)).fetchone()
            if r: c.execute("UPDATE expenses SET deleted=1,updated=? WHERE id=?", (now, r["id"])); res["deleted"].append(r["receipt_no"])
    return res


def team_state():
    with db() as c:
        rows = [dict(r) for r in c.execute("SELECT employee,date,description,identifier,person,head,amount_cents,currency,receipt,trip,source,uploaded FROM team_rows ORDER BY date,id")]
    return {"rows": rows, "settings": get_set("team", {"limit": "32.14", "use_me": True, "group": [], "adv": {}})}


# ---------------------------------------------------------------- sync between devices through a OneDrive folder
# Plain files, so a PC or (later) the iPhone app can read/write them through OneDrive:
#   <folder>/devices/<device_id>.json   full snapshot, written ONLY by that device (no two devices ever write the same file)
#   <folder>/files/<name>               bill photos / PDFs / signature (unique names, never overwritten)
# Every bill / trip / own list value has a global uid + mtime (UTC); the newer change wins. Deleted trips / list values leave a
# tombstone (sync_dead). Bills are never hard-deleted (deleted flag). Each device has its own receipt-number range (block_start).
SYNC_FMT = 1
EXP_F = ["uid", "seq", "receipt_no", "date", "description", "category", "person", "head", "country", "currency", "amount_cents", "payment",
         "remarks", "deleted", "created", "updated", "mtime", "dev"]
TRIP_F = ["uid", "code", "site", "start", "end", "purpose", "created", "mtime"]
SYNC = {"rev": 0, "last": None, "error": None, "conflicts": [], "pending": 0, "applied": 0, "_last_body": None}
SYNC_LOCK = threading.Lock()


def utcnow():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]


def default_sync_folder():
    if os.environ.get("ALPEX_SYNC"): return os.environ["ALPEX_SYNC"]
    od = os.environ.get("OneDriveCommercial") or os.environ.get("OneDrive") or os.path.expanduser("~")
    return os.path.join(od, "Alpex Sync")


def read_snaps(folder, own_id):
    """all device snapshots in the folder -> (others, own, peers info)"""
    dev = os.path.join(folder, "devices"); others, own, peers = [], None, {}
    if not os.path.isdir(dev): return others, own, peers
    for fn in sorted(os.listdir(dev)):
        if not fn.endswith(".json"): continue
        try:
            with open(os.path.join(dev, fn), encoding="utf-8") as f: snap = json.load(f)
        except Exception:
            continue   # still being written / not downloaded yet -> next round
        d = snap.get("device") or {}
        if snap.get("app") != "Alpex-sync" or int(snap.get("format", 1)) > SYNC_FMT or not d.get("id"): continue
        if d["id"] == own_id: own = snap; continue
        ex = snap.get("expenses", [])
        peers[d["id"]] = {"name": d.get("name", "?"), "block_start": int(d.get("block_start") or 0), "written": snap.get("written"),
                          "bills": sum(1 for e in ex if not e.get("deleted")), "own_bills": sum(1 for e in ex if e.get("dev") == d["id"] and not e.get("deleted")),
                          "kind": d.get("kind", "PC")}
        others.append(snap)
    return others, own, peers


def sync_snapshot(c, s):
    tid2uid = {r["id"]: r["uid"] for r in c.execute("SELECT id,uid FROM trips")}
    trips = [{k: r[k] for k in TRIP_F} for r in c.execute("SELECT * FROM trips ORDER BY start, id")]
    exps = []
    for r in c.execute("SELECT * FROM expenses ORDER BY seq").fetchall():
        d = {k: r[k] for k in EXP_F}; d["trip_uid"] = tid2uid.get(r["trip_id"])
        d["attachments"] = [dict(a) for a in c.execute("SELECT file,orig_name,kind,pos FROM attachments WHERE expense_id=? ORDER BY pos,id", (r["id"],))]
        exps.append(d)
    p = dict(get_set("profile") or {}); p.pop("id_next", None); p.pop("purpose", None)
    return {"app": "Alpex-sync", "format": SYNC_FMT, "device": {"id": s["device_id"], "name": s["device_name"], "block_start": int(s["block_start"]), "kind": "PC"},
            "profile": p or None, "profile_mtime": get_set("profile_mtime", "") or ("1970-01-01T00:00:00.000" if p else ""),   # profile saved before sync existed
            "trips": trips, "expenses": exps,
            "lists": [dict(r) for r in c.execute("SELECT kind,value,mtime FROM lists WHERE custom=1 ORDER BY kind,value")],
            "dead": [dict(r) for r in c.execute("SELECT uid,kind,mtime FROM sync_dead ORDER BY uid")]}


def _dead(c, uid):
    r = c.execute("SELECT mtime FROM sync_dead WHERE uid=?", (uid,)).fetchone()
    return r["mtime"] if r else ""


def _fetch(folder, fn, dest):
    """make sure a synced file exists locally; False = not (yet) in the sync folder (OneDrive still downloading)"""
    dst = os.path.join(dest, os.path.basename(fn))
    if os.path.exists(dst): return True
    src = os.path.join(folder, "files", os.path.basename(fn))
    if not os.path.isfile(src): return False
    shutil.copyfile(src, dst + ".part"); os.replace(dst + ".part", dst); return True


def _next_trip_code(c, start):
    pre = f"T-{start[2:4]}{start[5:7]}-"
    ns = [int(r["code"][len(pre):]) for r in c.execute("SELECT code FROM trips WHERE code LIKE ?", (pre + "%",)) if r["code"][len(pre):].isdigit()]
    return pre + str(max(ns, default=0) + 1)


def sync_import(c, snap, folder, conflicts):
    n = pending = 0; who = (snap.get("device") or {}).get("name", "other device")
    for t in snap.get("trips", []):
        if _dead(c, t["uid"]) >= t["mtime"]: continue
        loc = c.execute("SELECT id,mtime FROM trips WHERE uid=?", (t["uid"],)).fetchone()
        if loc and loc["mtime"] >= t["mtime"]: continue
        code, renamed = t["code"], False
        clash = c.execute("SELECT id,uid,start FROM trips WHERE code=? AND uid<>?", (code, t["uid"])).fetchone()
        if clash:   # same trip code made on two devices: smaller uid keeps it, the other gets the next free code (same rule everywhere)
            if t["uid"] < clash["uid"]: c.execute("UPDATE trips SET code=? WHERE id=?", (_next_trip_code(c, clash["start"]), clash["id"]))
            else: code = _next_trip_code(c, t["start"]); renamed = True
        v = (code, t["site"], t["start"], t["end"], t.get("purpose") or "", t.get("created"), t["mtime"])
        if loc: c.execute('UPDATE trips SET code=?,site=?,start=?,"end"=?,purpose=?,created=?,mtime=? WHERE id=?', v + (loc["id"],))
        else: c.execute('INSERT INTO trips(code,site,start,"end",purpose,created,mtime,uid) VALUES(?,?,?,?,?,?,?,?)', v + (t["uid"],))
        if renamed: c.execute("UPDATE trips SET mtime=? WHERE uid=?", (utcnow(), t["uid"]))
        n += 1
    uid2tid = {r["uid"]: r["id"] for r in c.execute("SELECT id,uid FROM trips")}
    F = ["date", "description", "category", "person", "head", "country", "currency", "amount_cents", "payment", "remarks", "deleted", "created", "updated", "dev"]
    for e in snap.get("expenses", []):
        loc = c.execute("SELECT id,mtime FROM expenses WHERE uid=?", (e["uid"],)).fetchone()
        if loc and loc["mtime"] >= e["mtime"]: continue
        if not all(_fetch(folder, a["file"], REC) for a in e.get("attachments", [])): pending += 1; continue
        vals = [e.get(k) for k in F] + [uid2tid.get(e.get("trip_uid"))]
        if loc:
            eid = loc["id"]
            c.execute(f"UPDATE expenses SET {','.join(k + '=?' for k in F)},trip_id=?,mtime='' WHERE id=?", vals + [eid])
        else:
            clash = c.execute("SELECT receipt_no FROM expenses WHERE seq=? OR receipt_no=?", (e["seq"], e["receipt_no"])).fetchone()
            if clash:
                conflicts.append(f"{e['receipt_no']} from {who} was not taken: this device already has {clash['receipt_no']} with that number"); continue
            eid = c.execute(f"INSERT INTO expenses(seq,receipt_no,{','.join(F)},trip_id,uid,mtime) VALUES({','.join('?' * (len(F) + 5))})",
                            [e["seq"], e["receipt_no"]] + vals + [e["uid"], ""]).lastrowid
        c.execute("DELETE FROM attachments WHERE expense_id=?", (eid,))
        for a in e.get("attachments", []):
            c.execute("INSERT INTO attachments(expense_id,file,orig_name,kind,pos) VALUES(?,?,?,?,?)", (eid, os.path.basename(a["file"]), a.get("orig_name"), a.get("kind"), a.get("pos", 0)))
        c.execute("UPDATE expenses SET mtime=? WHERE id=?", (e["mtime"], eid))
        n += 1
    for l in snap.get("lists", []):
        if _dead(c, f"list|{l['kind']}|{l['value']}") >= (l.get("mtime") or ""): continue
        n += c.execute("INSERT OR IGNORE INTO lists(kind,value,custom,mtime) VALUES(?,?,1,?)", (l["kind"], l["value"], l.get("mtime"))).rowcount
    for d in snap.get("dead", []):
        if _dead(c, d["uid"]) >= d["mtime"]: continue
        if d["kind"] == "trip":
            t = c.execute("SELECT id,mtime FROM trips WHERE uid=?", (d["uid"],)).fetchone()
            if t and t["mtime"] <= d["mtime"]:   # changed here after the delete there -> keep it
                c.execute("UPDATE expenses SET trip_id=NULL WHERE trip_id=?", (t["id"],)); c.execute("DELETE FROM trips WHERE id=?", (t["id"],)); n += 1
        elif d["kind"] == "list":
            _, kind, value = d["uid"].split("|", 2)
            l = c.execute("SELECT mtime FROM lists WHERE kind=? AND value=? AND custom=1", (kind, value)).fetchone()
            if l and (l["mtime"] or "") <= d["mtime"]: c.execute("DELETE FROM lists WHERE kind=? AND value=? AND custom=1", (kind, value)); n += 1
        c.execute("INSERT OR REPLACE INTO sync_dead(uid,kind,mtime) VALUES(?,?,?)", (d["uid"], d["kind"], d["mtime"]))
    rp, rm = snap.get("profile"), snap.get("profile_mtime") or ""
    if rp and rm > (get_set("profile_mtime", "") or ""):
        if not rp.get("signature") or _fetch(folder, rp["signature"], DATA):
            old = get_set("profile") or {}
            newp = {**old, **rp, "id_next": old.get("id_next", 1), "purpose": old.get("purpose", "")}
            put_set("profile", newp, c); put_set("profile_mtime", rm, c); n += 1
        else: pending += 1
    return n, pending


def sync_once():
    s = get_set("sync") or {}
    if not s.get("on") or not SYNC_LOCK.acquire(blocking=False): return
    try:
        folder = s["folder"]
        if not os.path.isdir(folder): raise ValueError(f"Sync folder not found: {folder} – is OneDrive running and signed in?")
        dev, fil = os.path.join(folder, "devices"), os.path.join(folder, "files")
        os.makedirs(dev, exist_ok=True); os.makedirs(fil, exist_ok=True)
        others, _, peers = read_snaps(folder, s["device_id"]); conflicts, applied, pending = [], 0, 0
        with LOCK, db() as c:
            for snap in others:
                a, p = sync_import(c, snap, folder, conflicts); applied += a; pending += p
            s2 = get_set("sync") or s; s2["peers"] = peers; put_set("sync", s2, c)
        with db() as c: snap = sync_snapshot(c, s2)
        need = {a["file"] for e in snap["expenses"] for a in e["attachments"]}   # files first, then the snapshot that points to them
        if snap["profile"] and snap["profile"].get("signature"): need.add(snap["profile"]["signature"])
        have = set(os.listdir(fil))
        for fn in sorted(need - have):
            src = os.path.join(DATA if fn.startswith("signature") else REC, fn)
            if os.path.isfile(src): shutil.copyfile(src, os.path.join(fil, fn + ".part")); os.replace(os.path.join(fil, fn + ".part"), os.path.join(fil, fn))
        body = json.dumps(snap, ensure_ascii=False, sort_keys=True); own = os.path.join(dev, s["device_id"] + ".json")
        if body != SYNC["_last_body"] or not os.path.exists(own):
            snap["written"] = utcnow()
            with open(own + ".part", "w", encoding="utf-8") as f: json.dump(snap, f, ensure_ascii=False)
            os.replace(own + ".part", own); SYNC["_last_body"] = body
        SYNC.update(last=utcnow(), error=None, conflicts=conflicts, pending=pending)
        if applied: SYNC["rev"] += 1; SYNC["applied"] += applied
    except Exception as e:
        SYNC.update(error=str(e), last=utcnow())
    finally:
        SYNC_LOCK.release()


def sync_loop():
    while True:
        try: sync_once()
        except Exception: pass
        threading.Event().wait(30)


def sync_status():
    s = get_set("sync") or {}; folder = s.get("folder") or default_sync_folder()
    peers = s.get("peers") or {} if s.get("on") else read_snaps(folder, s.get("device_id"))[2]
    with db() as c: n = c.execute("SELECT COUNT(*) n FROM expenses").fetchone()["n"]; ms = max_seq(c)
    top = max([ms] + [v["block_start"] for v in peers.values()])
    blk = seq_block()
    return {"on": bool(s.get("on")), "folder": folder, "default_folder": default_sync_folder(), "folder_exists": os.path.isdir(folder),
            "device_id": s.get("device_id"), "device_name": s.get("device_name") or os.environ.get("COMPUTERNAME", "PC"),
            "block_start": s.get("block_start"), "block_end": blk[1] if blk else None, "suggest_block": 1 if not peers else (top // 500 + 1) * 500,
            "peers": peers, "local_bills": n, "data_dir": DATA, "will_move": DATA == OLD_DATA and not os.environ.get("ALPEX_DATA"),
            "last": SYNC["last"], "error": SYNC["error"], "conflicts": SYNC["conflicts"], "pending": SYNC["pending"], "rev": SYNC["rev"]}


def move_to_local():
    """copy the data out of the OneDrive app folder to this device's own folder, verify, then mark the old folder as moved (kept as backup)"""
    ldb = os.path.join(LOCAL_DATA, "alpex.db")
    if os.path.exists(ldb): raise ValueError(f"{LOCAL_DATA} already holds Alpex data – not overwriting it")
    os.makedirs(LOCAL_DATA, exist_ok=True)
    q = "SELECT COUNT(*), COALESCE(SUM(amount_cents),0), COALESCE(MAX(seq),0) FROM expenses"
    with LOCK:
        src, dst = sqlite3.connect(DB), sqlite3.connect(ldb)
        try: src.backup(dst); a, b = src.execute(q).fetchone(), dst.execute(q).fetchone()
        finally: src.close(); dst.close()
        shutil.copytree(OLD_DATA, LOCAL_DATA, dirs_exist_ok=True, ignore=shutil.ignore_patterns("alpex.db", "alpex.db-*", MOVED_MARK, "*.part"))
        missing = [f for f in os.listdir(os.path.join(OLD_DATA, "receipts")) if not os.path.exists(os.path.join(LOCAL_DATA, "receipts", f))]
        if a != b or missing:
            os.remove(ldb); raise ValueError(f"Copy check failed ({a} vs {b}, {len(missing)} files missing) – nothing was changed")
        with open(os.path.join(OLD_DATA, MOVED_MARK), "w", encoding="utf-8") as f:
            f.write(f"Alpex data was moved on {dt.datetime.now():%d-%m-%Y %H:%M} to this device's own folder:\n{LOCAL_DATA}\n"
                    "(sync between devices is on). This folder is only a backup now.\n")
        set_data(LOCAL_DATA)
    return {"from": OLD_DATA, "to": LOCAL_DATA, "bills": a[0]}


def sync_enable(b):
    folder = (b.get("folder") or default_sync_folder()).strip().rstrip("\\/")
    name = re.sub(r"\s+", " ", (b.get("device_name") or os.environ.get("COMPUTERNAME") or "PC")).strip()[:40]
    parent = os.path.dirname(folder)
    if not parent or not os.path.isdir(parent): raise ValueError(f"Folder not found: {parent or folder}")
    try: start = int(str(b.get("block_start") or "").strip() or 0)
    except ValueError: raise ValueError("Start number must be a whole number")
    s = get_set("sync") or {}
    did = s.get("device_id") or (re.sub(r"[^A-Za-z0-9]", "", name)[:12] or "PC") + "-" + uuid.uuid4().hex[:6]
    others, own, peers = read_snaps(folder, did)
    with db() as c: local = c.execute("SELECT uid,seq,dev FROM expenses").fetchall()
    if peers:
        known = {e["uid"] for sn in others + ([own] if own else []) for e in sn.get("expenses", [])}
        foreign = [r for r in local if r["dev"] != did and r["uid"] not in known]
        if foreign:
            raise ValueError(f"This device has {len(foreign)} bills that are not in the sync folder, and other devices already use the folder. "
                             "Only the first device can bring its existing bills – start this device empty.")
        if start < 1: raise ValueError("Give this device a start number for its receipts")
        starts = {k: v["block_start"] for k, v in peers.items()}
        if start in starts.values(): raise ValueError(f"Another device already starts at {start}")
        nxt = min([x for x in starts.values() if x > start], default=None)
        used = {e["seq"] for sn in others for e in sn.get("expenses", []) if e.get("dev") != did}
        clash = sorted(q for q in used if q >= start and (nxt is None or q < nxt))
        if clash: raise ValueError(f"Numbers from {start} are already used by another device (e.g. {clash[0]}) – choose a higher start")
    else:
        start = start or 1
    os.makedirs(folder, exist_ok=True)
    moved = move_to_local() if DATA == OLD_DATA and not os.environ.get("ALPEX_DATA") else None
    with LOCK, db() as c:
        if not peers: c.execute("UPDATE expenses SET dev=? WHERE dev IS NULL", (did,))
        put_set("sync", {"on": True, "folder": folder, "device_id": did, "device_name": name, "block_start": start, "peers": peers}, c)
    SYNC["_last_body"] = None
    sync_once()
    st = sync_status(); st["moved"] = moved
    return st


# ---------------------------------------------------------------- HTTP
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)): body = json.dumps(body, ensure_ascii=False).encode()
        elif isinstance(body, str): body = body.encode()
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length", 0) or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def guard(self, fn):
        try:
            fn()
        except ValueError as e:
            self.send(400, {"error": str(e)})
        except Exception as e:
            import traceback; traceback.print_exc()
            self.send(500, {"error": f"Unexpected error: {e}"})

    def do_GET(self): self.guard(self._get)
    def do_POST(self): self.guard(self._post)
    def do_DELETE(self): self.guard(self._delete)

    def _get(self):
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}; path = u.path
        if path == "/" or path.startswith("/static/"):
            fn = "index.html" if path == "/" else path[len("/static/"):]
            fp = os.path.normpath(os.path.join(STATIC, fn))
            if not fp.startswith(STATIC) or not os.path.isfile(fp): return self.send(404, "not found", "text/plain")
            ct = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
                  ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml"}.get(os.path.splitext(fp)[1], "application/octet-stream")
            return self.send(200, open(fp, "rb").read(), ct)
        if path == "/api/state": return self.send(200, state())
        if path == "/api/expenses":
            return self.send(200, rows(q.get("from"), q.get("to"), int(q.get("deleted", 0)), q.get("q"), q.get("trip") or None))
        if path == "/api/trips": return self.send(200, trips_list())
        if path == "/api/team": return self.send(200, team_state())
        if path == "/api/sync": return self.send(200, sync_status())
        if path == "/api/sync/rev": return self.send(200, {"rev": SYNC["rev"], "error": SYNC["error"], "last": SYNC["last"]})
        if path.startswith("/file/"):
            fn = os.path.basename(path[6:]); base = DATA if fn.startswith("signature") else REC
            fp = os.path.join(base, fn)
            if not os.path.isfile(fp): return self.send(404, "not found", "text/plain")
            ct = "application/pdf" if fn.endswith(".pdf") else ("image/png" if fn.endswith(".png") else "image/jpeg")
            return self.send(200, open(fp, "rb").read(), ct)
        if path in ("/export/pdf", "/export/xlsx"):
            q["rates"] = json.loads(q.get("rates") or "{}")
            R = report_data(q); ext = path.rsplit("/", 1)[1]
            blob = make_pdf(R) if ext == "pdf" else make_xlsx(R)
            name = out_name(R, ext); open(os.path.join(EXPORTS, name), "wb").write(blob)
            p = get_set("profile"); p["purpose"] = R["purpose"]; put_set("profile", p)
            ct = "application/pdf" if ext == "pdf" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            return self.send(200, blob, ct, {"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}",
                                             "X-Saved-To": quote(os.path.join(EXPORTS, name))})
        self.send(404, {"error": "not found"})

    def _post(self):
        path = urlparse(self.path).path; b = self.body()
        if path in ("/api/register", "/api/profile"):
            old = get_set("profile") or {}
            p = {k: (b.get(k, old.get(k, "")) or "").strip() if isinstance(b.get(k, old.get(k, "")), str) else b.get(k, old.get(k))
                 for k in ("title", "name", "position", "email", "company", "company_address", "supervisor", "home_country", "home_currency", "purpose",
                           "id_prefix", "id_sep", "rno_mode")}
            if p["rno_mode"] not in ("auto", "manual"): p["rno_mode"] = "manual"   # auto = number field hidden; manual = type a number or leave empty
            for k in ("name", "position", "email"):
                if not p[k]: raise ValueError(f"{k.capitalize()} is required")
            if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", p["email"]): raise ValueError("E-mail is not valid")
            if not re.match(r"^[A-Za-z0-9]{1,8}$", p["id_prefix"] or ""): raise ValueError("ID prefix: 1-8 letters/numbers, e.g. GS")
            p["id_prefix"] = p["id_prefix"].upper()
            if p["id_sep"] not in ("-", "/", "_", ""): raise ValueError("Separator must be - / _ or none")
            p["id_digits"] = int(b.get("id_digits", old.get("id_digits", 3)))
            if not 1 <= p["id_digits"] <= 6: raise ValueError("Digits must be 1-6")
            with LOCK, db() as c:
                ms = max_seq(c)
                nx = int(b.get("id_next", old.get("id_next", 1)) or 1)
                if seq_block(): nx = int(old.get("id_next", nx) or nx)   # sync on: numbers come from this device's range (Settings → Sync)
                elif nx <= ms: raise ValueError(f"Next number must be higher than {ms} (already used)")
                p["id_next"] = nx
                p["signature"] = old.get("signature")
                if b.get("signature"):
                    from PIL import Image
                    m = re.match(r"data:[^;]*;base64,(.*)$", b["signature"], re.S)
                    im = Image.open(io.BytesIO(base64.b64decode(m.group(1)))).convert("RGBA")
                    bbox = im.getchannel("A").getbbox() if im.getchannel("A").getextrema()[0] < 255 else None
                    if bbox: im = im.crop(bbox)
                    fn = f"signature_{uuid.uuid4().hex[:6]}.png"; im.save(os.path.join(DATA, fn)); p["signature"] = fn
                if path == "/api/register" and not p["signature"]: raise ValueError("Signature is required")
                put_set("profile", p, c); put_set("profile_mtime", utcnow(), c)
            return self.send(200, state())
        if path == "/api/expenses": return self.send(200, create_expense(b))
        if path == "/api/trips": return self.send(200, save_trip(b))
        if path == "/api/team/upload": return self.send(200, team_upload(b))
        if path == "/api/phone/import": return self.send(200, phone_import(b))
        if path == "/api/detect": return self.send(200, detect_bill(b))
        if path == "/api/filedup":   # is this exact file already saved on another bill?
            with LOCK, db() as c: return self.send(200, file_dups(c, file_hash(b["data"]), b.get("eid")))
        if path == "/api/sync/enable": return self.send(200, sync_enable(b))
        if path == "/api/sync/now":
            sync_once(); return self.send(200, sync_status())
        if path == "/api/sync/disable":
            s = get_set("sync") or {}; s["on"] = False; put_set("sync", s); return self.send(200, sync_status())
        if path == "/api/team/settings":
            s = get_set("team", {}); s.update({k: b[k] for k in ("limit", "use_me", "group", "adv") if k in b}); put_set("team", s)
            return self.send(200, team_state())
        m = re.match(r"^/api/trips/(\d+)$", path)
        if m: return self.send(200, save_trip(b, int(m.group(1))))
        m = re.match(r"^/api/expenses/(\d+)(/restore)?$", path)
        if m:
            if m.group(2):
                with db() as c:
                    c.execute("UPDATE expenses SET deleted=0 WHERE id=?", (int(m.group(1)),))
                    c.execute("""UPDATE expenses SET trip_id=(SELECT id FROM trips WHERE start<=expenses.date AND "end">=expenses.date)
                                 WHERE id=? AND trip_id IS NULL""", (int(m.group(1)),))
                return self.send(200, {"ok": True})
            return self.send(200, update_expense(int(m.group(1)), b))
        if path == "/api/lists":
            kind, v = b.get("kind"), (b.get("value") or "").strip().upper()
            if kind not in DEFAULT_LISTS or not v: raise ValueError("Nothing to add")
            with db() as c: c.execute("INSERT OR IGNORE INTO lists(kind,value,custom) VALUES(?,?,1)", (kind, v))
            return self.send(200, state())
        if path == "/api/open-exports":
            os.startfile(EXPORTS); return self.send(200, {"ok": True})
        self.send(404, {"error": "not found"})

    def _delete(self):
        path = urlparse(self.path).path
        m = re.match(r"^/api/expenses/(\d+)$", path)
        if m:
            with db() as c: c.execute("UPDATE expenses SET deleted=1, updated=? WHERE id=?", (dt.datetime.now().isoformat(timespec="seconds"), int(m.group(1))))
            return self.send(200, {"ok": True})
        m = re.match(r"^/api/trips/(\d+)$", path)
        if m: return self.send(200, delete_trip(int(m.group(1))))
        if path == "/api/team/employee":
            emp = self.body().get("employee", "")
            with db() as c: c.execute("DELETE FROM team_rows WHERE employee=?", (emp,))
            return self.send(200, team_state())
        if path == "/api/team/all":   # uploaded files only – own bills (expenses table) are never touched
            with db() as c: c.execute("DELETE FROM team_rows")
            return self.send(200, team_state())
        if path == "/api/lists":
            b = self.body()
            with db() as c: c.execute("DELETE FROM lists WHERE kind=? AND value=? AND custom=1", (b.get("kind"), b.get("value")))
            return self.send(200, state())
        self.send(404, {"error": "not found"})


def main():
    init_db()
    threading.Thread(target=sync_loop, daemon=True).start()   # does nothing until sync is turned on
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    print(f"Alpex running on http://127.0.0.1:{PORT}")
    if "--open" in sys.argv: webbrowser.open(f"http://127.0.0.1:{PORT}")
    srv.serve_forever()


if __name__ == "__main__":
    main()
