from datetime import datetime, timezone


def _create_alert_if_new(db, loan_id, branch: str, pattern_type: str, severity: str,
                         risk_score: int, explanation: str, explanation_ta: str) -> dict | None:
    """Insert a new demo AI fraud alert if an identical open/investigating alert does not already exist."""
    existing = db.query_one(
        """
        SELECT id FROM fraud_alerts
        WHERE COALESCE(loan_id, 0) = COALESCE(?, 0)
          AND pattern_type = ?
          AND status IN ('Open', 'Investigating')
        """,
        (loan_id, pattern_type),
    )
    if existing:
        return None

    count_row = db.query_one("SELECT COUNT(*) AS cnt FROM fraud_alerts")
    next_num = (count_row["cnt"] if count_row else 0) + 1
    alert_code = f"ALT-2026-{next_num:02d}"
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")

    new_id = db.execute(
        """
        INSERT INTO fraud_alerts
            (alert_code, loan_id, branch, pattern_type, severity, risk_score, explanation, explanation_ta, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?, ?)
        """,
        (alert_code, loan_id, branch, pattern_type, severity, risk_score, explanation, explanation_ta, ts, ts),
    )

    # Notify all admin users
    admins = db.query_all("SELECT id FROM users WHERE role = 'admin'")
    for adm in admins:
        db.execute(
            """
            INSERT INTO notifications (user_id, title, message, notif_type, is_read, created_at)
            VALUES (?, ?, ?, 'danger', 0, ?)
            """,
            (
                adm["id"],
                f"Demo AI Alert ({severity}): {pattern_type}",
                explanation,
                ts,
            ),
        )

    return {
        "id": new_id,
        "alert_code": alert_code,
        "loan_id": loan_id,
        "branch": branch,
        "pattern_type": pattern_type,
        "severity": severity,
        "risk_score": risk_score,
        "explanation": explanation,
    }


def run_fraud_scan(db) -> list[dict]:
    """
    Demo AI Fraud Monitoring Engine.
    Clearly identified as a prototype rule + anomaly prediction engine for demonstration.
    Detects:
      1. Loan applications without customer approval
      2. Duplicate jewellery records (matching hallmark tag or photo hash)
      3. Unusual staff activity (high loan volume or over-valuation ratio)
      4. Missing gold inventory (vault discrepancy or missing photo)
      5. Multiple suspicious loan applications (rapid multiple requests per customer)
    """
    created_alerts = []

    loans = db.query_all(
        """
        SELECT l.*, u.full_name AS customer_name, s.full_name AS staff_name
        FROM loans l
        JOIN users u ON l.customer_id = u.id
        JOIN users s ON l.staff_id = s.id
        """
    )
    jewellery = db.query_all("SELECT * FROM jewellery_records")

    # 1. Loan applications without customer approval (e.g., approved/bypassed or rejected)
    for loan in loans:
        if loan["stage"] == "Loan Approved" and not loan["customer_approved"]:
            res = _create_alert_if_new(
                db,
                loan["id"],
                loan["branch"],
                "Loan Without Customer Approval",
                "Critical",
                96,
                f"Demo AI Prediction: Loan {loan['loan_code']} shows 'Loan Approved' without a verified customer OTP approval record for {loan['customer_name']}.",
                f"டெமோ AI கணிப்பு: கடன் {loan['loan_code']} வாடிக்கையாளர் OTP ஒப்புதல் இன்றி அனுமதிக்கப்பட்டதாகக் காட்டுகிறது.",
            )
            if res:
                created_alerts.append(res)

        if loan["customer_rejected"]:
            res = _create_alert_if_new(
                db,
                loan["id"],
                loan["branch"],
                "Customer Rejected Unauthorized Loan",
                "Critical",
                94,
                f"Demo AI Prediction: Customer {loan['customer_name']} explicitly rejected loan {loan['loan_code']} as unauthorized. Immediate branch audit recommended.",
                f"டெமோ AI கணிப்பு: வாடிக்கையாளர் {loan['customer_name']} கடன் {loan['loan_code']} ஐ அங்கீகரிக்கப்படாத கோரிக்கை என நிராகரித்துள்ளார்.",
            )
            if res:
                created_alerts.append(res)

    # 2. Duplicate jewellery records (same hallmark tag OR identical uploaded photo hash)
    by_hallmark = {}
    by_photo = {}
    for item in jewellery:
        tag = (item["hallmark_tag"] or "").strip().upper()
        if tag:
            by_hallmark.setdefault(tag, []).append(item)
        phash = item["photo_hash"]
        if phash and phash != "sample-hash":
            by_photo.setdefault(phash, []).append(item)

    loan_map = {l["id"]: l for l in loans}

    for tag, items in by_hallmark.items():
        if len(items) > 1:
            latest = items[-1]
            loan = loan_map.get(latest["loan_id"])
            branch = loan["branch"] if loan else "Unknown Branch"
            codes = ", ".join(i["jewellery_code"] for i in items)
            res = _create_alert_if_new(
                db,
                latest["loan_id"],
                branch,
                "Duplicate Jewellery Record",
                "Critical",
                92,
                f"Demo AI Prediction: Hallmark tag {tag} appears across multiple jewellery records ({codes}). Possible re-pledging of the same gold.",
                f"டெமோ AI கணிப்பு: ஹால்மார்க் எண் {tag} பல நகைப் பதிவுகளில் ({codes}) காணப்படுகிறது.",
            )
            if res:
                created_alerts.append(res)

    for phash, items in by_photo.items():
        if len(items) > 1:
            # Skip when items share the default sample image only if hallmarks differ, unless same customer/new upload
            non_sample = [i for i in items if not str(i["photo_path"] or "").startswith("/static/uploads/samples/")]
            if len(non_sample) > 1:
                latest = non_sample[-1]
                loan = loan_map.get(latest["loan_id"])
                branch = loan["branch"] if loan else "Unknown Branch"
                codes = ", ".join(i["jewellery_code"] for i in non_sample)
                res = _create_alert_if_new(
                    db,
                    latest["loan_id"],
                    branch,
                    "Duplicate Jewellery Photo",
                    "High",
                    88,
                    f"Demo AI Prediction: Identical jewellery photograph hash detected across records ({codes}). Verify physical gold pieces separately.",
                    f"டெமோ AI கணிப்பு: ஒரே மாதிரியான நகைப் புகைப்படம் பல பதிவுகளில் ({codes}) கண்டறியப்பட்டது.",
                )
                if res:
                    created_alerts.append(res)

    # 3. Unusual staff activity (staff submitting 3+ loans or loan amount > 90% of estimated jewellery value)
    staff_counts = {}
    for loan in loans:
        staff_counts[loan["staff_id"]] = staff_counts.get(loan["staff_id"], []) + [loan]

    for sid, staff_loans in staff_counts.items():
        if len(staff_loans) >= 4:
            latest = staff_loans[-1]
            res = _create_alert_if_new(
                db,
                latest["id"],
                latest["branch"],
                "Unusual Staff Activity",
                "Medium",
                68,
                f"Demo AI Prediction: Staff member {latest['staff_name']} handled {len(staff_loans)} loan applications in the current cycle, exceeding normal branch baseline.",
                f"டெமோ AI கணிப்பு: ஊழியர் {latest['staff_name']} சாதாரண வரம்பை விட அதிகமாக {len(staff_loans)} கடன் விண்ணப்பங்களைச் சமர்ப்பித்துள்ளார்.",
            )
            if res:
                created_alerts.append(res)

    # Over-valuation / LTV anomaly check
    for item in jewellery:
        loan = loan_map.get(item["loan_id"])
        if loan and item["estimated_value"] > 0:
            ltv = loan["requested_amount"] / item["estimated_value"]
            if ltv > 0.85:
                res = _create_alert_if_new(
                    db,
                    loan["id"],
                    loan["branch"],
                    "Unusual Staff Activity",
                    "High",
                    82,
                    f"Demo AI Prediction: Loan {loan['loan_code']} requests ₹{loan['requested_amount']:,.0f} against gold valued at ₹{item['estimated_value']:,.0f} ({ltv*100:.0f}% LTV, above 85% policy cap).",
                    f"டெமோ AI கணிப்பு: கடன் {loan['loan_code']} தங்க மதிப்பின் {ltv*100:.0f}% ஐக் கோருகிறது (85% வரம்பிற்கு மேல்).",
                )
                if res:
                    created_alerts.append(res)

    # 4. Missing gold inventory
    for item in jewellery:
        if item["vault_status"] == "Missing / Discrepancy" or not item["photo_path"]:
            loan = loan_map.get(item["loan_id"])
            branch = loan["branch"] if loan else "Unknown Branch"
            res = _create_alert_if_new(
                db,
                item["loan_id"],
                branch,
                "Missing Gold Inventory",
                "High",
                86,
                f"Demo AI Prediction: Jewellery {item['jewellery_code']} ({item['item_name']}) is flagged for vault discrepancy or missing verification photo.",
                f"டெமோ AI கணிப்பு: நகை {item['jewellery_code']} ({item['item_name']}) பெட்டகப் பதிவில் முரண்பாடு அல்லது புகைப்படம் இல்லாததால் எச்சரிக்கை.",
            )
            if res:
                created_alerts.append(res)

    # 5. Multiple suspicious loan applications (same customer with 3+ loans or 2+ unapproved/flagged loans)
    by_customer = {}
    for loan in loans:
        by_customer.setdefault(loan["customer_id"], []).append(loan)

    for cid, cust_loans in by_customer.items():
        unapproved = [l for l in cust_loans if not l["customer_approved"]]
        if len(cust_loans) >= 3 or len(unapproved) >= 2:
            latest = cust_loans[-1]
            res = _create_alert_if_new(
                db,
                latest["id"],
                latest["branch"],
                "Multiple Suspicious Loan Applications",
                "High",
                79,
                f"Demo AI Prediction: Customer {latest['customer_name']} has {len(cust_loans)} active/recent applications ({len(unapproved)} awaiting or flagged for approval). Check for identity misuse.",
                f"டெமோ AI கணிப்பு: வாடிக்கையாளர் {latest['customer_name']} பெயரில் {len(cust_loans)} கடன் விண்ணப்பங்கள் ({len(unapproved)} நிலுவையில்) உள்ளன.",
            )
            if res:
                created_alerts.append(res)

    return created_alerts
