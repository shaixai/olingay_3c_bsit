<?php
declare(strict_types=1);

require_once __DIR__ . '/_auth.php';

$method = $_SERVER['REQUEST_METHOD'];
$user = require_login();

// Check whether an assessment exists and is active.
function get_active_assessment(int $assessmentId): ?array
{
    $stmt = db()->prepare("
        SELECT id, student_id, total_fees
        FROM assessments
        WHERE id = ? AND status = 'active'
        LIMIT 1
    ");

    $stmt->execute([$assessmentId]);
    $result = $stmt->fetch();

    return $result ?: null;
}

// GET: View installment schedules.
if ($method === 'GET') {

    $assessmentId = filter_var(
        $_GET['assessment_id'] ?? null,
        FILTER_VALIDATE_INT
    );

    $sql = "
        SELECT
            s.id,
            s.assessment_id,
            s.exam_period,
            s.amount_due,
            s.due_date,
            s.status,
            s.created_at,
            s.updated_at,
            a.student_id,
            CASE
                WHEN s.status = 'cancelled' THEN 'cancelled'
                WHEN COALESCE(p.amount_paid, 0) >= s.amount_due
                    THEN 'paid'
                WHEN COALESCE(p.amount_paid, 0) > 0
                    THEN 'partial'
                WHEN s.due_date < CURDATE()
                    THEN 'overdue'
                ELSE 'unpaid'
            END AS payment_status
        FROM installment_schedules s
        JOIN assessments a ON a.id = s.assessment_id
        LEFT JOIN (
            SELECT schedule_id, SUM(amount_paid) AS amount_paid
            FROM payments
            WHERE status = 'posted'
            GROUP BY schedule_id
        ) p ON p.schedule_id = s.id
        WHERE a.status = 'active'
    ";

    $params = [];

    if ($user['role'] === 'student') {
        $sql .= " AND a.student_id = ?";
        $params[] = $user['id'];
    }

    if ($assessmentId) {
        $sql .= " AND s.assessment_id = ?";
        $params[] = $assessmentId;
    }

    $sql .= " ORDER BY s.due_date ASC";

    $stmt = db()->prepare($sql);
    $stmt->execute($params);

    json_out([
        'success' => true,
        'data' => $stmt->fetchAll()
    ]);
}

// All write operations are cashier-only.
if (in_array($method, ['POST', 'PUT', 'DELETE'], true)) {
    require_role(['cashier']);
}

// POST: Create an installment schedule.
if ($method === 'POST') {

    $data = json_in();

    $assessmentId = filter_var(
        $data['assessment_id'] ?? null,
        FILTER_VALIDATE_INT
    );

    $examPeriod = $data['exam_period'] ?? '';
    $amountDue = $data['amount_due'] ?? null;
    $dueDate = $data['due_date'] ?? '';

    $validPeriods = ['prelim', 'midterm', 'final'];

    if (
        !$assessmentId ||
        !in_array($examPeriod, $validPeriods, true) ||
        !is_numeric($amountDue) ||
        (float) $amountDue <= 0 ||
        !preg_match('/^\d{4}-\d{2}-\d{2}$/', $dueDate)
    ) {
        json_out([
            'error' => 'Please provide valid installment information.'
        ], 422);
    }

    $date = DateTime::createFromFormat('!Y-m-d', $dueDate);

    if (!$date || $date->format('Y-m-d') !== $dueDate) {
        json_out(['error' => 'Invalid due date.'], 422);
    }

    $assessment = get_active_assessment($assessmentId);

    if (!$assessment) {
        json_out(['error' => 'Active assessment not found.'], 404);
    }

    $pdo = db();

    $stmt = $pdo->prepare("
        SELECT COALESCE(SUM(amount_due), 0)
        FROM installment_schedules
        WHERE assessment_id = ?
          AND status = 'active'
    ");

    $stmt->execute([$assessmentId]);
    $existingTotal = (float) $stmt->fetchColumn();

    if (
        round($existingTotal + (float) $amountDue, 2) >
        (float) $assessment['total_fees']
    ) {
        json_out([
            'error' => 'The installment total cannot exceed the assessment fees.'
        ], 422);
    }

    try {
        $stmt = $pdo->prepare("
            INSERT INTO installment_schedules
                (assessment_id, exam_period, amount_due, due_date, status)
            VALUES (?, ?, ?, ?, 'active')
        ");

        $stmt->execute([
            $assessmentId,
            $examPeriod,
            $amountDue,
            $dueDate
        ]);

        json_out([
            'success' => true,
            'message' => 'Installment schedule created successfully.',
            'schedule_id' => (int) $pdo->lastInsertId()
        ], 201);

    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            json_out([
                'error' => 'A schedule already exists for this exam period.'
            ], 409);
        }

        throw $e;
    }
}

// PUT: Update an installment schedule.
if ($method === 'PUT') {

    $data = json_in();

    $id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT);
    $assessmentId = filter_var(
        $data['assessment_id'] ?? null,
        FILTER_VALIDATE_INT
    );

    $examPeriod = $data['exam_period'] ?? '';
    $amountDue = $data['amount_due'] ?? null;
    $dueDate = $data['due_date'] ?? '';

    if (
        !$id ||
        !$assessmentId ||
        !in_array($examPeriod, ['prelim', 'midterm', 'final'], true) ||
        !is_numeric($amountDue) ||
        (float) $amountDue <= 0 ||
        !preg_match('/^\d{4}-\d{2}-\d{2}$/', $dueDate)
    ) {
        json_out(['error' => 'Please provide valid installment information.'], 422);
    }

    $date = DateTime::createFromFormat('!Y-m-d', $dueDate);

    if (!$date || $date->format('Y-m-d') !== $dueDate) {
        json_out(['error' => 'Invalid due date.'], 422);
    }

    $assessment = get_active_assessment($assessmentId);

    if (!$assessment) {
        json_out(['error' => 'Active assessment not found.'], 404);
    }

    $pdo = db();

    $check = $pdo->prepare("
        SELECT id
        FROM installment_schedules
        WHERE id = ?
          AND assessment_id = ?
          AND status = 'active'
    ");

    $check->execute([$id, $assessmentId]);

    if (!$check->fetch()) {
        json_out(['error' => 'Active schedule not found.'], 404);
    }

    $paymentCheck = $pdo->prepare("
        SELECT COUNT(*)
        FROM payments
        WHERE schedule_id = ?
    ");

    $paymentCheck->execute([$id]);

    if ((int) $paymentCheck->fetchColumn() > 0) {
        json_out([
            'error' => 'This schedule cannot be edited because payment records exist.'
        ], 409);
    }

    $totalStmt = $pdo->prepare("
        SELECT COALESCE(SUM(amount_due), 0)
        FROM installment_schedules
        WHERE assessment_id = ?
          AND status = 'active'
          AND id != ?
    ");

    $totalStmt->execute([$assessmentId, $id]);
    $otherTotal = (float) $totalStmt->fetchColumn();

    if (
        round($otherTotal + (float) $amountDue, 2) >
        (float) $assessment['total_fees']
    ) {
        json_out([
            'error' => 'The installment total cannot exceed the assessment fees.'
        ], 422);
    }

    try {
        $stmt = $pdo->prepare("
            UPDATE installment_schedules
            SET exam_period = ?,
                amount_due = ?,
                due_date = ?
            WHERE id = ?
              AND assessment_id = ?
              AND status = 'active'
        ");

        $stmt->execute([
            $examPeriod,
            $amountDue,
            $dueDate,
            $id,
            $assessmentId
        ]);

        json_out([
            'success' => true,
            'message' => 'Installment schedule updated successfully.'
        ]);

    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            json_out([
                'error' => 'A schedule already exists for this exam period.'
            ], 409);
        }

        throw $e;
    }
}

// DELETE: Cancel an installment schedule.
if ($method === 'DELETE') {

    $data = json_in();

    $id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT);

    if (!$id) {
        json_out(['error' => 'A valid schedule ID is required.'], 422);
    }

    $pdo = db();

    $check = $pdo->prepare("
        SELECT id
        FROM installment_schedules
        WHERE id = ? AND status = 'active'
    ");

    $check->execute([$id]);

    if (!$check->fetch()) {
        json_out(['error' => 'Active schedule not found.'], 404);
    }

    $paymentCheck = $pdo->prepare("
        SELECT COUNT(*)
        FROM payments
        WHERE schedule_id = ?
    ");

    $paymentCheck->execute([$id]);

    if ((int) $paymentCheck->fetchColumn() > 0) {
        json_out([
            'error' => 'This schedule cannot be cancelled because payment records exist.'
        ], 409);
    }

    $stmt = $pdo->prepare("
        UPDATE installment_schedules
        SET status = 'cancelled'
        WHERE id = ?
          AND status = 'active'
    ");

    $stmt->execute([$id]);

    json_out([
        'success' => true,
        'message' => 'Installment schedule cancelled successfully.'
    ]);
}

json_out(['error' => 'Method not allowed.'], 405);
