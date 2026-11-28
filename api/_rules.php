<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';

/**
 * Calculate the remaining balance of an assessment.
 * Voided payments are excluded.
 */
function get_assessment_balance(int $assessmentId): float
{
    $stmt = db()->prepare("
        SELECT
            a.total_fees -
            COALESCE(SUM(
                CASE
                    WHEN p.status = 'posted' THEN p.amount_paid
                    ELSE 0
                END
            ), 0) AS remaining_balance
        FROM assessments a
        LEFT JOIN payments p
            ON p.assessment_id = a.id
        WHERE a.id = ?
        GROUP BY a.id, a.total_fees
    ");

    $stmt->execute([$assessmentId]);
    $result = $stmt->fetch();

    if (!$result) {
        return 0.00;
    }

    return round((float) $result['remaining_balance'], 2);
}

/**
 * Get the payment status of one installment.
 */
function get_schedule_payment_status(int $scheduleId): array
{
    $stmt = db()->prepare("
        SELECT
            s.id,
            s.amount_due,
            COALESCE(SUM(
                CASE
                    WHEN p.status = 'posted' THEN p.amount_paid
                    ELSE 0
                END
            ), 0) AS amount_paid
        FROM installment_schedules s
        LEFT JOIN payments p
            ON p.schedule_id = s.id
        WHERE s.id = ?
          AND s.status = 'active'
        GROUP BY s.id, s.amount_due
    ");

    $stmt->execute([$scheduleId]);
    $result = $stmt->fetch();

    if (!$result) {
        return [
            'exists' => false,
            'fully_paid' => false,
            'amount_due' => 0.00,
            'amount_paid' => 0.00,
            'remaining' => 0.00
        ];
    }

    $due = round((float) $result['amount_due'], 2);
    $paid = round((float) $result['amount_paid'], 2);
    $remaining = round($due - $paid, 2);

    return [
        'exists' => true,
        'fully_paid' => $remaining === 0.0,
        'amount_due' => $due,
        'amount_paid' => $paid,
        'remaining' => $remaining
    ];
}

/**
 * Check if a student qualifies for an exam permit.
 *
 * Prelim: Prelim installment must be paid.
 * Midterm: Prelim and Midterm must be paid.
 * Final: Prelim, Midterm, and Final must be paid.
 */
function can_receive_exam_permit(
    int $assessmentId,
    string $examPeriod
): array {

    $requiredPeriods = [
        'prelim' => ['prelim'],
        'midterm' => ['prelim', 'midterm'],
        'final' => ['prelim', 'midterm', 'final']
    ];

    if (!isset($requiredPeriods[$examPeriod])) {
        return [
            'eligible' => false,
            'message' => 'Invalid exam period.'
        ];
    }

    $stmt = db()->prepare("
        SELECT id, total_fees
        FROM assessments
        WHERE id = ?
          AND status = 'active'
    ");

    $stmt->execute([$assessmentId]);
    $assessment = $stmt->fetch();

    if (!$assessment) {
        return [
            'eligible' => false,
            'message' => 'Assessment not found or inactive.'
        ];
    }

    $periods = $requiredPeriods[$examPeriod];
    $placeholders = implode(',', array_fill(0, count($periods), '?'));

    $sql = "
        SELECT
            s.id,
            s.exam_period,
            s.amount_due,
            COALESCE(SUM(
                CASE
                    WHEN p.status = 'posted' THEN p.amount_paid
                    ELSE 0
                END
            ), 0) AS amount_paid
        FROM installment_schedules s
        LEFT JOIN payments p
            ON p.schedule_id = s.id
        WHERE s.assessment_id = ?
          AND s.exam_period IN ($placeholders)
          AND s.status = 'active'
        GROUP BY s.id, s.exam_period, s.amount_due
    ";

    $stmt = db()->prepare($sql);
    $stmt->execute(array_merge([$assessmentId], $periods));
    $schedules = $stmt->fetchAll();

    $statuses = [];
    $eligible = true;

    foreach ($periods as $period) {
        $found = false;

        foreach ($schedules as $schedule) {
            if ($schedule['exam_period'] !== $period) {
                continue;
            }

            $found = true;
            $due = round((float) $schedule['amount_due'], 2);
            $paid = round((float) $schedule['amount_paid'], 2);
            $remaining = round($due - $paid, 2);

            $fullyPaid = $remaining === 0.0;

            if (!$fullyPaid) {
                $eligible = false;
            }

            $statuses[$period] = [
                'amount_due' => $due,
                'amount_paid' => $paid,
                'remaining' => $remaining,
                'fully_paid' => $fullyPaid
            ];
        }

        if (!$found) {
            $eligible = false;
            $statuses[$period] = [
                'fully_paid' => false,
                'message' => 'Installment schedule not found.'
            ];
        }
    }

    return [
        'eligible' => $eligible,
        'exam_period' => $examPeriod,
        'installments' => $statuses,
        'message' => $eligible
            ? 'Student is eligible for the exam permit.'
            : 'Student must complete the required installment payments.'
    ];
}
