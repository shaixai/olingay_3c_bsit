<?php
declare(strict_types=1);

require_once __DIR__ . '/_auth.php';

$method = $_SERVER['REQUEST_METHOD'];
$user = require_login();

// Check whether an assessment exists and is active.
function get_active_assessment(int $assessmentId): ?array
{
    $stmt = db()->prepare("
        SELECT id, student_id, total_fees, academic_year
        FROM assessments
        WHERE id = ? AND status = 'active'
        LIMIT 1
    ");

    $stmt->execute([$assessmentId]);
    $result = $stmt->fetch();

    return $result ?: null;
}

// The earliest due date allowed: January 1 of the first year
// in the academic year (2026-2027 gives 2026-01-01).
function earliest_due_date(string $academicYear): string
{
    return substr($academicYear, 0, 4) . '-01-01';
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

    // Students can only view their own schedules.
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

// POST: Create the installment schedules for an assessment in one request.
// All terms that do not exist yet must be sent together.
// Either every one of them is saved, or none of them is.
if ($method === 'POST') {

    $data = json_in();

    $assessmentId = filter_var(
        $data['assessment_id'] ?? null,
        FILTER_VALIDATE_INT
    );

    $items = $data['schedules'] ?? null;

    if (!$assessmentId || !is_array($items) || count($items) === 0) {
        json_out([
            'error' => 'Please provide valid installment information.'
        ], 422);
    }

    $validPeriods = ['prelim', 'midterm', 'final'];
    $newSchedules = [];

    // Validate every term before saving anything.
    foreach ($items as $item) {
        $examPeriod = $item['exam_period'] ?? '';
        $amountDue = $item['amount_due'] ?? null;
        $dueDate = $item['due_date'] ?? '';

        if (
            !in_array($examPeriod, $validPeriods, true) ||
            isset($newSchedules[$examPeriod]) ||
            !is_numeric($amountDue) ||
            (float) $amountDue <= 0 ||
            !is_string($dueDate) ||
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

        $newSchedules[$examPeriod] = [
            'amount_due' => $amountDue,
            'due_date' => $dueDate
        ];
    }

    $pdo = db();
    $pdo->beginTransaction();

    // Undo any changes, then send the error.
    $fail = function (string $message, int $status) use ($pdo): void {
        $pdo->rollBack();
        json_out(['error' => $message], $status);
    };

    try {
        // Lock the assessment so two cashiers cannot save at the same time.
        $stmt = $pdo->prepare("
            SELECT id, total_fees, academic_year
            FROM assessments
            WHERE id = ? AND status = 'active'
            FOR UPDATE
        ");

        $stmt->execute([$assessmentId]);
        $assessment = $stmt->fetch();

        if (!$assessment) {
            $fail('Active assessment not found.', 404);
        }

        // A fully paid assessment cannot get new schedules, even when the
        // request is sent directly. Only posted payments count as paid.
        $stmt = $pdo->prepare("
            SELECT COALESCE(SUM(amount_paid), 0)
            FROM payments
            WHERE assessment_id = ?
              AND status = 'posted'
        ");

        $stmt->execute([$assessmentId]);
        $paidCents = (int) round((float) $stmt->fetchColumn() * 100);

        if ($paidCents >= (int) round((float) $assessment['total_fees'] * 100)) {
            $fail('This assessment is already fully paid.', 409);
        }

        $earliest = earliest_due_date($assessment['academic_year']);

        foreach ($newSchedules as $schedule) {
            if ($schedule['due_date'] < $earliest) {
                $fail("Due date cannot be earlier than the academic year {$assessment['academic_year']}.", 422);
            }
        }

        // Existing terms, including cancelled ones.
        $stmt = $pdo->prepare("
            SELECT exam_period, amount_due, status
            FROM installment_schedules
            WHERE assessment_id = ?
            FOR UPDATE
        ");

        $stmt->execute([$assessmentId]);

        $existingPeriods = [];
        $total = 0.0;

        foreach ($stmt->fetchAll() as $row) {
            $existingPeriods[] = $row['exam_period'];

            if ($row['status'] === 'active') {
                $total += (float) $row['amount_due'];
            }
        }

        if (array_intersect(array_keys($newSchedules), $existingPeriods)) {
            $fail('A schedule already exists for one of these exam periods.', 409);
        }

        $missing = array_diff($validPeriods, $existingPeriods);

        if (array_diff($missing, array_keys($newSchedules))) {
            $fail('Please fill in Prelim, Midterm, and Final together.', 422);
        }

        // The unscheduled fees are divided equally among the missing terms.
        // The last term takes any leftover centavos.
        $missing = array_values($missing);
        $count = count($missing);
        $remaining = (int) round(
            ((float) $assessment['total_fees'] - $total) * 100
        );

        if ($count === 0 || $remaining < $count) {
            $fail('There are no remaining fees to schedule.', 422);
        }

        $share = intdiv($remaining, $count);

        foreach ($missing as $index => $period) {
            $expected = $index === $count - 1
                ? $remaining - $share * ($count - 1)
                : $share;

            $sent = (int) round(
                (float) $newSchedules[$period]['amount_due'] * 100
            );

            if ($sent !== $expected) {
                $fail('Amounts are divided automatically and cannot be changed. Please reopen the form.', 422);
            }
        }

        $insert = $pdo->prepare("
            INSERT INTO installment_schedules
                (assessment_id, exam_period, amount_due, due_date, status)
            VALUES (?, ?, ?, ?, 'active')
        ");

        foreach ($validPeriods as $period) {
            if (isset($newSchedules[$period])) {
                $insert->execute([
                    $assessmentId,
                    $period,
                    $newSchedules[$period]['amount_due'],
                    $newSchedules[$period]['due_date']
                ]);
            }
        }

        $pdo->commit();

    } catch (PDOException $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }

        if ($e->getCode() === '23000') {
            json_out([
                'error' => 'A schedule already exists for one of these exam periods.'
            ], 409);
        }

        throw $e;
    }

    json_out([
        'success' => true,
        'message' => 'Installment schedules created successfully.'
    ], 201);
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

    if ($dueDate < earliest_due_date($assessment['academic_year'])) {
        json_out([
            'error' => "Due date cannot be earlier than the academic year {$assessment['academic_year']}."
        ], 422);
    }

    $pdo = db();

    // Check whether the schedule exists.
    $check = $pdo->prepare("
        SELECT id, amount_due
        FROM installment_schedules
        WHERE id = ?
          AND assessment_id = ?
          AND status = 'active'
    ");

    $check->execute([$id, $assessmentId]);

    $current = $check->fetch();

    if (!$current) {
        json_out(['error' => 'Active schedule not found.'], 404);
    }

    // The amount is set automatically and cannot be edited.
    if (
        (int) round((float) $amountDue * 100) !==
        (int) round((float) $current['amount_due'] * 100)
    ) {
        json_out(['error' => 'The installment amount cannot be changed.'], 422);
    }

    // Prevent changing to an exam period that already exists.
    $duplicateCheck = $pdo->prepare("
        SELECT id
        FROM installment_schedules
        WHERE assessment_id = ?
          AND exam_period = ?
          AND id != ?
        LIMIT 1
    ");

    $duplicateCheck->execute([
        $assessmentId,
        $examPeriod,
        $id
    ]);

    if ($duplicateCheck->fetch()) {
        json_out([
            'error' => 'Another schedule already exists for this exam period.'
        ], 409);
    }

    // Preserve payment history.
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

    // Validate assessment total.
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

// DELETE: A single exam period cannot be cancelled by itself.
if ($method === 'DELETE') {
    json_out([
        'error' => 'Individual installment schedules cannot be cancelled. Use Edit to correct the amount or due date.'
    ], 409);
}

// Unsupported HTTP method.
json_out([
    'error' => 'Method not allowed.'
], 405);
