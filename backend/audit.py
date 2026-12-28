import hashlib
import json
from datetime import datetime, timezone


def _compute_hash(prev_hash: str, actor_name: str, actor_role: str, action: str,
                  target_type: str, target_id: str, details: str, created_at: str) -> str:
    payload = json.dumps(
        {
            "prev_hash": prev_hash,
            "actor_name": actor_name,
            "actor_role": actor_role,
            "action": action,
            "target_type": target_type,
            "target_id": target_id,
            "details": details,
            "created_at": created_at,
        },
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def log_audit(db, actor_id, actor_name: str, actor_role: str, action: str,
              target_type: str, target_id: str, details: str, created_at: str | None = None):
    """Append an immutable, SHA-256 hash-chained audit record."""
    ts = created_at or datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    last_row = db.query_one("SELECT entry_hash FROM audit_logs ORDER BY id DESC LIMIT 1")
    prev_hash = last_row["entry_hash"] if last_row else "GENESIS_GOLDGUARD_AI_2026"
    entry_hash = _compute_hash(
        prev_hash, actor_name, actor_role, action, target_type, str(target_id), details, ts
    )
    db.execute(
        """
        INSERT INTO audit_logs
            (actor_id, actor_name, actor_role, action, target_type, target_id, details, prev_hash, entry_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (actor_id, actor_name, actor_role, action, target_type, str(target_id), details, prev_hash, entry_hash, ts),
    )
    return entry_hash


def verify_audit_chain(db) -> dict:
    """Recompute every SHA-256 hash in the audit ledger to verify zero tampering."""
    rows = db.query_all("SELECT * FROM audit_logs ORDER BY id ASC")
    expected_prev = "GENESIS_GOLDGUARD_AI_2026"
    for idx, row in enumerate(rows):
        created_at_str = str(row["created_at"])[:19]
        recomputed = _compute_hash(
            expected_prev,
            row["actor_name"],
            row["actor_role"],
            row["action"],
            row["target_type"],
            str(row["target_id"]),
            row["details"],
            created_at_str,
        )
        if row["prev_hash"] != expected_prev or row["entry_hash"] != recomputed:
            return {
                "valid": False,
                "checked_records": idx + 1,
                "broken_at_id": row["id"],
                "message": f"Tampering detected at Audit Record #{row['id']}.",
            }
        expected_prev = row["entry_hash"]

    return {
        "valid": True,
        "checked_records": len(rows),
        "latest_hash": expected_prev,
        "message": f"All {len(rows)} audit records verified intact with SHA-256 hash chaining.",
    }
