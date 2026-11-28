<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';

// Start a secure PHP session.
if (session_status() === PHP_SESSION_NONE) {
    session_set_cookie_params([
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'
    ]);

    session_start();
}

// Get the currently logged-in user.
function current_user(): ?array
{
    if (empty($_SESSION['user_id'])) {
        return null;
    }

    $stmt = db()->prepare(
        'SELECT id, full_name, username, student_number, role, status
         FROM users
         WHERE id = ?
         LIMIT 1'
    );

    $stmt->execute([$_SESSION['user_id']]);
    $user = $stmt->fetch();

    // Reject deleted or deactivated accounts.
    if (!$user || $user['status'] !== 'active') {
        $_SESSION = [];
        session_destroy();
        return null;
    }

    return $user;
}

// Require the user to be logged in.
function require_login(): array
{
    $user = current_user();

    if (!$user) {
        json_out(['error' => 'Please log in first.'], 401);
    }

    return $user;
}

// Require a specific user role.
function require_role(array $roles): array
{
    $user = require_login();

    if (!in_array($user['role'], $roles, true)) {
        json_out(['error' => 'You do not have permission to access this resource.'], 403);
    }

    return $user;
}
