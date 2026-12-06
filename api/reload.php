<?php
declare(strict_types=1);

require_once __DIR__ . '/_auth.php';

$user = require_login();

json_out([
    'success' => true,
    'user' => [
        'id' => (int) $user['id'],
        'full_name' => $user['full_name'],
        'username' => $user['username'],
        'student_number' => $user['student_number'],
        'role' => $user['role'],
        'status' => $user['status'],
    ]
]);
