<?php
declare(strict_types=1);

require_once __DIR__ . '/_auth.php';

// Only accept POST requests.
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_out(['error' => 'Method not allowed.'], 405);
}

// Read login information.
$data = json_in();

$username = trim($data['username'] ?? '');
$password = $data['password'] ?? '';

if ($username === '' || $password === '') {
    json_out([
        'error' => 'Username and password are required.'
    ], 422);
}

// Find the account.
$stmt = db()->prepare("
    SELECT id, full_name, username, student_number,
           password, role, status
    FROM users
    WHERE username = ?
    LIMIT 1
");

$stmt->execute([$username]);
$user = $stmt->fetch();

// Verify account and password.
if (
    !$user ||
    $user['status'] !== 'active' ||
    !password_verify($password, $user['password'])
) {
    json_out([
        'error' => 'Invalid username or password.'
    ], 401);
}

// Regenerate session ID after successful login.
session_regenerate_id(true);

// Store user information in the session.
$_SESSION['user_id'] = (int) $user['id'];

// Return account information without the password.
unset($user['password']);

json_out([
    'success' => true,
    'message' => 'Login successful.',
    'user' => $user
]);
