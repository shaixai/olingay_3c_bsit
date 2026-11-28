<?php
declare(strict_types=1);

require_once __DIR__ . '/_auth.php';

$user = require_login();

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    header('Allow: GET');
    json_out(['error' => 'Method not allowed.'], 405);
}

$assessmentId = filter_var(
    $_GET['assessment_id'] ?? null,
    FILTER_VALIDATE_INT
);

$examPeriod = strtolower(trim($_GET['exam_period'] ?? ''));

$validPeriods = ['prelim', 'midterm', 'final'];

if (!$assessmentId || !in_array($examPeriod, $validPeriods, true)) {
    json_out([
        'error' => 'Please provide a valid assessment ID and exam period.'
    ], 422);
}

try {
    $pdo = db();

    // Find the assessment and verify student ownership.
    $sql = "
        SELECT id, student_id, total_fees, status
        FROM assessments
        WHERE id = ?
    ";

    $stmt = $pdo->prepare($sql);
    $stmt->execute([$assessmentId]);
    $assessment = $stmt->fetch();

    if (!$assessment || $assessment['status'] !== 'active') {
        json_out(['error' => 'Active assessment not found.'], 404);
    }

    // Students may only access their own assessment.
    if (
        $user['role'] === 'student' &&
        (int) $assessment['student_id'] !== (int) $user['id']
    ) {
        json_out([
            'error' => 'You do not have permission to access this assessment.'
        ], 403);
    }

    if (!in_array($user['role'], ['cashier', 'student'], true)) {
        json_out([
            'error' => 'You do not have permission to access this resource.'
        ], 403);
    }

    // Retrieve all installment schedules and posted payments.
    $stmt = $pdo->prepare("
        SELECT
            s.id,
            s.exam_period,
            s.amount_due,
            s.status,
            COALESCE(
                SUM(
                    CASE
                        WHEN p.status = 'posted' THEN p.amount_paid
                        ELSE 0
                    END
                ), 0
            ) AS amount_paid
        FROM installment_schedules s
        LEFT JOIN payments p ON p.schedule_id = s.id
        WHERE s.assessment_id = ?
        GROUP BY s.id, s.exam_period, s.amount_due, s.status
        ORDER BY FIELD(s.exam_period, 'prelim', 'midterm', 'final')
    ");

    $stmt->execute([$assessmentId]);
    $schedules = $stmt->fetchAll();

    $scheduleMap = [];

    foreach ($schedules as $schedule) {
        $scheduleMap[$schedule['exam_period']] = $schedule;
    }

    // Verify that all three active schedules exist.
    $allPeriods = ['prelim', 'midterm', 'final'];
    $scheduleTotal = 0.0;
    $structureValid = true;

    foreach ($allPeriods as $period) {
        if (
            !isset($scheduleMap[$period]) ||
            $scheduleMap[$period]['status'] !== 'active'
        ) {
            $structureValid = false;
            continue;
        }

        $scheduleTotal += (float) $scheduleMap[$period]['amount_due'];
    }

    // All schedule amounts must equal the assessment total.
    if (
        round($scheduleTotal, 2) !==
        round((float) $assessment['total_fees'], 2)
    ) {
        $structureValid = false;
    }

    // Determine which installments are required.
    $requiredPeriods = match ($examPeriod) {
        'prelim' => ['prelim'],
        'midterm' => ['prelim', 'midterm'],
        'final' => ['prelim', 'midterm', 'final']
    };

    $eligibilityDetails = [];
    $eligible = $structureValid;

    foreach ($requiredPeriods as $period) {
        if (
            !isset($scheduleMap[$period]) ||
            $scheduleMap[$period]['status'] !== 'active'
        ) {
            $eligibilityDetails[$period] = [
                'status' => 'missing_or_cancelled',
                'eligible' => false
            ];

            $eligible = false;
            continue;
        }

        $schedule = $scheduleMap[$period];

        $amountDue = round((float) $schedule['amount_due'], 2);
        $amountPaid = round((float) $schedule['amount_paid'], 2);
        $remaining = round($amountDue - $amountPaid, 2);

        $fullyPaid = $remaining === 0.0 && $amountPaid > 0;

        $eligibilityDetails[$period] = [
            'amount_due' => $amountDue,
            'amount_paid' => $amountPaid,
            'remaining_balance' => $remaining,
            'status' => $fullyPaid ? 'paid' : 'unpaid_or_partial',
            'eligible' => $fullyPaid
        ];

        if (!$fullyPaid) {
            $eligible = false;
        }
    }

    json_out([
        'success' => true,
        'data' => [
            'assessment_id' => (int) $assessment['id'],
            'exam_period' => $examPeriod,
            'eligible' => $eligible,
            'message' => $eligible
                ? 'Student is eligible for the examination permit.'
                : 'Student is not eligible for the examination permit.',
            'schedule_structure_valid' => $structureValid,
            'required_installments' => $eligibilityDetails
        ]
    ]);

} catch (PDOException $e) {
    json_out([
        'error' => 'Unable to check examination permit eligibility.'
    ], 500);
}
