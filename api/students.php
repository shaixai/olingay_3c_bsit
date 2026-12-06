<?php
declare(strict_types=1);

require_once __DIR__ . '/_auth.php';

// Everything in this file is for cashiers only.
require_login();
require_role(['cashier']);

$method = $_SERVER['REQUEST_METHOD'];

// GET: List active students.
if ($method === 'GET') {

    $stmt = db()->prepare("
        SELECT
            id,
            full_name,
            username,
            student_number,
            email,
            gender,
            course,
            status
        FROM users
        WHERE role = 'student'
          AND status = 'active'
        ORDER BY full_name ASC
    ");

    $stmt->execute();

    json_out([
        'success' => true,
        'data' => $stmt->fetchAll()
    ]);
}

// POST: Create a student account.
if ($method === 'POST') {

    $data = json_in();

    // Read a value only if it is text; anything else counts as empty.
    $read = function (string $key) use ($data): string {
        return is_string($data[$key] ?? null) ? $data[$key] : '';
    };

    // Only these four values are accepted from the browser. The Student ID,
    // username, password, role and status are all set by the server.
    $fullName = trim($read('full_name'));
    $email = trim($read('email'));
    $gender = $read('gender');
    $course = $read('course');

    // Validate every field and collect the problems.
    $errors = [];

    if (!preg_match('/^.{2,150}$/Du', $fullName)) {
        $errors['full_name'] = 'Full name is required (2 to 150 characters).';
    }

    if (strlen($email) > 150 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        $errors['email'] = 'Please enter a valid email address.';
    }

    if (!in_array($gender, ['female', 'male'], true)) {
        $errors['gender'] = 'Please select a gender.';
    }

    if (!in_array($course, ['BSBA', 'BSIT', 'BSED', 'BEED'], true)) {
        $errors['course'] = 'Please select a course.';
    }

    if ($errors) {
        json_out([
            'error' => implode(' ', $errors),
            'errors' => $errors
        ], 422);
    }

    $pdo = db();

    // Check for a duplicate email among ALL accounts.
    $stmt = $pdo->prepare('SELECT id FROM users WHERE email = ? LIMIT 1');
    $stmt->execute([$email]);

    if ($stmt->fetch()) {
        json_out([
            'error' => 'Email address is already registered.',
            'errors' => ['email' => 'Email address is already registered.']
        ], 409);
    }

    $passwordHash = password_hash('student@123', PASSWORD_DEFAULT);
    $year = (new DateTime('now', new DateTimeZone('Asia/Manila')))->format('Y');

    // An older account may already use the number for a new database ID
    // (typed by hand). If so, undo and try again with the next ID.
    for ($attempt = 1; $attempt <= 20; $attempt++) {
        try {
            $pdo->beginTransaction();

            // 1. Insert with a temporary, unique username.
            $insert = $pdo->prepare("
                INSERT INTO users
                    (full_name, username, email, gender, course,
                     password, role, status)
                VALUES (?, ?, ?, ?, ?, ?, 'student', 'active')
            ");

            $insert->execute([
                $fullName,
                'tmp-' . bin2hex(random_bytes(16)),
                $email,
                $gender,
                $course,
                $passwordHash
            ]);

            // 2. Build the Student ID from the new database ID.
            $id = (int) $pdo->lastInsertId();
            $studentNumber = sprintf('%s-%04d', $year, $id);

            // 3. Save it as the Student ID and as the login username.
            $update = $pdo->prepare('
                UPDATE users
                SET student_number = ?, username = ?
                WHERE id = ?
            ');

            $update->execute([$studentNumber, $studentNumber, $id]);

            $pdo->commit();

            json_out([
                'success' => true,
                'message' => 'Student account created successfully.',
                'student_id' => $id,
                'student_number' => $studentNumber
            ], 201);

        } catch (Throwable $e) {
            // Never leave a half-made account behind.
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }

            // 23000 means the Student ID or username is already taken.
            if (!($e instanceof PDOException) || $e->getCode() !== '23000') {
                throw $e;
            }
        }
    }

    json_out([
        'error' => 'Unable to generate a unique Student ID. Please contact the administrator.'
    ], 409);
}

// Unsupported HTTP method.
json_out(['error' => 'Method not allowed.'], 405);
