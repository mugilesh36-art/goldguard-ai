# GoldGuard AI – Gold Loan Protection System

**GoldGuard AI** is a hackathon prototype web application built with **HTML, CSS, JavaScript, Python Flask, and MySQL (with automatic SQLite demo mode)** to prevent gold-loan fraud through customer OTP consent locks, verified jewellery QR certificates, Demo AI fraud monitoring, and a tamper-evident audit ledger.

> **Prototype Disclaimer:** This application is a demonstration prototype using sample data, simulated OTPs, and clearly labeled Demo AI predictions. It is not connected to any real bank or financial network.

---

## Key Features

- **Landing Page (`Your Gold. Your Money. Your Security.`)**: Clear explanation, 3-step workflow, security features, FAQs, Help Center, and English / Tamil (`EN` / `தமிழ்`) language switcher.
- **Customer Dashboard**:
  - View My Gold Loans & 4-stage tracker (`Application Received` → `Gold Verified` → `Customer Approval` → `Loan Approved`).
  - Customer Protection Flow: identity check + simulated OTP + explicit Approve or Reject Unauthorized Request (alerts Bank Admin).
  - My Jewellery Records with uploaded photos, unique scannable QR code, and printable Digital Gold Certificate.
  - Recent Activity, Notifications drawer, and **Report a Problem** form.
- **Bank Staff Dashboard**:
  - Register demo customers and submit gold loan applications.
  - Upload jewellery verification photos, record weight/purity/value/hallmark, and generate QR + Digital Gold Certificate.
  - Enforced security lock: Staff cannot finalize loans without customer OTP approval.
- **Admin Fraud Desk & Demo AI Monitoring**:
  - KPI overview, interactive SVG branch-wise bar chart & loan-stage donut chart.
  - Demo AI alerts for loans without customer approval, duplicate jewellery records, unusual staff activity, missing gold inventory, and multiple suspicious applications.
  - Investigate alerts, respond to customer complaints, and verify the SHA-256 hash-chained immutable audit history.

---

## Quick Start (Zero-Setup Local Demo Mode)

1. Install dependencies (already present if using Python 3.13 environment with Flask & Pillow):
   ```bash
   pip install -r requirements.txt
   ```
2. Run the application:
   ```bash
   python app.py
   ```
3. Open `http://127.0.0.1:5000` in your browser.

---

## Connecting to MySQL

1. Import the schema into your MySQL 8.0+ server:
   ```bash
   mysql -u root -p < database/mysql_schema.sql
   ```
2. Create a `.env` file (or set environment variables):
   ```env
   DB_BACKEND=mysql
   MYSQL_HOST=127.0.0.1
   MYSQL_PORT=3306
   MYSQL_USER=root
   MYSQL_PASSWORD=your_password
   MYSQL_DATABASE=goldguard_ai
   ```
3. Start the Flask server with `python app.py` — demo sample data will be seeded automatically on first run if `users` is empty.

---

## Demo Accounts (Sample Data Only)

| Role | Username | Password | Notes |
| --- | --- | --- | --- |
| Customer | `priya.kumar` | `Customer@123` | ID last 4: `4821` (has pending OTP `482910`) |
| Customer | `ravi.shankar` | `Customer@123` | ID last 4: `7390` (has verified & flagged loans) |
| Bank Staff | `arun.staff` | `Staff@123` | Chennai T. Nagar Branch |
| Administrator | `lakshmi.admin` | `Admin@123` | Head Office Fraud Desk |
