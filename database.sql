
-- =========================================================
-- HULOGMATRIKULA: TUITION INSTALLMENTS
-- IT304 - Activity #3
-- Import into your OWN database (select it first in phpMyAdmin).
-- WARNING: importing this file DELETES the data in these 4 tables.
-- Tables: users, assessments,
--         installment_schedules, payments
-- =========================================================

SET NAMES utf8mb4;

-- Remove old tables first (child tables before parent tables).
SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS installment_schedules;
DROP TABLE IF EXISTS assessments;
DROP TABLE IF EXISTS users;
SET FOREIGN_KEY_CHECKS = 1;

-- =========================================================
-- 1. USERS
-- Cashier and student accounts
-- =========================================================

CREATE TABLE users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_number VARCHAR(30) NULL UNIQUE,
    full_name VARCHAR(150) NOT NULL,
    username VARCHAR(50) NOT NULL UNIQUE,
    email VARCHAR(150) NULL,
    gender ENUM('female', 'male') NULL,
    course VARCHAR(100) NULL,
    password VARCHAR(255) NOT NULL,
    role ENUM('cashier', 'student') NOT NULL,
    status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- =========================================================
-- 2. ASSESSMENTS
-- One assessment per student, academic year and semester
-- =========================================================

CREATE TABLE assessments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    academic_year VARCHAR(9) NOT NULL,
    semester ENUM(
        'first_semester',
        'second_semester',
        'summer'
    ) NOT NULL,
    total_fees DECIMAL(10,2) NOT NULL,
    description VARCHAR(255) NULL,
    status ENUM(
        'active',
        'cancelled',
        'completed'
    ) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    UNIQUE KEY uq_student_term (
        student_id,
        academic_year,
        semester
    ),

    CONSTRAINT fk_assessment_student
        FOREIGN KEY (student_id)
        REFERENCES users(id)
        ON UPDATE CASCADE
        ON DELETE RESTRICT,

    CONSTRAINT chk_assessment_fees
        CHECK (total_fees > 0),

    INDEX idx_assessment_student (student_id),
    INDEX idx_assessment_status (status)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- =========================================================
-- 3. INSTALLMENT SCHEDULES
-- Prelim, midterm and final requirements
-- =========================================================

CREATE TABLE installment_schedules (
    id INT AUTO_INCREMENT PRIMARY KEY,
    assessment_id INT NOT NULL,
    exam_period ENUM(
        'prelim',
        'midterm',
        'final'
    ) NOT NULL,
    amount_due DECIMAL(10,2) NOT NULL,
    due_date DATE NOT NULL,
    status ENUM(
        'active',
        'cancelled'
    ) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    UNIQUE KEY uq_assessment_exam (
        assessment_id,
        exam_period
    ),

    -- Required for the composite payment foreign key
    UNIQUE KEY uq_schedule_assessment (
        id,
        assessment_id
    ),

    CONSTRAINT fk_schedule_assessment
        FOREIGN KEY (assessment_id)
        REFERENCES assessments(id)
        ON UPDATE CASCADE
        ON DELETE RESTRICT,

    CONSTRAINT chk_schedule_amount
        CHECK (amount_due > 0),

    INDEX idx_schedule_assessment (assessment_id),
    INDEX idx_schedule_period (exam_period)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- =========================================================
-- 4. PAYMENTS
-- Each payment belongs to one installment schedule
-- =========================================================

CREATE TABLE payments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    assessment_id INT NOT NULL,
    schedule_id INT NOT NULL,
    received_by INT NOT NULL,
    receipt_number VARCHAR(50) NOT NULL UNIQUE,
    amount_paid DECIMAL(10,2) NOT NULL,
    payment_method ENUM(
        'cash',
        'gcash',
        'bank_transfer'
    ) NOT NULL DEFAULT 'cash',
    payment_date DATETIME NOT NULL,
    status ENUM(
        'posted',
        'voided'
    ) NOT NULL DEFAULT 'posted',
    remarks VARCHAR(255) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    CONSTRAINT fk_payment_schedule_assessment
        FOREIGN KEY (schedule_id, assessment_id)
        REFERENCES installment_schedules(id, assessment_id)
        ON UPDATE CASCADE
        ON DELETE RESTRICT,

    CONSTRAINT fk_payment_cashier
        FOREIGN KEY (received_by)
        REFERENCES users(id)
        ON UPDATE CASCADE
        ON DELETE RESTRICT,

    CONSTRAINT chk_payment_amount
        CHECK (amount_paid > 0),

    INDEX idx_payment_assessment (assessment_id),
    INDEX idx_payment_schedule (schedule_id),
    INDEX idx_payment_cashier (received_by),
    INDEX idx_payment_status (status),
    INDEX idx_payment_date (payment_date)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- =========================================================
-- SAMPLE USERS
--
-- Cashier:
-- Username: admin
-- Password: admin@123
--
-- Student 1:
-- Username: 2026-0001
-- Password: student@123
--
-- Student 2:
-- Username: 2026-0002
-- Password: student@123
--
-- Passwords are PHP password_hash() bcrypt hashes.
-- =========================================================

INSERT INTO users (
    id,
    student_number,
    full_name,
    username,
    email,
    gender,
    course,
    password,
    role,
    status
) VALUES
(
    1,
    NULL,
    'Demo Cashier',
    'admin',
    'cashier@example.com',
    NULL,
    NULL,
    '$2y$12$WdlRDSaaPsgqRvMLNtO/U.fXoC1Kwanfpl2PN3L88pQ1SkwVziVom',
    'cashier',
    'active'
),
(
    2,
    '2026-0001',
    'Student One',
    '2026-0001',
    'student1@example.com',
    'female',
    'BSIT',
    '$2y$12$lmxJnwybCUs8wYvWeow5KOyCKUo1UmVAtWqbMNal/8QY8EM2/VuJ6',
    'student',
    'active'
),
(
    3,
    '2026-0002',
    'Student Two',
    '2026-0002',
    'student2@example.com',
    'male',
    'BSED',
    '$2y$12$lmxJnwybCUs8wYvWeow5KOyCKUo1UmVAtWqbMNal/8QY8EM2/VuJ6',
    'student',
    'active'
)
ON DUPLICATE KEY UPDATE
    full_name = VALUES(full_name),
    email = VALUES(email),
    gender = VALUES(gender),
    course = VALUES(course),
    password = VALUES(password),
    role = VALUES(role),
    status = VALUES(status);

-- =========================================================
-- SAMPLE ASSESSMENTS
-- Each student has PHP 10,000 total fees.
-- =========================================================

INSERT INTO assessments (
    id,
    student_id,
    academic_year,
    semester,
    total_fees,
    description,
    status
) VALUES
(
    1,
    2,
    '2026-2027',
    'first_semester',
    10000.00,
    'First Semester Tuition Assessment',
    'active'
),
(
    2,
    3,
    '2026-2027',
    'first_semester',
    10000.00,
    'First Semester Tuition Assessment',
    'active'
)
ON DUPLICATE KEY UPDATE
    total_fees = VALUES(total_fees),
    description = VALUES(description),
    status = VALUES(status);

-- =========================================================
-- SAMPLE INSTALLMENT SCHEDULES
-- 3,000 + 3,000 + 4,000 = 10,000
-- =========================================================

INSERT INTO installment_schedules (
    id,
    assessment_id,
    exam_period,
    amount_due,
    due_date,
    status
) VALUES
(1, 1, 'prelim',  3000.00, '2026-09-15', 'active'),
(2, 1, 'midterm', 3000.00, '2026-10-15', 'active'),
(3, 1, 'final',   4000.00, '2026-12-01', 'active'),

(4, 2, 'prelim',  3000.00, '2026-09-15', 'active'),
(5, 2, 'midterm', 3000.00, '2026-10-15', 'active'),
(6, 2, 'final',   4000.00, '2026-12-01', 'active')
ON DUPLICATE KEY UPDATE
    amount_due = VALUES(amount_due),
    due_date = VALUES(due_date),
    status = VALUES(status);

-- =========================================================
-- SAMPLE PAYMENTS
--
-- Student 2026-0001:
-- Prelim: 1,000 + 2,000 = 3,000 (PASS)
--
-- Student 2026-0002:
-- Prelim: 2,000 of 3,000 (FAIL)
-- =========================================================

INSERT INTO payments (
    id,
    assessment_id,
    schedule_id,
    received_by,
    receipt_number,
    amount_paid,
    payment_method,
    payment_date,
    status,
    remarks
) VALUES
(
    1,
    1,
    1,
    1,
    'HM-2026-0001',
    1000.00,
    'cash',
    '2026-09-01 09:00:00',
    'posted',
    'First partial prelim payment'
),
(
    2,
    1,
    1,
    1,
    'HM-2026-0002',
    2000.00,
    'gcash',
    '2026-09-10 10:30:00',
    'posted',
    'Second partial prelim payment'
),
(
    3,
    2,
    4,
    1,
    'HM-2026-0003',
    2000.00,
    'cash',
    '2026-09-10 11:00:00',
    'posted',
    'Partial prelim payment'
)
ON DUPLICATE KEY UPDATE
    amount_paid = VALUES(amount_paid),
    payment_method = VALUES(payment_method),
    payment_date = VALUES(payment_date),
    status = VALUES(status),
    remarks = VALUES(remarks);


