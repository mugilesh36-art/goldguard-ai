-- GoldGuard AI – Gold Loan Protection System
-- Production-Ready MySQL 8.0+ Schema
-- Includes tamper-evident append-only triggers on audit_logs.

CREATE DATABASE IF NOT EXISTS goldguard_ai CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE goldguard_ai;

CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(64) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    role ENUM('customer', 'staff', 'admin') NOT NULL,
    phone VARCHAR(20) NOT NULL,
    email VARCHAR(120) NOT NULL,
    id_last4 VARCHAR(4) NOT NULL,
    branch VARCHAR(100) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS loans (
    id INT AUTO_INCREMENT PRIMARY KEY,
    loan_code VARCHAR(32) NOT NULL UNIQUE,
    customer_id INT NOT NULL,
    staff_id INT NOT NULL,
    branch VARCHAR(100) NOT NULL,
    requested_amount DECIMAL(12, 2) NOT NULL,
    interest_rate DECIMAL(5, 2) NOT NULL DEFAULT 9.50,
    tenure_months INT NOT NULL DEFAULT 12,
    stage ENUM(
        'Application Received',
        'Gold Verified',
        'Customer Approval',
        'Loan Approved',
        'Rejected by Customer',
        'Flagged for Review'
    ) NOT NULL DEFAULT 'Application Received',
    customer_approved TINYINT(1) NOT NULL DEFAULT 0,
    customer_rejected TINYINT(1) NOT NULL DEFAULT 0,
    face_verified TINYINT(1) NOT NULL DEFAULT 0,
    face_match_score DECIMAL(5, 2) NULL,
    approval_timestamp DATETIME NULL,
    purpose VARCHAR(200) NOT NULL DEFAULT 'Personal / Household Need',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (customer_id) REFERENCES users(id),
    FOREIGN KEY (staff_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS jewellery_records (
    id INT AUTO_INCREMENT PRIMARY KEY,
    jewellery_code VARCHAR(32) NOT NULL UNIQUE,
    loan_id INT NOT NULL,
    customer_id INT NOT NULL,
    item_name VARCHAR(120) NOT NULL,
    category VARCHAR(64) NOT NULL,
    weight_grams DECIMAL(8, 2) NOT NULL,
    purity_karat VARCHAR(16) NOT NULL,
    estimated_value DECIMAL(12, 2) NOT NULL,
    hallmark_tag VARCHAR(64) NOT NULL,
    photo_path VARCHAR(255) NULL,
    photo_hash VARCHAR(64) NULL,
    qr_payload TEXT NOT NULL,
    certificate_number VARCHAR(40) NOT NULL UNIQUE,
    vault_status ENUM('In Vault', 'Pending Seal', 'Missing / Discrepancy') NOT NULL DEFAULT 'In Vault',
    verified_by INT NULL,
    verified_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (loan_id) REFERENCES loans(id),
    FOREIGN KEY (customer_id) REFERENCES users(id),
    FOREIGN KEY (verified_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS otp_requests (
    id INT AUTO_INCREMENT PRIMARY KEY,
    loan_id INT NOT NULL,
    customer_id INT NOT NULL,
    otp_code VARCHAR(10) NOT NULL,
    verified TINYINT(1) NOT NULL DEFAULT 0,
    expires_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (loan_id) REFERENCES loans(id),
    FOREIGN KEY (customer_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS fraud_alerts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    alert_code VARCHAR(32) NOT NULL UNIQUE,
    loan_id INT NULL,
    branch VARCHAR(100) NOT NULL,
    pattern_type VARCHAR(80) NOT NULL,
    severity ENUM('Low', 'Medium', 'High', 'Critical') NOT NULL,
    risk_score INT NOT NULL,
    explanation TEXT NOT NULL,
    explanation_ta TEXT NULL,
    status ENUM('Open', 'Investigating', 'Confirmed Fraud', 'Resolved') NOT NULL DEFAULT 'Open',
    investigated_by INT NULL,
    investigation_notes TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (loan_id) REFERENCES loans(id),
    FOREIGN KEY (investigated_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS complaints (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_code VARCHAR(32) NOT NULL UNIQUE,
    customer_id INT NOT NULL,
    loan_id INT NULL,
    category VARCHAR(80) NOT NULL,
    description TEXT NOT NULL,
    status ENUM('Open', 'Under Review', 'Resolved') NOT NULL DEFAULT 'Open',
    admin_response TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (customer_id) REFERENCES users(id),
    FOREIGN KEY (loan_id) REFERENCES loans(id)
);

CREATE TABLE IF NOT EXISTS notifications (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    title VARCHAR(160) NOT NULL,
    message TEXT NOT NULL,
    notif_type ENUM('info', 'otp', 'warning', 'danger', 'success') NOT NULL DEFAULT 'info',
    is_read TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    actor_id INT NULL,
    actor_name VARCHAR(120) NOT NULL,
    actor_role VARCHAR(32) NOT NULL,
    action VARCHAR(100) NOT NULL,
    target_type VARCHAR(64) NOT NULL,
    target_id VARCHAR(64) NOT NULL,
    details TEXT NOT NULL,
    prev_hash VARCHAR(64) NOT NULL,
    entry_hash VARCHAR(64) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Enforce immutability on audit_logs at database level
DELIMITER $$
CREATE TRIGGER prevent_audit_update
BEFORE UPDATE ON audit_logs
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Audit logs are immutable and cannot be modified.';
END$$

CREATE TRIGGER prevent_audit_delete
BEFORE DELETE ON audit_logs
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Audit logs are immutable and cannot be deleted.';
END$$
DELIMITER ;
