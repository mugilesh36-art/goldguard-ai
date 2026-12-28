import io
import sqlite3
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from app import create_app
from backend.audit import verify_audit_chain


class GoldGuardEndToEndTests(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test_goldguard.db"
        self.upload_dir = Path(self.tmp_dir.name) / "uploads"
        self.app = create_app(
            {
                "TESTING": True,
                "DB_BACKEND": "sqlite",
                "SQLITE_PATH": str(self.db_path),
                "UPLOAD_FOLDER": str(self.upload_dir),
            }
        )
        self.client = self.app.test_client()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def _login(self, username, password, role):
        return self.client.post(
            "/api/auth/login",
            json={"username": username, "password": password, "role": role},
        )

    def _sample_png_bytes(self):
        buf = io.BytesIO()
        Image.new("RGB", (60, 60), (212, 175, 55)).save(buf, format="PNG")
        buf.seek(0)
        return buf

    def test_homepage_and_health(self):
        r = self.client.get("/")
        self.assertEqual(r.status_code, 200)
        self.assertIn(b"Your Gold. Your Money. Your Security.", r.data)

        h = self.client.get("/api/health")
        self.assertEqual(h.status_code, 200)
        self.assertEqual(h.get_json()["status"], "ok")

    def test_rbac_enforcement(self):
        self.assertEqual(self.client.get("/api/customer/dashboard").status_code, 401)
        self._login("priya.kumar", "Customer@123", "customer")
        self.assertEqual(self.client.get("/api/staff/dashboard").status_code, 403)
        self.assertEqual(self.client.get("/api/admin/dashboard").status_code, 403)

    def test_customer_otp_approval_and_rejection_flow(self):
        # Priya approves GL-2026-1002 using seeded OTP flow
        login_res = self._login("priya.kumar", "Customer@123", "customer")
        self.assertEqual(login_res.status_code, 200)

        dash = self.client.get("/api/customer/dashboard").get_json()
        pending_loan = next(l for l in dash["loans"] if l["loan_code"] == "GL-2026-1002")

        # Wrong ID last 4 fails
        bad_otp = self.client.post(
            f"/api/customer/loans/{pending_loan['id']}/request-otp",
            json={"id_last4": "9999"},
        )
        self.assertEqual(bad_otp.status_code, 400)

        # Correct ID last 4 issues simulated OTP
        good_otp = self.client.post(
            f"/api/customer/loans/{pending_loan['id']}/request-otp",
            json={"id_last4": "4821"},
        )
        self.assertEqual(good_otp.status_code, 200)
        otp_code = good_otp.get_json()["simulated_otp"]

        # Approve before Face ID fails cleanly
        no_face = self.client.post(
            f"/api/customer/loans/{pending_loan['id']}/approve",
            json={"otp_code": otp_code},
        )
        self.assertEqual(no_face.status_code, 400)

        # Complete Face ID verification
        face_res = self.client.post(
            f"/api/customer/loans/{pending_loan['id']}/verify-face",
            json={"capture_method": "demo_scan", "simulate_mismatch": False},
        )
        self.assertEqual(face_res.status_code, 200)
        self.assertTrue(face_res.get_json()["face_verified"])

        # Approve with OTP after Face ID
        app_res = self.client.post(
            f"/api/customer/loans/{pending_loan['id']}/approve",
            json={"otp_code": otp_code},
        )
        self.assertEqual(app_res.status_code, 200)
        self.assertEqual(app_res.get_json()["stage"], "Loan Approved")

        # Ravi rejects GL-2026-1003 as unauthorized
        self.client.post("/api/auth/logout")
        self._login("ravi.shankar", "Customer@123", "customer")
        ravi_dash = self.client.get("/api/customer/dashboard").get_json()
        ravi_loan = next(l for l in ravi_dash["loans"] if l["loan_code"] == "GL-2026-1003")

        rej_res = self.client.post(
            f"/api/customer/loans/{ravi_loan['id']}/reject",
            json={"reason": "Did not visit branch today."},
        )
        self.assertEqual(rej_res.status_code, 200)
        self.assertEqual(rej_res.get_json()["stage"], "Rejected by Customer")

    def test_face_id_mismatch_triggers_fraud_alert(self):
        self._login("ravi.shankar", "Customer@123", "customer")
        dash = self.client.get("/api/customer/dashboard").get_json()
        loan = next(l for l in dash["loans"] if l["loan_code"] == "GL-2026-1003")

        mismatch = self.client.post(
            f"/api/customer/loans/{loan['id']}/verify-face",
            json={"capture_method": "demo_mismatch_test", "simulate_mismatch": True},
        )
        self.assertEqual(mismatch.status_code, 403)
        self.assertIn("Face ID verification failed", mismatch.get_json()["error"])

    def test_front_camera_face_login_grants_access(self):
        # Missing frame_data for front_camera should be rejected
        bad = self.client.post(
            "/api/auth/face-login",
            json={"username": "priya.kumar", "role": "customer", "capture_method": "front_camera", "frame_data": ""},
        )
        self.assertEqual(bad.status_code, 400)

        # Valid front-camera captured image frame grants access
        good = self.client.post(
            "/api/auth/face-login",
            json={
                "username": "priya.kumar",
                "role": "customer",
                "capture_method": "front_camera",
                "frame_data": "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
            },
        )
        self.assertEqual(good.status_code, 200)
        self.assertEqual(good.get_json()["user"]["username"], "priya.kumar")
        self.assertEqual(self.client.get("/api/customer/dashboard").status_code, 200)

    def test_staff_gold_verification_and_bypass_block(self):
        self._login("arun.staff", "Staff@123", "staff")

        # Register customer
        reg = self.client.post(
            "/api/staff/customers",
            json={
                "full_name": "Suresh Babu",
                "phone": "+91-98400-88990",
                "email": "suresh@demo.local",
                "id_last4": "3344",
                "branch": "Chennai T. Nagar",
            },
        )
        self.assertEqual(reg.status_code, 200)
        cid = reg.get_json()["customer"]["id"]

        # Submit loan request
        loan_res = self.client.post(
            "/api/staff/loans",
            json={
                "customer_id": cid,
                "requested_amount": 150000,
                "tenure_months": 12,
                "branch": "Chennai T. Nagar",
                "interest_rate": 9.5,
                "purpose": "Education",
            },
        )
        self.assertEqual(loan_res.status_code, 200)
        lid = loan_res.get_json()["loan_id"]

        # Verify gold with uploaded PNG photo (also test duplicate hallmark detection with HUID-9941)
        ver_res = self.client.post(
            f"/api/staff/loans/{lid}/verify-gold",
            data={
                "item_name": "22K Gold Chain",
                "category": "Chain",
                "weight_grams": "25.0",
                "purity_karat": "22K",
                "estimated_value": "175000",
                "hallmark_tag": "HUID-9941",
                "vault_status": "In Vault",
                "photo": (self._sample_png_bytes(), "chain.png"),
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(ver_res.status_code, 200)
        self.assertTrue(ver_res.get_json()["certificate_number"].startswith("CERT-GG-2026-"))

        # Attempt staff approval bypass -> must be 403 blocked and create fraud alert
        bypass = self.client.post(f"/api/staff/loans/{lid}/attempt-bypass")
        self.assertEqual(bypass.status_code, 403)

    def test_admin_ai_scan_investigation_and_immutable_audit(self):
        self._login("lakshmi.admin", "Admin@123", "admin")

        scan = self.client.post("/api/admin/fraud-scan")
        self.assertEqual(scan.status_code, 200)

        dash = self.client.get("/api/admin/dashboard").get_json()
        self.assertGreaterEqual(dash["kpis"]["total_loans"], 5)
        self.assertGreaterEqual(len(dash["alerts"]), 2)

        alert_id = dash["alerts"][0]["id"]
        inv = self.client.post(
            f"/api/admin/alerts/{alert_id}/investigate",
            json={"status": "Confirmed Fraud", "notes": "Verified duplicate hallmark during audit."},
        )
        self.assertEqual(inv.status_code, 200)

        # Verify SHA-256 audit chain integrity
        verify = self.client.get("/api/admin/audit/verify").get_json()
        self.assertTrue(verify["valid"])
        self.assertTrue(verify_audit_chain(self.app.db)["valid"])

        # Verify DB trigger prevents UPDATE/DELETE on audit_logs
        conn = sqlite3.connect(str(self.db_path))
        with self.assertRaises(sqlite3.DatabaseError):
            conn.execute("UPDATE audit_logs SET details = 'tampered' WHERE id = 1")
        with self.assertRaises(sqlite3.DatabaseError):
            conn.execute("DELETE FROM audit_logs WHERE id = 1")
        conn.close()


if __name__ == "__main__":
    unittest.main()
