import hashlib
import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from werkzeug.security import generate_password_hash

from backend.audit import log_audit
from backend.sample_assets import ensure_sample_jewellery_images


class Database:
    """Unified database adapter supporting MySQL (PyMySQL) and SQLite demo mode."""

    def __init__(self, config):
        self.config = config
        self.backend = config.DB_BACKEND

    def _connect(self):
        if self.backend == "mysql":
            import pymysql
            import pymysql.cursors

            return pymysql.connect(
                host=self.config.MYSQL_HOST,
                port=self.config.MYSQL_PORT,
                user=self.config.MYSQL_USER,
                password=self.config.MYSQL_PASSWORD,
                database=self.config.MYSQL_DATABASE,
                charset="utf8mb4",
                cursorclass=pymysql.cursors.DictCursor,
                autocommit=True,
            )
        db_path = Path(self.config.SQLITE_PATH)
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    def _adapt_sql(self, sql: str) -> str:
        if self.backend == "mysql":
            return sql.replace("?", "%s")
        return sql

    def query_all(self, sql: str, params: tuple = ()) -> list[dict]:
        conn = self._connect()
        try:
            cur = conn.cursor()
            cur.execute(self._adapt_sql(sql), params)
            rows = cur.fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()

    def query_one(self, sql: str, params: tuple = ()) -> dict | None:
        conn = self._connect()
        try:
            cur = conn.cursor()
            cur.execute(self._adapt_sql(sql), params)
            row = cur.fetchone()
            return dict(row) if row else None
        finally:
            conn.close()

    def execute(self, sql: str, params: tuple = ()) -> int:
        conn = self._connect()
        try:
            cur = conn.cursor()
            cur.execute(self._adapt_sql(sql), params)
            if self.backend != "mysql":
                conn.commit()
            return cur.lastrowid
        finally:
            conn.close()


SQLITE_SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('customer', 'staff', 'admin')),
        phone TEXT NOT NULL,
        email TEXT NOT NULL,
        id_last4 TEXT NOT NULL,
        branch TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS loans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        loan_code TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL,
        staff_id INTEGER NOT NULL,
        branch TEXT NOT NULL,
        requested_amount REAL NOT NULL,
        interest_rate REAL NOT NULL DEFAULT 9.50,
        tenure_months INTEGER NOT NULL DEFAULT 12,
        stage TEXT NOT NULL DEFAULT 'Application Received',
        customer_approved INTEGER NOT NULL DEFAULT 0,
        customer_rejected INTEGER NOT NULL DEFAULT 0,
        face_verified INTEGER NOT NULL DEFAULT 0,
        face_match_score REAL NULL,
        approval_timestamp TEXT NULL,
        purpose TEXT NOT NULL DEFAULT 'Personal / Household Need',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES users(id),
        FOREIGN KEY (staff_id) REFERENCES users(id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS jewellery_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        jewellery_code TEXT NOT NULL UNIQUE,
        loan_id INTEGER NOT NULL,
        customer_id INTEGER NOT NULL,
        item_name TEXT NOT NULL,
        category TEXT NOT NULL,
        weight_grams REAL NOT NULL,
        purity_karat TEXT NOT NULL,
        estimated_value REAL NOT NULL,
        hallmark_tag TEXT NOT NULL,
        photo_path TEXT NULL,
        photo_hash TEXT NULL,
        qr_payload TEXT NOT NULL,
        certificate_number TEXT NOT NULL UNIQUE,
        vault_status TEXT NOT NULL DEFAULT 'In Vault',
        verified_by INTEGER NULL,
        verified_at TEXT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (loan_id) REFERENCES loans(id),
        FOREIGN KEY (customer_id) REFERENCES users(id),
        FOREIGN KEY (verified_by) REFERENCES users(id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS otp_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        loan_id INTEGER NOT NULL,
        customer_id INTEGER NOT NULL,
        otp_code TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (loan_id) REFERENCES loans(id),
        FOREIGN KEY (customer_id) REFERENCES users(id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fraud_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        alert_code TEXT NOT NULL UNIQUE,
        loan_id INTEGER NULL,
        branch TEXT NOT NULL,
        pattern_type TEXT NOT NULL,
        severity TEXT NOT NULL,
        risk_score INTEGER NOT NULL,
        explanation TEXT NOT NULL,
        explanation_ta TEXT NULL,
        status TEXT NOT NULL DEFAULT 'Open',
        investigated_by INTEGER NULL,
        investigation_notes TEXT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (loan_id) REFERENCES loans(id),
        FOREIGN KEY (investigated_by) REFERENCES users(id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS complaints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_code TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL,
        loan_id INTEGER NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Open',
        admin_response TEXT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES users(id),
        FOREIGN KEY (loan_id) REFERENCES loans(id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        notif_type TEXT NOT NULL DEFAULT 'info',
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_id INTEGER NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        details TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TRIGGER IF NOT EXISTS prevent_audit_update
    BEFORE UPDATE ON audit_logs
    BEGIN
        SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be modified.');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
    BEFORE DELETE ON audit_logs
    BEGIN
        SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be deleted.');
    END
    """,
]


def _file_sha256(path: Path) -> str:
    if not path.exists():
        return "sample-hash"
    return hashlib.sha256(path.read_bytes()).hexdigest()[:24]


def init_and_seed_db(db: Database, upload_dir: Path) -> None:
    """Initialize schema (for SQLite) and populate realistic hackathon demo data if empty."""
    ensure_sample_jewellery_images(upload_dir)

    if db.backend == "sqlite":
        conn = db._connect()
        try:
            for stmt in SQLITE_SCHEMA_STATEMENTS:
                conn.execute(stmt)
            # Migrate existing demo DB if loans table lacks face_verified columns
            cols = {row["name"] for row in conn.execute("PRAGMA table_info(loans)").fetchall()}
            if "face_verified" not in cols:
                conn.execute("ALTER TABLE loans ADD COLUMN face_verified INTEGER NOT NULL DEFAULT 0")
            if "face_match_score" not in cols:
                conn.execute("ALTER TABLE loans ADD COLUMN face_match_score REAL NULL")
            conn.execute("UPDATE loans SET face_verified = 1, face_match_score = 98.6 WHERE loan_code = 'GL-2026-1001' AND face_verified = 0")
            conn.commit()
        finally:
            conn.close()

    existing = db.query_one("SELECT COUNT(*) AS cnt FROM users")
    if existing and existing["cnt"] > 0:
        return

    now = datetime.now(timezone.utc)
    def ts_ago(hours=0, minutes=0):
        return (now - timedelta(hours=hours, minutes=minutes)).strftime("%Y-%m-%d %H:%M:%S")

    # 1. Seed Demo Users (Customers, Staff, Admin)
    users_seed = [
        ("priya.kumar", "Customer@123", "Priya Kumar", "customer", "+91-98400-11223", "priya.demo@example.com", "4821", "Chennai T. Nagar"),
        ("ravi.shankar", "Customer@123", "Ravi Shankar", "customer", "+91-98400-44556", "ravi.demo@example.com", "7390", "Madurai Central"),
        ("kavitha.nair", "Customer@123", "Kavitha Nair", "customer", "+91-98400-77889", "kavitha.demo@example.com", "1904", "Coimbatore RS Puram"),
        ("arun.staff", "Staff@123", "Arun Venkatesh", "staff", "+91-94440-20001", "arun.staff@goldguard.demo", "8812", "Chennai T. Nagar"),
        ("meena.staff", "Staff@123", "Meena Sundaram", "staff", "+91-94440-20002", "meena.staff@goldguard.demo", "6634", "Madurai Central"),
        ("lakshmi.admin", "Admin@123", "Lakshmi Narayanan", "admin", "+91-94440-90000", "admin@goldguard.demo", "0001", "Head Office"),
    ]
    user_ids = {}
    for uname, pwd, fname, role, phone, email, id4, branch in users_seed:
        uid = db.execute(
            """
            INSERT INTO users (username, password_hash, full_name, role, phone, email, id_last4, branch, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (uname, generate_password_hash(pwd), fname, role, phone, email, id4, branch, ts_ago(hours=72)),
        )
        user_ids[uname] = uid

    priya = user_ids["priya.kumar"]
    ravi = user_ids["ravi.shankar"]
    kavitha = user_ids["kavitha.nair"]
    arun = user_ids["arun.staff"]
    meena = user_ids["meena.staff"]
    admin_id = user_ids["lakshmi.admin"]

    # 2. Seed Gold Loans across all 4 stages + suspicious cases
    loans_seed = [
        ("GL-2026-1001", priya, arun, "Chennai T. Nagar", 180000.00, 9.25, 12, "Loan Approved", 1, 0, ts_ago(hours=40), "Family Medical & Education"),
        ("GL-2026-1002", priya, arun, "Chennai T. Nagar", 125000.00, 9.50, 12, "Customer Approval", 0, 0, None, "Small Business Working Capital"),
        ("GL-2026-1003", ravi, meena, "Madurai Central", 95000.00, 9.50, 6, "Gold Verified", 0, 0, None, "Agricultural Equipment"),
        ("GL-2026-1004", kavitha, arun, "Coimbatore RS Puram", 210000.00, 9.00, 12, "Application Received", 0, 0, None, "Home Renovation"),
        ("GL-2026-1005", ravi, meena, "Madurai Central", 145000.00, 9.75, 12, "Flagged for Review", 0, 0, None, "Emergency Travel"),
    ]
    loan_ids = {}
    for code, cid, sid, branch, amt, rate, tenure, stage, c_app, c_rej, app_ts, purpose in loans_seed:
        lid = db.execute(
            """
            INSERT INTO loans (loan_code, customer_id, staff_id, branch, requested_amount, interest_rate, tenure_months, stage, customer_approved, customer_rejected, approval_timestamp, purpose, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (code, cid, sid, branch, amt, rate, tenure, stage, c_app, c_rej, app_ts, purpose, ts_ago(hours=36), ts_ago(hours=2)),
        )
        loan_ids[code] = lid

    # 3. Seed Jewellery Records (including one duplicate hallmark / one missing vault discrepancy for AI detection demo)
    samples = upload_dir / "samples"
    jewellery_seed = [
        (
            "JWL-9001", loan_ids["GL-2026-1001"], priya,
            "22K Temple Gold Necklace", "Necklace", 38.50, "22K", 265000.00,
            "HUID-9941", "/static/uploads/samples/necklace.png", _file_sha256(samples / "necklace.png"),
            "CERT-GG-2026-9001", "In Vault", arun, ts_ago(hours=42),
        ),
        (
            "JWL-9002", loan_ids["GL-2026-1002"], priya,
            "22K Carved Gold Bangles (Pair)", "Bangles", 24.00, "22K", 168000.00,
            "HUID-7720", "/static/uploads/samples/bangles.png", _file_sha256(samples / "bangles.png"),
            "CERT-GG-2026-9002", "In Vault", arun, ts_ago(hours=5),
        ),
        (
            "JWL-9003", loan_ids["GL-2026-1003"], ravi,
            "22K Rope Gold Chain", "Chain", 18.20, "22K", 126000.00,
            "HUID-5508", "/static/uploads/samples/chain.png", _file_sha256(samples / "chain.png"),
            "CERT-GG-2026-9003", "In Vault", meena, ts_ago(hours=3),
        ),
        (
            "JWL-9004", loan_ids["GL-2026-1005"], ravi,
            "24K Sovereign Gold Coins (4x)", "Coins", 32.00, "24K", 240000.00,
            "HUID-5508", "/static/uploads/samples/coins.png", _file_sha256(samples / "coins.png"),
            "CERT-GG-2026-9004", "Missing / Discrepancy", meena, ts_ago(hours=2),
        ),
    ]
    for jcode, lid, cid, iname, cat, wt, pur, val, tag, ppath, phash, cert, vstat, vby, vat in jewellery_seed:
        payload = json.dumps({
            "cert": cert,
            "jewellery_code": jcode,
            "loan_id": lid,
            "weight_g": wt,
            "purity": pur,
            "hallmark": tag,
            "system": "GoldGuard AI Demo",
        })
        db.execute(
            """
            INSERT INTO jewellery_records
                (jewellery_code, loan_id, customer_id, item_name, category, weight_grams, purity_karat, estimated_value, hallmark_tag, photo_path, photo_hash, qr_payload, certificate_number, vault_status, verified_by, verified_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (jcode, lid, cid, iname, cat, wt, pur, val, tag, ppath, phash, payload, cert, vstat, vby, vat, vat),
        )

    # 4. Seed Simulated OTP for Priya's pending loan GL-2026-1002
    otp_exp = (now + timedelta(hours=24)).strftime("%Y-%m-%d %H:%M:%S")
    db.execute(
        """
        INSERT INTO otp_requests (loan_id, customer_id, otp_code, verified, expires_at, created_at)
        VALUES (?, ?, ?, 0, ?, ?)
        """,
        (loan_ids["GL-2026-1002"], priya, "482910", otp_exp, ts_ago(minutes=25)),
    )

    # 5. Seed Notifications
    notifs = [
        (priya, "Action Required: Approve Gold Loan GL-2026-1002",
         "Your 22K Carved Gold Bangles (24.0g) are verified. Simulated OTP: 482910. Please verify your identity and approve or reject this ₹1,25,000 loan.",
         "otp", 0, ts_ago(minutes=25)),
        (priya, "Loan GL-2026-1001 Approved & Protected",
         "Your gold loan GL-2026-1001 (₹1,80,000) was approved after your OTP confirmation. Digital Gold Certificate CERT-GG-2026-9001 is ready.",
         "success", 1, ts_ago(hours=40)),
        (ravi, "Jewellery Verified for GL-2026-1003",
         "22K Rope Gold Chain (18.2g) verified at Madurai Central. Staff will send your approval OTP shortly.",
         "info", 0, ts_ago(hours=3)),
        (admin_id, "Demo AI Alert: Duplicate Hallmark & Vault Discrepancy",
         "Loan GL-2026-1005 (Madurai Central) shares hallmark HUID-5508 and has a vault inventory discrepancy.",
         "danger", 0, ts_ago(hours=1)),
    ]
    for uid, title, msg, ntype, is_read, cts in notifs:
        db.execute(
            """
            INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (uid, title, msg, ntype, is_read, cts),
        )

    # 6. Seed Fraud Alerts (Demo AI Predictions)
    alerts = [
        (
            "ALT-2026-01", loan_ids["GL-2026-1005"], "Madurai Central",
            "Duplicate Jewellery Record", "Critical", 92,
            "Demo AI Prediction: Hallmark tag HUID-5508 on loan GL-2026-1005 matches an existing pledged item (JWL-9003 / GL-2026-1003). The same gold item may have been pledged twice.",
            "டெமோ AI கணிப்பு: கடன் GL-2026-1005 இல் உள்ள ஹால்மார்க் எண் HUID-5508 ஏற்கனவே உள்ள JWL-9003 உடன் பொருந்துகிறது.",
            "Open", None, None, ts_ago(hours=2),
        ),
        (
            "ALT-2026-02", loan_ids["GL-2026-1005"], "Madurai Central",
            "Missing Gold Inventory", "High", 86,
            "Demo AI Prediction: Jewellery JWL-9004 (32.0g 24K Coins) is marked 'Missing / Discrepancy' in vault reconciliation for loan GL-2026-1005.",
            "டெமோ AI கணிப்பு: JWL-9004 (32.0g தங்க நாணயங்கள்) பெட்டகப் பதிவில் காணவில்லை / முரண்பாடு எனக் குறிக்கப்பட்டுள்ளது.",
            "Investigating", admin_id, "Branch manager contacted to recount Tray B-14.", ts_ago(hours=1),
        ),
        (
            "ALT-2026-03", loan_ids["GL-2026-1002"], "Chennai T. Nagar",
            "Pending Customer Approval Watch", "Low", 28,
            "Demo AI Prediction: Loan GL-2026-1002 is awaiting customer OTP confirmation. Funds remain locked until Priya Kumar approves.",
            "டெமோ AI கணிப்பு: கடன் GL-2026-1002 வாடிக்கையாளர் OTP ஒப்புதலுக்காகக் காத்திருக்கிறது.",
            "Open", None, None, ts_ago(minutes=20),
        ),
    ]
    for acode, lid, branch, ptype, sev, score, exp, exp_ta, status, inv_by, notes, cts in alerts:
        db.execute(
            """
            INSERT INTO fraud_alerts (alert_code, loan_id, branch, pattern_type, severity, risk_score, explanation, explanation_ta, status, investigated_by, investigation_notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (acode, lid, branch, ptype, sev, score, exp, exp_ta, status, inv_by, notes, cts, cts),
        )

    # 7. Seed Sample Complaint
    db.execute(
        """
        INSERT INTO complaints (ticket_code, customer_id, loan_id, category, description, status, admin_response, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            "CMP-2026-01",
            ravi,
            loan_ids["GL-2026-1005"],
            "Unauthorized Loan Request",
            "I received a message about GL-2026-1005 for 24K coins, but I never visited the branch today. Please freeze this loan.",
            "Under Review",
            "Loan GL-2026-1005 has been frozen under 'Flagged for Review' and assigned to Head Office Fraud Desk.",
            ts_ago(hours=1),
        ),
    )

    # 8. Seed Immutable Hash-Chained Audit Logs
    audit_events = [
        (arun, "Arun Venkatesh", "staff", "LOAN_APPLICATION_CREATED", "loan", "GL-2026-1001", "Registered gold loan application ₹1,80,000 for Priya Kumar at Chennai T. Nagar.", ts_ago(hours=44)),
        (arun, "Arun Venkatesh", "staff", "JEWELLERY_VERIFIED", "jewellery", "JWL-9001", "Verified 38.5g 22K Temple Gold Necklace (HUID-9941) and generated certificate CERT-GG-2026-9001.", ts_ago(hours=42)),
        (priya, "Priya Kumar", "customer", "CUSTOMER_OTP_APPROVED", "loan", "GL-2026-1001", "Customer verified identity & OTP and approved loan GL-2026-1001.", ts_ago(hours=40)),
        (arun, "Arun Venkatesh", "staff", "LOAN_APPLICATION_CREATED", "loan", "GL-2026-1002", "Registered gold loan application ₹1,25,000 for Priya Kumar at Chennai T. Nagar.", ts_ago(hours=6)),
        (arun, "Arun Venkatesh", "staff", "JEWELLERY_VERIFIED", "jewellery", "JWL-9002", "Verified 24.0g 22K Carved Gold Bangles (HUID-7720) and sent simulated OTP 482910.", ts_ago(minutes=25)),
        (meena, "Meena Sundaram", "staff", "JEWELLERY_VERIFIED", "jewellery", "JWL-9004", "Recorded 32.0g 24K Sovereign Coins under GL-2026-1005; AI flagged duplicate hallmark HUID-5508.", ts_ago(hours=2)),
        (ravi, "Ravi Shankar", "customer", "COMPLAINT_SUBMITTED", "complaint", "CMP-2026-01", "Customer reported unauthorized loan request GL-2026-1005.", ts_ago(hours=1)),
    ]
    for actor_id, aname, arole, action, ttype, tid, details, cts in audit_events:
        log_audit(db, actor_id, aname, arole, action, ttype, tid, details, created_at=cts)
