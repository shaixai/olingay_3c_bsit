<?php
declare(strict_types=1);

require_once __DIR__ . '/_auth.php';
require_once __DIR__ . '/_rules.php';

$user = require_login();
$pdo = db();

$method = $_SERVER['REQUEST_METHOD'];

function payment_json(array $data, int $status = 200): void {
    json_out($data, $status);
}

function payment_input(): array {
    $data = json_decode(file_get_contents('php://input'), true);
    return is_array($data) ? $data : [];
}

function payment_error(string $message, int $status): void {
    json_out(['error' => $message], $status);
}

/**
 * Validate positive payment amounts with up to two decimal places.
 */
function valid_payment_amount($amount): bool {
    if (!is_string($amount) && !is_int($amount) && !is_float($amount)) {
        return false;
    }

    $value = trim((string) $amount);

    if (!preg_match('/^\d+(?:\.\d{1,2})?$/', $value)) {
        return false;
    }

    return (float) $value > 0;
}

/**
 * Validate MySQL DATETIME format.
 */
function valid_payment_date($date): bool {
    if (!is_string($date)) {
        return false;
    }

    $date = trim($date);
    $parsed = DateTime::createFromFormat('!Y-m-d H:i:s', $date);
    $errors = DateTime::getLastErrors();

    return $parsed !== false
        && ($errors === false || (
            $errors['warning_count'] === 0 &&
            $errors['error_count'] === 0
        ))
        && $parsed->format('Y-m-d H:i:s') === $date;
}

/**
 * Check duplicate receipt number.
 */
function is_duplicate_key_error(PDOException $e): bool {
    return isset($e->errorInfo[1])
        && (int) $e->errorInfo[1] === 1062;
}

/**
 * Check whether a later installment already has a posted payment.
 *
 * Prelim has Midterm and Final as later installments.
 * Midterm has Final as a later installment.
 * Final has no later installment.
 */
function has_posted_later_installments(
    PDO $pdo,
    int $assessmentId,
    string $examPeriod
): bool {

    $laterPeriods = [
        'prelim' => ['midterm', 'final'],
        'midterm' => ['final'],
        'final' => []
    ];

    if (!isset($laterPeriods[$examPeriod])) {
        return false;
    }

    $periods = $laterPeriods[$examPeriod];

    if (!$periods) {
        return false;
    }

    $placeholders = implode(',', array_fill(0, count($periods), '?'));

    $sql = "
        SELECT COUNT(*)
        FROM installment_schedules s
        INNER JOIN payments p
            ON p.schedule_id = s.id
        WHERE s.assessment_id = ?
          AND s.exam_period IN ($placeholders)
          AND p.status = 'posted'
    ";

    $stmt = $pdo->prepare($sql);
    $stmt->execute(array_merge([$assessmentId], $periods));

    return (int) $stmt->fetchColumn() > 0;
}

/* ==========================================
   GET - View Payments
========================================== */

if ($method === 'GET') {
    $sql = "
        SELECT
            p.id,
            p.assessment_id,
            p.schedule_id,
            p.received_by,
            p.receipt_number,
            p.amount_paid,
            p.payment_method,
            p.payment_date,
            p.status,
            p.remarks,
            s.exam_period,
            a.student_id,
            u.full_name AS student_name,
            cashier.full_name AS received_by_name
        FROM payments p
        INNER JOIN installment_schedules s
            ON s.id = p.schedule_id
        INNER JOIN assessments a
            ON a.id = p.assessment_id
        INNER JOIN users u
            ON u.id = a.student_id
        INNER JOIN users cashier
            ON cashier.id = p.received_by
    ";

    $conditions = [];
    $params = [];

    if ($user['role'] === 'student') {
        $conditions[] = 'a.student_id = ?';
        $params[] = $user['id'];
    } elseif ($user['role'] !== 'cashier') {
        payment_error(
            'You do not have permission to access this resource.',
            403
        );
    }

    if (isset($_GET['assessment_id'])) {
        $filter = (string) $_GET['assessment_id'];

        if (!ctype_digit($filter) || (int) $filter < 1) {
            payment_error('Invalid assessment_id filter.', 422);
        }

        $conditions[] = 'p.assessment_id = ?';
        $params[] = (int) $filter;
    }

    if (isset($_GET['schedule_id'])) {
        $filter = (string) $_GET['schedule_id'];

        if (!ctype_digit($filter) || (int) $filter < 1) {
            payment_error('Invalid schedule_id filter.', 422);
        }

        $conditions[] = 'p.schedule_id = ?';
        $params[] = (int) $filter;
    }

    if ($conditions) {
        $sql .= ' WHERE ' . implode(' AND ', $conditions);
    }

    $sql .= ' ORDER BY p.payment_date DESC, p.id DESC';

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);

    payment_json([
        'success' => true,
        'data' => $stmt->fetchAll()
    ]);
}

/* ==========================================
   POST - Record Payment
========================================== */

if ($method === 'POST') {
    require_role(['cashier']);

    $data = payment_input();

    $assessmentId = filter_var(
        $data['assessment_id'] ?? null,
        FILTER_VALIDATE_INT
    );

    $scheduleId = filter_var(
        $data['schedule_id'] ?? null,
        FILTER_VALIDATE_INT
    );

    $receiptNumber = trim(
        (string) ($data['receipt_number'] ?? '')
    );

    $amountPaid = $data['amount_paid'] ?? null;
    $paymentMethod = $data['payment_method'] ?? '';
    $paymentDate = $data['payment_date'] ?? date('Y-m-d H:i:s');
    $remarks = trim((string) ($data['remarks'] ?? ''));

    if (
        !$assessmentId || $assessmentId < 1 ||
        !$scheduleId || $scheduleId < 1 ||
        $receiptNumber === '' ||
        strlen($receiptNumber) > 50 ||
        !valid_payment_amount($amountPaid) ||
        !in_array(
            $paymentMethod,
            ['cash', 'gcash', 'bank_transfer'],
            true
        ) ||
        !valid_payment_date($paymentDate)
    ) {
        payment_error(
            'Please provide valid payment information.',
            422
        );
    }

    try {
        $pdo->beginTransaction();

        $stmt = $pdo->prepare(
            "SELECT
                a.id,
                a.status AS assessment_status,
                s.id AS schedule_id,
                s.status AS schedule_status,
                s.exam_period,
                s.amount_due
             FROM assessments a
             INNER JOIN installment_schedules s
                ON s.assessment_id = a.id
             WHERE a.id = ? AND s.id = ?
             FOR UPDATE"
        );

        $stmt->execute([$assessmentId, $scheduleId]);
        $record = $stmt->fetch();

        if (
            !$record ||
            $record['assessment_status'] !== 'active'
        ) {
            $pdo->rollBack();

            payment_error(
                'Active assessment or schedule not found.',
                404
            );
        }

        if ($record['schedule_status'] !== 'active') {
            $pdo->rollBack();

            payment_error(
                'Cannot record payment for a cancelled schedule.',
                409
            );
        }

        // Enforce sequential installment payments.
        $examPeriod = $record['exam_period'];

        if ($examPeriod === 'midterm') {
            $eligibility = can_receive_exam_permit(
                (int) $assessmentId,
                'prelim'
            );

            if (!$eligibility['eligible']) {
                $pdo->rollBack();

                payment_error(
                    'Midterm payment is locked. The Prelim installment must be fully paid first.',
                    409
                );
            }
        }

        if ($examPeriod === 'final') {
            $eligibility = can_receive_exam_permit(
                (int) $assessmentId,
                'midterm'
            );

            if (!$eligibility['eligible']) {
                $pdo->rollBack();

                payment_error(
                    'Final payment is locked. The Prelim and Midterm installments must be fully paid first.',
                    409
                );
            }
        }

        $stmt = $pdo->prepare(
            "SELECT COALESCE(SUM(amount_paid), 0)
             FROM payments
             WHERE schedule_id = ?
               AND status = 'posted'"
        );

        $stmt->execute([$scheduleId]);
        $paid = (float) $stmt->fetchColumn();

        $remaining = round(
            (float) $record['amount_due'] - $paid,
            2
        );

        $amount = round((float) $amountPaid, 2);

        if ($amount > $remaining) {
            $pdo->rollBack();

            payment_error(
                'Payment exceeds the remaining balance.',
                422
            );
        }

        $stmt = $pdo->prepare(
            "INSERT INTO payments
                (
                    assessment_id,
                    schedule_id,
                    received_by,
                    receipt_number,
                    amount_paid,
                    payment_method,
                    payment_date,
                    status,
                    remarks
                )
             VALUES (?, ?, ?, ?, ?, ?, ?, 'posted', ?)"
        );

        $stmt->execute([
            $assessmentId,
            $scheduleId,
            $user['id'],
            $receiptNumber,
            $amount,
            $paymentMethod,
            $paymentDate,
            $remarks
        ]);

        $paymentId = (int) $pdo->lastInsertId();

        $pdo->commit();

        payment_json([
            'success' => true,
            'message' => 'Payment recorded successfully.',
            'data' => [
                'id' => $paymentId
            ]
        ], 201);

    } catch (PDOException $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }

        if (is_duplicate_key_error($e)) {
            payment_error(
                'Receipt number already exists.',
                409
            );
        }

        payment_error(
            'Unable to record payment. Please check the provided information.',
            422
        );
    }
}

/* ==========================================
   PUT - Update Payment
========================================== */

if ($method === 'PUT') {
    require_role(['cashier']);

    $data = payment_input();

    $id = filter_var(
        $data['id'] ?? null,
        FILTER_VALIDATE_INT
    );

    $receiptNumber = trim(
        (string) ($data['receipt_number'] ?? '')
    );

    $amountPaid = $data['amount_paid'] ?? null;
    $paymentMethod = $data['payment_method'] ?? '';
    $paymentDate = $data['payment_date'] ?? null;
    $remarks = trim((string) ($data['remarks'] ?? ''));

    if (
        !$id || $id < 1 ||
        $receiptNumber === '' ||
        strlen($receiptNumber) > 50 ||
        !valid_payment_amount($amountPaid) ||
        !in_array(
            $paymentMethod,
            ['cash', 'gcash', 'bank_transfer'],
            true
        ) ||
        !valid_payment_date($paymentDate)
    ) {
        payment_error(
            'Please provide valid payment information.',
            422
        );
    }

    try {
        $pdo->beginTransaction();

        $stmt = $pdo->prepare(
            "SELECT
                p.*,
                s.amount_due,
                s.exam_period,
                s.status AS schedule_status,
                a.status AS assessment_status
             FROM payments p
             INNER JOIN installment_schedules s
                ON s.id = p.schedule_id
             INNER JOIN assessments a
                ON a.id = p.assessment_id
             WHERE p.id = ?
             FOR UPDATE"
        );

        $stmt->execute([$id]);
        $payment = $stmt->fetch();

        if (!$payment) {
            $pdo->rollBack();

            payment_error('Payment not found.', 404);
        }

        if ($payment['status'] !== 'posted') {
            $pdo->rollBack();

            payment_error(
                'Only posted payments can be updated.',
                409
            );
        }

        if (
            $payment['schedule_status'] !== 'active' ||
            $payment['assessment_status'] !== 'active'
        ) {
            $pdo->rollBack();

            payment_error(
                'Cannot update a payment under an inactive schedule or assessment.',
                409
            );
        }

        $stmt = $pdo->prepare(
            "SELECT COALESCE(SUM(amount_paid), 0)
             FROM payments
             WHERE schedule_id = ?
               AND status = 'posted'
               AND id <> ?"
        );

        $stmt->execute([
            $payment['schedule_id'],
            $id
        ]);

        $otherPayments = (float) $stmt->fetchColumn();

        $amount = round((float) $amountPaid, 2);

        $projectedPaid = round($otherPayments + $amount, 2);

        if ($projectedPaid > (float) $payment['amount_due']) {
            $pdo->rollBack();

            payment_error(
                'Updated payment exceeds the remaining balance.',
                422
            );
        }

        // Prevent reducing an earlier installment below full payment
        // when a later installment already has a posted payment.
        $projectedRemaining = round(
            (float) $payment['amount_due'] - $projectedPaid,
            2
        );

        if (
            $projectedRemaining > 0 &&
            has_posted_later_installments(
                $pdo,
                (int) $payment['assessment_id'],
                $payment['exam_period']
            )
        ) {
            $pdo->rollBack();

            payment_error(
                'Cannot reduce this payment. A later installment already has a payment, so this installment must remain fully paid.',
                409
            );
        }

        $stmt = $pdo->prepare(
            "UPDATE payments
             SET
                receipt_number = ?,
                amount_paid = ?,
                payment_method = ?,
                payment_date = ?,
                remarks = ?
             WHERE id = ?"
        );

        $stmt->execute([
            $receiptNumber,
            $amount,
            $paymentMethod,
            $paymentDate,
            $remarks,
            $id
        ]);

        $pdo->commit();

        payment_json([
            'success' => true,
            'message' => 'Payment updated successfully.'
        ]);

    } catch (PDOException $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }

        if (is_duplicate_key_error($e)) {
            payment_error(
                'Receipt number already exists.',
                409
            );
        }

        payment_error(
            'Unable to update payment. Please check the provided information.',
            422
        );
    }
}

/* ==========================================
   DELETE - Void Payment
========================================== */

if ($method === 'DELETE') {
    require_role(['cashier']);

    $data = payment_input();

    $id = filter_var(
        $data['id'] ?? null,
        FILTER_VALIDATE_INT
    );

    if (!$id || $id < 1) {
        payment_error(
            'Please provide a valid payment ID.',
            422
        );
    }

    try {
        $pdo->beginTransaction();

        $stmt = $pdo->prepare(
            "SELECT
                p.*,
                s.amount_due,
                s.exam_period,
                s.status AS schedule_status,
                a.status AS assessment_status
             FROM payments p
             INNER JOIN installment_schedules s
                ON s.id = p.schedule_id
             INNER JOIN assessments a
                ON a.id = p.assessment_id
             WHERE p.id = ?
             FOR UPDATE"
        );

        $stmt->execute([$id]);
        $payment = $stmt->fetch();

        if (!$payment) {
            $pdo->rollBack();

            payment_error('Payment not found.', 404);
        }

        if ($payment['status'] !== 'posted') {
            $pdo->rollBack();

            payment_error(
                'Payment is already voided.',
                409
            );
        }

        if (
            $payment['schedule_status'] !== 'active' ||
            $payment['assessment_status'] !== 'active'
        ) {
            $pdo->rollBack();

            payment_error(
                'Cannot void a payment under an inactive schedule or assessment.',
                409
            );
        }

        // Calculate the remaining paid amount after voiding this payment.
        $stmt = $pdo->prepare(
            "SELECT COALESCE(SUM(amount_paid), 0)
             FROM payments
             WHERE schedule_id = ?
               AND status = 'posted'"
        );

        $stmt->execute([$payment['schedule_id']]);
        $currentPaid = (float) $stmt->fetchColumn();

        $projectedPaid = round(
            $currentPaid - (float) $payment['amount_paid'],
            2
        );

        $projectedRemaining = round(
            (float) $payment['amount_due'] - $projectedPaid,
            2
        );

        // Do not allow voiding if it would break the payment sequence.
        if (
            $projectedRemaining > 0 &&
            has_posted_later_installments(
                $pdo,
                (int) $payment['assessment_id'],
                $payment['exam_period']
            )
        ) {
            $pdo->rollBack();

            payment_error(
                'Cannot void this payment. A later installment already has a payment, so this installment must remain fully paid.',
                409
            );
        }

        $stmt = $pdo->prepare(
            "UPDATE payments
             SET status = 'voided'
             WHERE id = ?
               AND status = 'posted'"
        );

        $stmt->execute([$id]);

        if ($stmt->rowCount() === 0) {
            $pdo->rollBack();

            payment_error(
                'Payment could not be voided.',
                409
            );
        }

        $pdo->commit();

        payment_json([
            'success' => true,
            'message' => 'Payment voided successfully.'
        ]);

    } catch (PDOException $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }

        payment_error(
            'Unable to void payment. Please try again.',
            422
        );
    }
}

/* ==========================================
   Unsupported HTTP Method
========================================== */

header('Allow: GET, POST, PUT, DELETE');

payment_error('Method not allowed.', 405);
