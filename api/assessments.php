<?php
declare(strict_types=1);

require_once __DIR__ . '/_auth.php';

$method = $_SERVER['REQUEST_METHOD'];
$user = require_login();

/**
 * Check whether the selected user is an active student.
 */
function valid_assessment_student(int $studentId): bool
{
    $stmt = db()->prepare("
        SELECT id
        FROM users
        WHERE id = ?
          AND role = 'student'
          AND status = 'active'
        LIMIT 1
    ");

    $stmt->execute([$studentId]);

    return (bool) $stmt->fetch();
}

// GET: View assessments.
if ($method === 'GET') {

    $page = max(1, (int) ($_GET['page'] ?? 1));
    $limit = min(100, max(1, (int) ($_GET['limit'] ?? 20)));
    $offset = ($page - 1) * $limit;
    $search = trim($_GET['search'] ?? '');

    $where = [];
    $params = [];

    // Students can only view their own assessments.
    if ($user['role'] === 'student') {
        $where[] = 'a.student_id = ?';
        $params[] = $user['id'];
    }

    if ($search !== '') {
        $where[] = "(
            u.full_name LIKE ?
            OR u.student_number LIKE ?
            OR a.academic_year LIKE ?
        )";

        $keyword = "%{$search}%";

        $params[] = $keyword;
        $params[] = $keyword;
        $params[] = $keyword;
    }

    // ?outstanding=1 lists only active assessments that still have a balance.
    // Fully paid ones are left out. Only posted payments count as paid.
    if (($_GET['outstanding'] ?? '') === '1') {
        $where[] = "a.status = 'active'";
        $where[] = "a.total_fees > (
            SELECT COALESCE(SUM(p.amount_paid), 0)
            FROM payments p
            WHERE p.assessment_id = a.id
              AND p.status = 'posted'
        )";
    }

    $whereSQL = $where
        ? 'WHERE ' . implode(' AND ', $where)
        : '';

    // Count matching assessments.
    $countStmt = db()->prepare("
        SELECT COUNT(*)
        FROM assessments a
        JOIN users u ON u.id = a.student_id
        $whereSQL
    ");

    $countStmt->execute($params);
    $total = (int) $countStmt->fetchColumn();

    // Retrieve assessments.
    $stmt = db()->prepare("
        SELECT
            a.id,
            a.student_id,
            u.full_name AS student_name,
            u.student_number,
            a.academic_year,
            a.semester,
            a.total_fees,
            a.description,
            a.status,
            a.created_at,
            a.updated_at
        FROM assessments a
        JOIN users u ON u.id = a.student_id
        $whereSQL
        ORDER BY a.created_at DESC
        LIMIT $limit OFFSET $offset
    ");

    $stmt->execute($params);

    json_out([
        'success' => true,
        'data' => $stmt->fetchAll(),
        'pagination' => [
            'page' => $page,
            'limit' => $limit,
            'total' => $total,
            'total_pages' => (int) ceil($total / $limit)
        ]
    ]);
}

// All remaining operations are cashier-only.
if ($method === 'POST' || $method === 'PUT' || $method === 'DELETE') {
    require_role(['cashier']);
}

// POST: Create an assessment.
if ($method === 'POST') {

    $data = json_in();

    $studentId = filter_var(
        $data['student_id'] ?? null,
        FILTER_VALIDATE_INT
    );

    $academicYear = trim($data['academic_year'] ?? '');
    $semester = $data['semester'] ?? '';
    $totalFees = $data['total_fees'] ?? null;
    $description = trim($data['description'] ?? '');

    $validSemesters = [
        'first_semester',
        'second_semester',
        'summer'
    ];

    if (
        !$studentId ||
        $academicYear === '' ||
        !in_array($semester, $validSemesters, true) ||
        !is_numeric($totalFees) ||
        (float) $totalFees <= 0
    ) {
        json_out([
            'error' => 'Please provide valid assessment information.'
        ], 422);
    }

    if (!preg_match('/^\d{4}-\d{4}$/', $academicYear)) {
        json_out([
            'error' => 'Academic year must use the format YYYY-YYYY.'
        ], 422);
    }

    if (!valid_assessment_student($studentId)) {
        json_out([
            'error' => 'The selected student does not exist or is inactive.'
        ], 422);
    }

    try {
        $stmt = db()->prepare("
            INSERT INTO assessments
                (student_id, academic_year, semester,
                 total_fees, description, status)
            VALUES (?, ?, ?, ?, ?, 'active')
        ");

        $stmt->execute([
            $studentId,
            $academicYear,
            $semester,
            $totalFees,
            $description !== '' ? $description : null
        ]);

        json_out([
            'success' => true,
            'message' => 'Assessment created successfully.',
            'assessment_id' => (int) db()->lastInsertId()
        ], 201);

    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            json_out([
                'error' => 'An assessment already exists for this student, academic year, and semester.'
            ], 409);
        }

        throw $e;
    }
}

// PUT: Update an assessment.
if ($method === 'PUT') {

    $data = json_in();

    $id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT);
    $studentId = filter_var(
        $data['student_id'] ?? null,
        FILTER_VALIDATE_INT
    );

    $academicYear = trim($data['academic_year'] ?? '');
    $semester = $data['semester'] ?? '';
    $totalFees = $data['total_fees'] ?? null;
    $description = trim($data['description'] ?? '');

    $validSemesters = [
        'first_semester',
        'second_semester',
        'summer'
    ];

    if (
        !$id ||
        !$studentId ||
        $academicYear === '' ||
        !in_array($semester, $validSemesters, true) ||
        !is_numeric($totalFees) ||
        (float) $totalFees <= 0 ||
        !preg_match('/^\d{4}-\d{4}$/', $academicYear)
    ) {
        json_out([
            'error' => 'Please provide valid assessment information.'
        ], 422);
    }

    if (!valid_assessment_student($studentId)) {
        json_out([
            'error' => 'The selected student does not exist or is inactive.'
        ], 422);
    }

    $check = db()->prepare("
        SELECT id
        FROM assessments
        WHERE id = ? AND status = 'active'
    ");

    $check->execute([$id]);

    if (!$check->fetch()) {
        json_out([
            'error' => 'Active assessment not found.'
        ], 404);
    }

    // Preserve financial history once schedules or payments exist.
    $history = db()->prepare("
        SELECT
            (SELECT COUNT(*) FROM installment_schedules
             WHERE assessment_id = ?) AS schedules,
            (SELECT COUNT(*) FROM payments
             WHERE assessment_id = ?) AS payments
    ");

    $history->execute([$id, $id]);
    $records = $history->fetch();

    if (
        (int) $records['schedules'] > 0 ||
        (int) $records['payments'] > 0
    ) {
        json_out([
            'error' => 'This assessment cannot be edited because installment schedules or payment records already exist.'
        ], 409);
    }

    try {
        $stmt = db()->prepare("
            UPDATE assessments
            SET student_id = ?,
                academic_year = ?,
                semester = ?,
                total_fees = ?,
                description = ?
            WHERE id = ?
              AND status = 'active'
        ");

        $stmt->execute([
            $studentId,
            $academicYear,
            $semester,
            $totalFees,
            $description !== '' ? $description : null,
            $id
        ]);

        json_out([
            'success' => true,
            'message' => 'Assessment updated successfully.'
        ]);

    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            json_out([
                'error' => 'An assessment already exists for this student, academic year, and semester.'
            ], 409);
        }

        throw $e;
    }
}

// DELETE: Cancel an assessment instead of permanently deleting it.
if ($method === 'DELETE') {

    $data = json_in();
    $id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT);

    if (!$id) {
        json_out([
            'error' => 'A valid assessment ID is required.'
        ], 422);
    }

    // Check whether the assessment exists and is active.
    $check = db()->prepare("
        SELECT id
        FROM assessments
        WHERE id = ?
          AND status = 'active'
    ");

    $check->execute([$id]);

    if (!$check->fetch()) {
        json_out([
            'error' => 'Active assessment not found.'
        ], 404);
    }

    // Prevent cancellation if schedules or payment records exist.
    $history = db()->prepare("
        SELECT
            (SELECT COUNT(*)
             FROM installment_schedules
             WHERE assessment_id = ?) AS schedules,

            (SELECT COUNT(*)
             FROM payments
             WHERE assessment_id = ?) AS payments
    ");

    $history->execute([$id, $id]);
    $records = $history->fetch();

    if (
        (int) $records['schedules'] > 0 ||
        (int) $records['payments'] > 0
    ) {
        json_out([
            'error' => 'This assessment cannot be cancelled because installment schedules or payment records already exist.'
        ], 409);
    }

    // Cancel the assessment.
    $stmt = db()->prepare("
        UPDATE assessments
        SET status = 'cancelled'
        WHERE id = ?
          AND status = 'active'
    ");

    $stmt->execute([$id]);

    json_out([
        'success' => true,
        'message' => 'Assessment cancelled successfully.'
    ]);
}

// Unsupported HTTP method.
json_out([
    'error' => 'Method not allowed.'
], 405);
