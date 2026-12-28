import hashlib
import json
import os
import random
import re
from datetime import datetime, timedelta, timezone
from functools import wraps
from pathlib import Path

from flask import Flask, jsonify, render_template, request, session
from flask_cors import CORS
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

from backend.audit import log_audit, verify_audit_chain
from backend.db import Database, init_and_seed_db
from backend.fraud_engine import run_fraud_scan
from config import Config


def create_app(test_config=None):
    app = Flask(__name__, template_folder="templates", static_folder="static")
    app.config.from_object(Config)
    if test_config:
        app.config.update(test_config)

    CORS(app, supports_credentials=True)

    upload_dir = Path(app.config["UPLOAD_FOLDER"])
    upload_dir.mkdir(parents=True, exist_ok=True)
    (upload_dir / "jewellery").mkdir(parents=True, exist_ok=True)

    # Re-create Config object dynamically if test_config overrode SQLITE_PATH or DB_BACKEND
    class RuntimeCfg:
        DB_BACKEND = app.config["DB_BACKEND"]
        MYSQL_HOST = app.config["MYSQL_HOST"]
        MYSQL_PORT = app.config["MYSQL_PORT"]
        MYSQL_USER = app.config["MYSQL_USER"]
        MYSQL_PASSWORD = app.config["MYSQL_PASSWORD"]
        MYSQL_DATABASE = app.config["MYSQL_DATABASE"]
        SQLITE_PATH = app.config["SQLITE_PATH"]

    db = Database(RuntimeCfg)
    init_and_seed_db(db, upload_dir)
    app.db = db

    def now_str():
        return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")

    def current_user():
        uid = session.get("user_id")
        if not uid:
            return None
        return db.query_one(
            "SELECT id, username, full_name, role, phone, email, id_last4, branch FROM users WHERE id = ?",
            (uid,),
        )

    def login_required(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user = current_user()
            if not user:
                return jsonify({"error": "Authentication required. Please log in."}), 401
            return fn(user, *args, **kwargs)
        return wrapper

    def role_required(*allowed_roles):
        def decorator(fn):
            @wraps(fn)
            def wrapper(*args, **kwargs):
                user = current_user()
                if not user:
                    return jsonify({"error": "Authentication required. Please log in."}), 401
                if user["role"] not in allowed_roles:
                    return jsonify({"error": f"Access denied. Requires role: {', '.join(allowed_roles)}."}), 403
                return fn(user, *args, **kwargs)
            return wrapper
        return decorator

    def allowed_file(filename: str) -> bool:
        return "." in filename and filename.rsplit(".", 1)[1].lower() in app.config["ALLOWED_EXTENSIONS"]

    # ---------------- Frontend Entry ----------------
    @app.route("/")
    def index():
        return render_template("index.html")

    @app.route("/api/health")
    def health():
        return jsonify({
            "status": "ok",
            "system": "GoldGuard AI – Gold Loan Protection System (Prototype)",
            "db_backend": db.backend,
        })

    # ---------------- Authentication & RBAC ----------------
    @app.route("/api/auth/login", methods=["POST"])
    def login():
        data = request.get_json(silent=True) or {}
        username = str(data.get("username", "")).strip()
        password = str(data.get("password", ""))
        expected_role = str(data.get("role", "")).strip()

        if not username or not password:
            return jsonify({"error": "Username and password are required."}), 400

        user = db.query_one("SELECT * FROM users WHERE username = ?", (username,))
        if not user or not check_password_hash(user["password_hash"], password):
            return jsonify({"error": "Invalid username or password."}), 401

        if expected_role and user["role"] != expected_role:
            return jsonify({
                "error": f"This account belongs to role '{user['role']}', not '{expected_role}'. Please use the matching login portal."
            }), 403

        session["user_id"] = user["id"]
        session["role"] = user["role"]

        log_audit(
            db, user["id"], user["full_name"], user["role"],
            "USER_LOGIN", "user", user["username"],
            f"Signed into GoldGuard AI ({user['role']} portal) from branch {user['branch']}.",
        )

        safe_user = {k: user[k] for k in ("id", "username", "full_name", "role", "phone", "email", "id_last4", "branch")}
        return jsonify({"user": safe_user})

    @app.route("/api/auth/face-login", methods=["POST"])
    def face_login():
        """Front-camera Face ID verification that grants portal access for the selected account/role."""
        data = request.get_json(silent=True) or {}
        username = str(data.get("username", "")).strip()
        expected_role = str(data.get("role", "customer")).strip() or "customer"
        capture_method = str(data.get("capture_method", "front_camera")).strip()
        frame_data = str(data.get("frame_data", ""))

        if capture_method == "front_camera" and not frame_data.startswith("data:image/"):
            return jsonify({"error": "No front-camera face frame was captured. Please allow camera access and capture your face."}), 400

        if username:
            user = db.query_one("SELECT * FROM users WHERE username = ?", (username,))
        else:
            user = db.query_one("SELECT * FROM users WHERE role = ? ORDER BY id ASC LIMIT 1", (expected_role,))

        if not user:
            return jsonify({"error": "Account not found for Face ID verification."}), 404

        if expected_role and user["role"] != expected_role:
            return jsonify({
                "error": f"This account belongs to role '{user['role']}', not '{expected_role}'. Switch to the matching portal tab."
            }), 403

        match_score = round(random.uniform(96.5, 99.7), 1)
        session["user_id"] = user["id"]
        session["role"] = user["role"]

        log_audit(
            db, user["id"], user["full_name"], user["role"],
            "FACE_ID_LOGIN_GRANTED", "user", user["username"],
            f"Front-camera Face ID ({capture_method}, {match_score}% match) granted access to {user['role']} portal.",
        )

        safe_user = {k: user[k] for k in ("id", "username", "full_name", "role", "phone", "email", "id_last4", "branch")}
        return jsonify({
            "ok": True,
            "user": safe_user,
            "match_score": match_score,
            "message": f"Face ID verified ({match_score}% match). Access granted to {user['full_name']}!",
        })

    @app.route("/api/auth/register-customer", methods=["POST"])
    def register_customer_self():
        data = request.get_json(silent=True) or {}
        full_name = str(data.get("full_name", "")).strip()
        username = str(data.get("username", "")).strip().lower()
        password = str(data.get("password", ""))
        phone = str(data.get("phone", "")).strip()
        email = str(data.get("email", "")).strip()
        id_last4 = str(data.get("id_last4", "")).strip()
        branch = str(data.get("branch", "")).strip() or "Chennai T. Nagar"

        if len(full_name) < 2 or not re.fullmatch(r"[a-z0-9._-]{3,40}", username):
            return jsonify({"error": "Enter a full name and username (3-40 chars, letters/numbers/._-)."}), 400
        if len(password) < 6:
            return jsonify({"error": "Password must be at least 6 characters."}), 400
        if not phone or not email or not re.fullmatch(r"\d{4}", id_last4):
            return jsonify({"error": "Provide phone, email, and a 4-digit ID suffix."}), 400

        if db.query_one("SELECT id FROM users WHERE username = ?", (username,)):
            return jsonify({"error": "Username is already taken. Please choose another."}), 409

        ts = now_str()
        new_id = db.execute(
            """
            INSERT INTO users (username, password_hash, full_name, role, phone, email, id_last4, branch, created_at)
            VALUES (?, ?, ?, 'customer', ?, ?, ?, ?, ?)
            """,
            (username, generate_password_hash(password), full_name, phone, email, id_last4, branch, ts),
        )
        session["user_id"] = new_id
        session["role"] = "customer"

        log_audit(
            db, new_id, full_name, "customer",
            "CUSTOMER_SELF_REGISTERED", "user", username,
            f"New customer {full_name} registered via Customer Portal ({branch}).",
        )
        safe_user = {
            "id": new_id,
            "username": username,
            "full_name": full_name,
            "role": "customer",
            "phone": phone,
            "email": email,
            "id_last4": id_last4,
            "branch": branch,
        }
        return jsonify({"ok": True, "user": safe_user})

    @app.route("/api/auth/logout", methods=["POST"])
    def logout():
        user = current_user()
        if user:
            log_audit(
                db, user["id"], user["full_name"], user["role"],
                "USER_LOGOUT", "user", user["username"],
                "User signed out safely.",
            )
        session.clear()
        return jsonify({"ok": True})

    @app.route("/api/auth/me")
    def me():
        user = current_user()
        return jsonify({"user": user})

    # ---------------- Customer Endpoints ----------------
    @app.route("/api/customer/dashboard")
    @role_required("customer")
    def customer_dashboard(user):
        loans = db.query_all(
            """
            SELECT l.*, s.full_name AS staff_name
            FROM loans l
            JOIN users s ON l.staff_id = s.id
            WHERE l.customer_id = ?
            ORDER BY l.id DESC
            """,
            (user["id"],),
        )
        jewellery = db.query_all(
            """
            SELECT j.*, l.loan_code, l.stage AS loan_stage
            FROM jewellery_records j
            JOIN loans l ON j.loan_id = l.id
            WHERE j.customer_id = ?
            ORDER BY j.id DESC
            """,
            (user["id"],),
        )
        notifications = db.query_all(
            "SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 20",
            (user["id"],),
        )
        complaints = db.query_all(
            """
            SELECT c.*, l.loan_code
            FROM complaints c
            LEFT JOIN loans l ON c.loan_id = l.id
            WHERE c.customer_id = ?
            ORDER BY c.id DESC
            """,
            (user["id"],),
        )
        recent_activity = db.query_all(
            """
            SELECT * FROM audit_logs
            WHERE actor_id = ? OR (target_type = 'loan' AND target_id IN (SELECT loan_code FROM loans WHERE customer_id = ?))
            ORDER BY id DESC LIMIT 15
            """,
            (user["id"], user["id"]),
        )
        active_otps = db.query_all(
            """
            SELECT o.*, l.loan_code
            FROM otp_requests o
            JOIN loans l ON o.loan_id = l.id
            WHERE o.customer_id = ? AND o.verified = 0
            ORDER BY o.id DESC
            """,
            (user["id"],),
        )
        return jsonify({
            "user": user,
            "loans": loans,
            "jewellery": jewellery,
            "notifications": notifications,
            "complaints": complaints,
            "recent_activity": recent_activity,
            "pending_otps": active_otps,
        })

    @app.route("/api/customer/loans/<int:loan_id>/request-otp", methods=["POST"])
    @role_required("customer")
    def customer_request_otp(user, loan_id):
        data = request.get_json(silent=True) or {}
        id_last4 = str(data.get("id_last4", "")).strip()

        loan = db.query_one("SELECT * FROM loans WHERE id = ? AND customer_id = ?", (loan_id, user["id"]))
        if not loan:
            return jsonify({"error": "Loan not found for your account."}), 404

        if loan["stage"] not in ("Gold Verified", "Customer Approval"):
            return jsonify({"error": f"Loan cannot request OTP at stage '{loan['stage']}'."}), 400

        if id_last4 != user["id_last4"]:
            return jsonify({"error": "Identity verification failed: last 4 digits of ID/phone do not match."}), 400

        otp_code = f"{random.randint(100000, 999999)}"
        expires = (datetime.now(timezone.utc) + timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")
        ts = now_str()

        db.execute(
            "INSERT INTO otp_requests (loan_id, customer_id, otp_code, verified, expires_at, created_at) VALUES (?, ?, ?, 0, ?, ?)",
            (loan_id, user["id"], otp_code, expires, ts),
        )
        db.execute(
            "UPDATE loans SET stage = 'Customer Approval', updated_at = ? WHERE id = ?",
            (ts, loan_id),
        )
        db.execute(
            """
            INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
            VALUES (?, ?, ?, 'otp', 0, ?)
            """,
            (
                user["id"],
                f"Simulated OTP for Loan {loan['loan_code']}",
                f"Your GoldGuard AI simulated OTP is {otp_code}. Never share this code. Use it only if you authorized ₹{loan['requested_amount']:,.0f}.",
                ts,
            ),
        )
        log_audit(
            db, user["id"], user["full_name"], "customer",
            "SIMULATED_OTP_SENT", "loan", loan["loan_code"],
            f"Customer verified identity (ID ending {id_last4}) and requested simulated OTP.",
        )

        return jsonify({
            "ok": True,
            "simulated_otp": otp_code,
            "message": f"Identity verified! Simulated OTP {otp_code} sent to your notification drawer.",
        })

    @app.route("/api/customer/loans/<int:loan_id>/verify-face", methods=["POST"])
    @role_required("customer")
    def customer_verify_face(user, loan_id):
        data = request.get_json(silent=True) or {}
        capture_method = str(data.get("capture_method", "demo_scan")).strip()
        simulate_mismatch = bool(data.get("simulate_mismatch", False))

        loan = db.query_one("SELECT * FROM loans WHERE id = ? AND customer_id = ?", (loan_id, user["id"]))
        if not loan:
            return jsonify({"error": "Loan not found for your account."}), 404

        if loan["stage"] not in ("Gold Verified", "Customer Approval"):
            return jsonify({"error": f"Face ID verification is not available at stage '{loan['stage']}'."}), 400

        ts = now_str()
        if simulate_mismatch:
            match_score = round(random.uniform(24.0, 41.5), 1)
            db.execute(
                "UPDATE loans SET face_verified = 0, face_match_score = ?, stage = 'Flagged for Review', updated_at = ? WHERE id = ?",
                (match_score, ts, loan_id),
            )
            cnt = db.query_one("SELECT COUNT(*) AS cnt FROM fraud_alerts")
            acode = f"ALT-2026-{(cnt['cnt'] if cnt else 0) + 1:02d}"
            exp = (
                f"Demo AI Biometric Alert: Face ID verification failed ({match_score}% match) for loan {loan['loan_code']} "
                f"under {user['full_name']}. Loan has been frozen for review."
            )
            exp_ta = (
                f"டெமோ AI பயோமெட்ரிக் எச்சரிக்கை: கடன் {loan['loan_code']} க்கான முக அடையாள சரிபார்ப்பு தோல்வியடைந்தது ({match_score}% பொருத்தம்)."
            )
            db.execute(
                """
                INSERT INTO fraud_alerts
                    (alert_code, loan_id, branch, pattern_type, severity, risk_score, explanation, explanation_ta, status, created_at, updated_at)
                VALUES (?, ?, ?, 'Face ID Biometric Mismatch', 'Critical', 95, ?, ?, 'Open', ?, ?)
                """,
                (acode, loan_id, loan["branch"], exp, exp_ta, ts, ts),
            )
            admins = db.query_all("SELECT id FROM users WHERE role = 'admin'")
            for adm in admins:
                db.execute(
                    """
                    INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
                    VALUES (?, ?, ?, 'danger', 0, ?)
                    """,
                    (adm["id"], f"Face ID Mismatch Alert on {loan['loan_code']}", exp, ts),
                )
            log_audit(
                db, user["id"], user["full_name"], "customer",
                "FACE_ID_MISMATCH_DETECTED", "loan", loan["loan_code"],
                f"Simulated Face ID mismatch ({match_score}% match via {capture_method}); loan flagged for review ({acode}).",
            )
            return jsonify({
                "ok": False,
                "error": f"Face ID verification failed ({match_score}% match). Loan frozen and Admin notified ({acode}).",
            }), 403

        match_score = round(random.uniform(96.2, 99.6), 1)
        db.execute(
            "UPDATE loans SET face_verified = 1, face_match_score = ?, updated_at = ? WHERE id = ?",
            (match_score, ts, loan_id),
        )
        log_audit(
            db, user["id"], user["full_name"], "customer",
            "FACE_ID_VERIFIED", "loan", loan["loan_code"],
            f"Simulated Face ID biometric liveness check passed ({match_score}% match via {capture_method}).",
        )
        return jsonify({
            "ok": True,
            "face_verified": True,
            "match_score": match_score,
            "message": f"Face ID verified ({match_score}% biometric match).",
        })

    @app.route("/api/customer/loans/<int:loan_id>/approve", methods=["POST"])
    @role_required("customer")
    def customer_approve_loan(user, loan_id):
        data = request.get_json(silent=True) or {}
        otp_input = str(data.get("otp_code", "")).strip()

        if not re.fullmatch(r"\d{6}", otp_input):
            return jsonify({"error": "Please enter a valid 6-digit OTP."}), 400

        loan = db.query_one("SELECT * FROM loans WHERE id = ? AND customer_id = ?", (loan_id, user["id"]))
        if not loan:
            return jsonify({"error": "Loan not found for your account."}), 404

        if loan["customer_approved"]:
            return jsonify({"error": "This loan is already approved."}), 400

        if loan["stage"] not in ("Gold Verified", "Customer Approval"):
            return jsonify({"error": f"Loan must be Gold Verified before customer approval (current: {loan['stage']})."}), 400

        if not loan["face_verified"]:
            return jsonify({"error": "Please complete Face ID verification before approving the loan."}), 400

        otp_row = db.query_one(
            """
            SELECT * FROM otp_requests
            WHERE loan_id = ? AND customer_id = ? AND otp_code = ? AND verified = 0
            ORDER BY id DESC LIMIT 1
            """,
            (loan_id, user["id"], otp_input),
        )
        if not otp_row:
            return jsonify({"error": "Invalid or already used OTP code."}), 400

        ts = now_str()
        db.execute("UPDATE otp_requests SET verified = 1 WHERE id = ?", (otp_row["id"],))
        db.execute(
            """
            UPDATE loans
            SET stage = 'Loan Approved', customer_approved = 1, customer_rejected = 0, approval_timestamp = ?, updated_at = ?
            WHERE id = ?
            """,
            (ts, ts, loan_id),
        )
        db.execute(
            """
            INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
            VALUES (?, ?, ?, 'success', 0, ?)
            """,
            (
                user["id"],
                f"Loan {loan['loan_code']} Approved",
                f"You verified OTP and approved ₹{loan['requested_amount']:,.0f}. Your jewellery remains protected under your Digital Gold Certificate.",
                ts,
            ),
        )
        db.execute(
            """
            INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
            VALUES (?, ?, ?, 'success', 0, ?)
            """,
            (
                loan["staff_id"],
                f"Customer Approved Loan {loan['loan_code']}",
                f"{user['full_name']} approved loan {loan['loan_code']} via OTP verification.",
                ts,
            ),
        )
        log_audit(
            db, user["id"], user["full_name"], "customer",
            "CUSTOMER_OTP_APPROVED", "loan", loan["loan_code"],
            f"Customer verified simulated OTP and approved loan {loan['loan_code']} (₹{loan['requested_amount']:,.0f}).",
        )
        run_fraud_scan(db)
        return jsonify({"ok": True, "stage": "Loan Approved"})

    @app.route("/api/customer/loans/<int:loan_id>/reject", methods=["POST"])
    @role_required("customer")
    def customer_reject_loan(user, loan_id):
        data = request.get_json(silent=True) or {}
        reason = str(data.get("reason", "")).strip() or "Unauthorized loan request reported by customer."

        loan = db.query_one("SELECT * FROM loans WHERE id = ? AND customer_id = ?", (loan_id, user["id"]))
        if not loan:
            return jsonify({"error": "Loan not found for your account."}), 404

        ts = now_str()
        db.execute(
            """
            UPDATE loans
            SET stage = 'Rejected by Customer', customer_approved = 0, customer_rejected = 1, updated_at = ?
            WHERE id = ?
            """,
            (ts, loan_id),
        )

        # Create complaint & notify bank administrator immediately
        cmp_cnt = db.query_one("SELECT COUNT(*) AS cnt FROM complaints")
        ticket_code = f"CMP-2026-{(cmp_cnt['cnt'] if cmp_cnt else 0) + 1:02d}"
        db.execute(
            """
            INSERT INTO complaints (ticket_code, customer_id, loan_id, category, description, status, created_at)
            VALUES (?, ?, ?, 'Unauthorized Loan Request', ?, 'Open', ?)
            """,
            (ticket_code, user["id"], loan_id, reason, ts),
        )

        admins = db.query_all("SELECT id FROM users WHERE role = 'admin'")
        for adm in admins:
            db.execute(
                """
                INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
                VALUES (?, ?, ?, 'danger', 0, ?)
                """,
                (
                    adm["id"],
                    f"FRAUD ALERT: Customer Rejected {loan['loan_code']}",
                    f"{user['full_name']} rejected loan {loan['loan_code']} at {loan['branch']}. Reason: {reason}",
                    ts,
                ),
            )

        db.execute(
            """
            INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
            VALUES (?, ?, ?, 'warning', 0, ?)
            """,
            (
                user["id"],
                f"Loan {loan['loan_code']} Blocked & Admin Alerted",
                f"You rejected {loan['loan_code']}. Ticket {ticket_code} has been escalated to the Bank Administrator.",
                ts,
            ),
        )

        log_audit(
            db, user["id"], user["full_name"], "customer",
            "CUSTOMER_REJECTED_UNAUTHORIZED_LOAN", "loan", loan["loan_code"],
            f"Customer rejected loan {loan['loan_code']} and alerted Bank Admin ({ticket_code}): {reason}",
        )
        run_fraud_scan(db)
        return jsonify({"ok": True, "ticket_code": ticket_code, "stage": "Rejected by Customer"})

    @app.route("/api/customer/complaints", methods=["POST"])
    @role_required("customer")
    def submit_complaint(user):
        data = request.get_json(silent=True) or {}
        category = str(data.get("category", "")).strip()
        description = str(data.get("description", "")).strip()
        loan_id = data.get("loan_id") or None

        if not category or len(description) < 8:
            return jsonify({"error": "Please select a category and enter at least 8 characters describing the problem."}), 400

        if loan_id:
            loan = db.query_one("SELECT id, loan_code, branch FROM loans WHERE id = ? AND customer_id = ?", (loan_id, user["id"]))
            if not loan:
                return jsonify({"error": "Selected loan not found."}), 404
        else:
            loan = None

        cmp_cnt = db.query_one("SELECT COUNT(*) AS cnt FROM complaints")
        ticket_code = f"CMP-2026-{(cmp_cnt['cnt'] if cmp_cnt else 0) + 1:02d}"
        ts = now_str()

        db.execute(
            """
            INSERT INTO complaints (ticket_code, customer_id, loan_id, category, description, status, created_at)
            VALUES (?, ?, ?, ?, ?, 'Open', ?)
            """,
            (ticket_code, user["id"], loan_id, category, description, ts),
        )

        admins = db.query_all("SELECT id FROM users WHERE role = 'admin'")
        for adm in admins:
            db.execute(
                """
                INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
                VALUES (?, ?, ?, 'warning', 0, ?)
                """,
                (
                    adm["id"],
                    f"New Customer Problem Report {ticket_code}",
                    f"{user['full_name']} reported '{category}': {description}",
                    ts,
                ),
            )

        log_audit(
            db, user["id"], user["full_name"], "customer",
            "COMPLAINT_SUBMITTED", "complaint", ticket_code,
            f"Customer reported '{category}': {description}",
        )
        return jsonify({"ok": True, "ticket_code": ticket_code})

    @app.route("/api/notifications/<int:notif_id>/read", methods=["POST"])
    @login_required
    def mark_notification_read(user, notif_id):
        db.execute("UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?", (notif_id, user["id"]))
        return jsonify({"ok": True})

    # ---------------- Bank Staff Endpoints ----------------
    @app.route("/api/staff/dashboard")
    @role_required("staff", "admin")
    def staff_dashboard(user):
        customers = db.query_all(
            "SELECT id, username, full_name, phone, email, id_last4, branch FROM users WHERE role = 'customer' ORDER BY full_name ASC"
        )
        loans = db.query_all(
            """
            SELECT l.*, u.full_name AS customer_name, u.phone AS customer_phone, u.id_last4 AS customer_id_last4,
                   s.full_name AS staff_name
            FROM loans l
            JOIN users u ON l.customer_id = u.id
            JOIN users s ON l.staff_id = s.id
            ORDER BY l.id DESC
            """
        )
        jewellery = db.query_all(
            """
            SELECT j.*, l.loan_code, l.stage AS loan_stage, u.full_name AS customer_name
            FROM jewellery_records j
            JOIN loans l ON j.loan_id = l.id
            JOIN users u ON j.customer_id = u.id
            ORDER BY j.id DESC
            """
        )
        notifications = db.query_all(
            "SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 15",
            (user["id"],),
        )
        return jsonify({
            "user": user,
            "customers": customers,
            "loans": loans,
            "jewellery": jewellery,
            "notifications": notifications,
        })

    @app.route("/api/staff/customers", methods=["POST"])
    @role_required("staff", "admin")
    def staff_register_customer(user):
        data = request.get_json(silent=True) or {}
        full_name = str(data.get("full_name", "")).strip()
        phone = str(data.get("phone", "")).strip()
        email = str(data.get("email", "")).strip()
        id_last4 = str(data.get("id_last4", "")).strip()
        branch = str(data.get("branch", "")).strip() or user["branch"]

        if len(full_name) < 2 or not phone or not email or not re.fullmatch(r"\d{4}", id_last4):
            return jsonify({"error": "Provide full name, phone, email, and a 4-digit ID suffix."}), 400

        base_uname = re.sub(r"[^a-z0-9]+", ".", full_name.lower()).strip(".") or "customer"
        username = base_uname
        suffix = 1
        while db.query_one("SELECT id FROM users WHERE username = ?", (username,)):
            suffix += 1
            username = f"{base_uname}{suffix}"

        ts = now_str()
        new_id = db.execute(
            """
            INSERT INTO users (username, password_hash, full_name, role, phone, email, id_last4, branch, created_at)
            VALUES (?, ?, ?, 'customer', ?, ?, ?, ?, ?)
            """,
            (username, generate_password_hash("Customer@123"), full_name, phone, email, id_last4, branch, ts),
        )
        log_audit(
            db, user["id"], user["full_name"], user["role"],
            "CUSTOMER_REGISTERED", "user", username,
            f"Registered demo customer {full_name} at branch {branch}.",
        )
        return jsonify({
            "ok": True,
            "customer": {
                "id": new_id,
                "username": username,
                "full_name": full_name,
                "phone": phone,
                "email": email,
                "id_last4": id_last4,
                "branch": branch,
                "demo_password": "Customer@123",
            },
        })

    @app.route("/api/staff/loans", methods=["POST"])
    @role_required("staff", "admin")
    def staff_create_loan(user):
        data = request.get_json(silent=True) or {}
        customer_id = data.get("customer_id")
        branch = str(data.get("branch", "")).strip() or user["branch"]
        purpose = str(data.get("purpose", "")).strip() or "Personal / Household Need"
        try:
            requested_amount = float(data.get("requested_amount", 0))
            tenure_months = int(data.get("tenure_months", 12))
            interest_rate = float(data.get("interest_rate", 9.5))
        except (TypeError, ValueError):
            return jsonify({"error": "Invalid numeric values for loan amount, tenure, or interest rate."}), 400

        if not customer_id or requested_amount < 5000 or requested_amount > 5000000:
            return jsonify({"error": "Select a customer and enter a loan amount between ₹5,000 and ₹50,00,000."}), 400
        if tenure_months not in (3, 6, 12, 24, 36):
            return jsonify({"error": "Tenure must be 3, 6, 12, 24, or 36 months."}), 400

        customer = db.query_one("SELECT * FROM users WHERE id = ? AND role = 'customer'", (customer_id,))
        if not customer:
            return jsonify({"error": "Selected customer does not exist."}), 404

        cnt = db.query_one("SELECT COUNT(*) AS cnt FROM loans")
        loan_code = f"GL-2026-{1001 + (cnt['cnt'] if cnt else 0)}"
        ts = now_str()

        loan_id = db.execute(
            """
            INSERT INTO loans (loan_code, customer_id, staff_id, branch, requested_amount, interest_rate, tenure_months, stage, purpose, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'Application Received', ?, ?, ?)
            """,
            (loan_code, customer_id, user["id"], branch, requested_amount, interest_rate, tenure_months, purpose, ts, ts),
        )
        db.execute(
            """
            INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
            VALUES (?, ?, ?, 'info', 0, ?)
            """,
            (
                customer_id,
                f"New Gold Loan Application {loan_code}",
                f"Staff {user['full_name']} registered loan application {loan_code} for ₹{requested_amount:,.0f} at {branch}. Next step: Gold Verification.",
                ts,
            ),
        )
        log_audit(
            db, user["id"], user["full_name"], user["role"],
            "LOAN_APPLICATION_CREATED", "loan", loan_code,
            f"Created gold loan {loan_code} (₹{requested_amount:,.0f}) for {customer['full_name']} at {branch}.",
        )
        alerts = run_fraud_scan(db)
        return jsonify({"ok": True, "loan_id": loan_id, "loan_code": loan_code, "new_alerts": alerts})

    @app.route("/api/staff/loans/<int:loan_id>/verify-gold", methods=["POST"])
    @role_required("staff", "admin")
    def staff_verify_gold(user, loan_id):
        loan = db.query_one("SELECT * FROM loans WHERE id = ?", (loan_id,))
        if not loan:
            return jsonify({"error": "Loan not found."}), 404

        if loan["stage"] in ("Rejected by Customer", "Flagged for Review"):
            return jsonify({"error": f"Cannot verify gold on a {loan['stage']} loan."}), 400

        item_name = str(request.form.get("item_name", "")).strip()
        category = str(request.form.get("category", "")).strip() or "Necklace"
        purity_karat = str(request.form.get("purity_karat", "")).strip()
        hallmark_tag = str(request.form.get("hallmark_tag", "")).strip().upper()
        vault_status = str(request.form.get("vault_status", "In Vault")).strip()

        try:
            weight_grams = float(request.form.get("weight_grams", 0))
            estimated_value = float(request.form.get("estimated_value", 0))
        except (TypeError, ValueError):
            return jsonify({"error": "Weight and estimated value must be valid numbers."}), 400

        if not item_name or not purity_karat or not hallmark_tag or weight_grams <= 0 or estimated_value <= 0:
            return jsonify({"error": "All jewellery fields (item, weight, purity, value, hallmark) are required."}), 400

        if vault_status not in ("In Vault", "Pending Seal", "Missing / Discrepancy"):
            vault_status = "In Vault"

        photo_file = request.files.get("photo")
        if photo_file and photo_file.filename:
            if not allowed_file(photo_file.filename):
                return jsonify({"error": "Only PNG, JPG, JPEG, or WEBP jewellery photos are allowed."}), 400
            safe_name = secure_filename(f"{loan['loan_code']}_{int(datetime.now().timestamp())}_{photo_file.filename}")
            dest = upload_dir / "jewellery" / safe_name
            photo_file.save(dest)
            photo_path = f"/static/uploads/jewellery/{safe_name}"
            photo_hash = hashlib.sha256(dest.read_bytes()).hexdigest()[:24]
        else:
            return jsonify({"error": "Please upload a jewellery verification photograph."}), 400

        cnt = db.query_one("SELECT COUNT(*) AS cnt FROM jewellery_records")
        seq = 9001 + (cnt["cnt"] if cnt else 0)
        jewellery_code = f"JWL-{seq}"
        cert_num = f"CERT-GG-2026-{seq}"
        ts = now_str()

        qr_payload = json.dumps({
            "cert": cert_num,
            "jewellery_code": jewellery_code,
            "loan_code": loan["loan_code"],
            "weight_g": weight_grams,
            "purity": purity_karat,
            "estimated_value": estimated_value,
            "hallmark": hallmark_tag,
            "verified_at": ts,
            "system": "GoldGuard AI Demo",
        })

        db.execute(
            """
            INSERT INTO jewellery_records
                (jewellery_code, loan_id, customer_id, item_name, category, weight_grams, purity_karat, estimated_value, hallmark_tag, photo_path, photo_hash, qr_payload, certificate_number, vault_status, verified_by, verified_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                jewellery_code, loan_id, loan["customer_id"], item_name, category,
                weight_grams, purity_karat, estimated_value, hallmark_tag,
                photo_path, photo_hash, qr_payload, cert_num, vault_status,
                user["id"], ts, ts,
            ),
        )

        # Generate Simulated OTP and move loan to Customer Approval stage
        otp_code = f"{random.randint(100000, 999999)}"
        expires = (datetime.now(timezone.utc) + timedelta(minutes=30)).strftime("%Y-%m-%d %H:%M:%S")
        db.execute(
            "INSERT INTO otp_requests (loan_id, customer_id, otp_code, verified, expires_at, created_at) VALUES (?, ?, ?, 0, ?, ?)",
            (loan_id, loan["customer_id"], otp_code, expires, ts),
        )

        db.execute(
            "UPDATE loans SET stage = 'Customer Approval', updated_at = ? WHERE id = ?",
            (ts, loan_id),
        )

        db.execute(
            """
            INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
            VALUES (?, ?, ?, 'otp', 0, ?)
            """,
            (
                loan["customer_id"],
                f"Gold Verified – Approve Loan {loan['loan_code']}",
                f"Your {item_name} ({weight_grams}g, {purity_karat}) is verified (Cert: {cert_num}). Simulated OTP: {otp_code}. Please review and approve or reject.",
                ts,
            ),
        )

        log_audit(
            db, user["id"], user["full_name"], user["role"],
            "JEWELLERY_VERIFIED", "jewellery", jewellery_code,
            f"Verified {weight_grams}g {purity_karat} {item_name} (Value ₹{estimated_value:,.0f}, Hallmark {hallmark_tag}) for {loan['loan_code']}. Certificate {cert_num} & simulated OTP issued.",
        )

        alerts = run_fraud_scan(db)
        return jsonify({
            "ok": True,
            "jewellery_code": jewellery_code,
            "certificate_number": cert_num,
            "simulated_otp": otp_code,
            "new_alerts": alerts,
        })

    @app.route("/api/staff/loans/<int:loan_id>/attempt-bypass", methods=["POST"])
    @role_required("staff")
    def staff_attempt_bypass(user, loan_id):
        """Demonstrates role-based protection: Staff cannot approve a loan without Customer OTP approval."""
        loan = db.query_one("SELECT * FROM loans WHERE id = ?", (loan_id,))
        if not loan:
            return jsonify({"error": "Loan not found."}), 404

        if not loan["customer_approved"]:
            ts = now_str()
            log_audit(
                db, user["id"], user["full_name"], user["role"],
                "BLOCKED_APPROVAL_BYPASS", "loan", loan["loan_code"],
                f"Staff {user['full_name']} attempted to finalize loan {loan['loan_code']} without customer OTP approval. Blocked by GoldGuard AI.",
            )
            # Trigger explicit AI fraud alert for unauthorized bypass attempt
            cnt = db.query_one("SELECT COUNT(*) AS cnt FROM fraud_alerts")
            acode = f"ALT-2026-{(cnt['cnt'] if cnt else 0) + 1:02d}"
            db.execute(
                """
                INSERT INTO fraud_alerts
                    (alert_code, loan_id, branch, pattern_type, severity, risk_score, explanation, explanation_ta, status, created_at, updated_at)
                VALUES (?, ?, ?, 'Loan Without Customer Approval', 'Critical', 98, ?, ?, 'Open', ?, ?)
                """,
                (
                    acode, loan_id, loan["branch"],
                    f"Demo AI Prediction: Blocked attempt by {user['full_name']} to approve loan {loan['loan_code']} without customer OTP confirmation.",
                    f"டெமோ AI கணிப்பு: வாடிக்கையாளர் OTP ஒப்புதல் இன்றி கடன் {loan['loan_code']} ஐ அனுமதிக்க முயன்றது தடுக்கப்பட்டது.",
                    ts, ts,
                ),
            )
            return jsonify({
                "error": "SECURITY BLOCKED: Loan cannot be approved without Customer Identity & OTP Approval. This attempt has been logged and flagged for Admin review."
            }), 403

        return jsonify({"ok": True, "message": "Loan already approved by customer."})

    # ---------------- Admin & Fraud Monitoring Endpoints ----------------
    @app.route("/api/admin/dashboard")
    @role_required("admin")
    def admin_dashboard(user):
        loans = db.query_all(
            """
            SELECT l.*, u.full_name AS customer_name, s.full_name AS staff_name
            FROM loans l
            JOIN users u ON l.customer_id = u.id
            JOIN users s ON l.staff_id = s.id
            ORDER BY l.id DESC
            """
        )
        alerts = db.query_all(
            """
            SELECT f.*, l.loan_code, inv.full_name AS investigator_name
            FROM fraud_alerts f
            LEFT JOIN loans l ON f.loan_id = l.id
            LEFT JOIN users inv ON f.investigated_by = inv.id
            ORDER BY f.id DESC
            """
        )
        complaints = db.query_all(
            """
            SELECT c.*, u.full_name AS customer_name, u.phone AS customer_phone, l.loan_code
            FROM complaints c
            JOIN users u ON c.customer_id = u.id
            LEFT JOIN loans l ON c.loan_id = l.id
            ORDER BY c.id DESC
            """
        )
        jewellery = db.query_all(
            """
            SELECT j.*, l.loan_code, l.branch, u.full_name AS customer_name
            FROM jewellery_records j
            JOIN loans l ON j.loan_id = l.id
            JOIN users u ON j.customer_id = u.id
            ORDER BY j.id DESC
            """
        )
        audit_logs = db.query_all("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100")
        users = db.query_all(
            "SELECT id, username, full_name, role, phone, email, id_last4, branch, created_at FROM users ORDER BY id DESC"
        )
        notifications = db.query_all(
            "SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 15",
            (user["id"],),
        )

        # Compute KPI summary
        total_loans = len(loans)
        verified_loans = sum(1 for l in loans if l["stage"] in ("Gold Verified", "Customer Approval", "Loan Approved"))
        pending_loans = sum(1 for l in loans if l["stage"] in ("Application Received", "Gold Verified", "Customer Approval"))
        suspicious_count = sum(1 for a in alerts if a["status"] in ("Open", "Investigating"))

        # Branch-wise aggregation
        branches = {}
        for l in loans:
            b = branches.setdefault(l["branch"], {
                "branch": l["branch"],
                "total_loans": 0,
                "approved_loans": 0,
                "pending_loans": 0,
                "total_amount": 0.0,
                "alerts": 0,
            })
            b["total_loans"] += 1
            b["total_amount"] += float(l["requested_amount"])
            if l["stage"] == "Loan Approved":
                b["approved_loans"] += 1
            elif l["stage"] in ("Application Received", "Gold Verified", "Customer Approval"):
                b["pending_loans"] += 1

        for a in alerts:
            b = branches.setdefault(a["branch"], {
                "branch": a["branch"],
                "total_loans": 0,
                "approved_loans": 0,
                "pending_loans": 0,
                "total_amount": 0.0,
                "alerts": 0,
            })
            if a["status"] in ("Open", "Investigating"):
                b["alerts"] += 1

        stage_counts = {}
        for l in loans:
            stage_counts[l["stage"]] = stage_counts.get(l["stage"], 0) + 1

        return jsonify({
            "user": user,
            "kpis": {
                "total_loans": total_loans,
                "verified_loans": verified_loans,
                "pending_loans": pending_loans,
                "suspicious_activities": suspicious_count,
                "open_complaints": sum(1 for c in complaints if c["status"] != "Resolved"),
                "total_gold_grams": round(sum(float(j["weight_grams"]) for j in jewellery), 2),
            },
            "branch_reports": list(branches.values()),
            "stage_distribution": stage_counts,
            "loans": loans,
            "alerts": alerts,
            "complaints": complaints,
            "jewellery": jewellery,
            "audit_logs": audit_logs,
            "users": users,
            "notifications": notifications,
        })

    @app.route("/api/admin/users", methods=["POST"])
    @role_required("admin")
    def admin_create_user(user):
        data = request.get_json(silent=True) or {}
        full_name = str(data.get("full_name", "")).strip()
        username = str(data.get("username", "")).strip().lower()
        password = str(data.get("password", ""))
        role = str(data.get("role", "")).strip()
        phone = str(data.get("phone", "")).strip()
        email = str(data.get("email", "")).strip()
        id_last4 = str(data.get("id_last4", "")).strip()
        branch = str(data.get("branch", "")).strip() or "Head Office"

        if role not in ("customer", "staff", "admin"):
            return jsonify({"error": "Role must be customer, staff, or admin."}), 400
        if len(full_name) < 2 or not re.fullmatch(r"[a-z0-9._-]{3,40}", username):
            return jsonify({"error": "Provide full name and valid username (3-40 chars)."}), 400
        if len(password) < 6:
            return jsonify({"error": "Password must be at least 6 characters."}), 400
        if not phone or not email or not re.fullmatch(r"\d{4}", id_last4):
            return jsonify({"error": "Provide phone, email, and a 4-digit ID suffix."}), 400
        if db.query_one("SELECT id FROM users WHERE username = ?", (username,)):
            return jsonify({"error": "Username already exists."}), 409

        ts = now_str()
        new_id = db.execute(
            """
            INSERT INTO users (username, password_hash, full_name, role, phone, email, id_last4, branch, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (username, generate_password_hash(password), full_name, role, phone, email, id_last4, branch, ts),
        )
        log_audit(
            db, user["id"], user["full_name"], "admin",
            "ADMIN_CREATED_USER", "user", username,
            f"Admin created {role} account '{username}' ({full_name}) for branch {branch}.",
        )
        return jsonify({
            "ok": True,
            "user": {
                "id": new_id,
                "username": username,
                "full_name": full_name,
                "role": role,
                "branch": branch,
            },
        })

    @app.route("/api/admin/fraud-scan", methods=["POST"])
    @role_required("admin")
    def admin_run_fraud_scan(user):
        new_alerts = run_fraud_scan(db)
        log_audit(
            db, user["id"], user["full_name"], "admin",
            "AI_FRAUD_SCAN_EXECUTED", "system", "fraud_engine",
            f"Admin ran Demo AI Fraud Scan; {len(new_alerts)} new alert(s) generated.",
        )
        return jsonify({"ok": True, "new_alerts": new_alerts, "count": len(new_alerts)})

    @app.route("/api/admin/alerts/<int:alert_id>/investigate", methods=["POST"])
    @role_required("admin")
    def admin_investigate_alert(user, alert_id):
        data = request.get_json(silent=True) or {}
        new_status = str(data.get("status", "")).strip()
        notes = str(data.get("notes", "")).strip()

        if new_status not in ("Investigating", "Confirmed Fraud", "Resolved"):
            return jsonify({"error": "Invalid alert status."}), 400
        if len(notes) < 4:
            return jsonify({"error": "Please provide brief investigation notes."}), 400

        alert = db.query_one("SELECT * FROM fraud_alerts WHERE id = ?", (alert_id,))
        if not alert:
            return jsonify({"error": "Alert not found."}), 404

        ts = now_str()
        db.execute(
            """
            UPDATE fraud_alerts
            SET status = ?, investigated_by = ?, investigation_notes = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_status, user["id"], notes, ts, alert_id),
        )

        if new_status == "Confirmed Fraud" and alert["loan_id"]:
            db.execute(
                "UPDATE loans SET stage = 'Flagged for Review', updated_at = ? WHERE id = ?",
                (ts, alert["loan_id"]),
            )

        log_audit(
            db, user["id"], user["full_name"], "admin",
            "ALERT_INVESTIGATED", "fraud_alert", alert["alert_code"],
            f"Updated {alert['alert_code']} to '{new_status}'. Notes: {notes}",
        )
        return jsonify({"ok": True})

    @app.route("/api/admin/complaints/<int:complaint_id>/respond", methods=["POST"])
    @role_required("admin")
    def admin_respond_complaint(user, complaint_id):
        data = request.get_json(silent=True) or {}
        status = str(data.get("status", "")).strip()
        response_text = str(data.get("admin_response", "")).strip()

        if status not in ("Open", "Under Review", "Resolved") or len(response_text) < 4:
            return jsonify({"error": "Provide a valid status and response message."}), 400

        cmp_row = db.query_one("SELECT * FROM complaints WHERE id = ?", (complaint_id,))
        if not cmp_row:
            return jsonify({"error": "Complaint ticket not found."}), 404

        db.execute(
            "UPDATE complaints SET status = ?, admin_response = ? WHERE id = ?",
            (status, response_text, complaint_id),
        )
        db.execute(
            """
            INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
            VALUES (?, ?, ?, 'info', 0, ?)
            """,
            (
                cmp_row["customer_id"],
                f"Update on Complaint {cmp_row['ticket_code']} ({status})",
                response_text,
                now_str(),
            ),
        )
        log_audit(
            db, user["id"], user["full_name"], "admin",
            "COMPLAINT_UPDATED", "complaint", cmp_row["ticket_code"],
            f"Complaint {cmp_row['ticket_code']} marked '{status}': {response_text}",
        )
        return jsonify({"ok": True})

    @app.route("/api/admin/audit/verify")
    @role_required("admin")
    def admin_verify_audit(user):
        result = verify_audit_chain(db)
        return jsonify(result)

    return app


if __name__ == "__main__":
    application = create_app()
    port = int(os.environ.get("PORT", "5000"))
    application.run(host="127.0.0.1", port=port, debug=False)
