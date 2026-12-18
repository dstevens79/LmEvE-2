<?php
// Return the browser-bound app session user (admin or ESI).
// This is NOT "last ESI login in the database".
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/session.php';

if (strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
  http_response_code(405);
  echo 'Method Not Allowed';
  exit;
}

try {
  $user = api_checked_session_user(true);
  require_once __DIR__.'/../_lib/dataset-revisions.php';
  if ($user) $user['cache_scope']=dataset_scope($user);
  header('Cache-Control: private, no-store');
  if (session_status() === PHP_SESSION_ACTIVE) session_write_close();
  api_respond(['ok' => true, 'authenticated' => $user !== null, 'user' => $user]);
} catch (Throwable $e) {
  api_fail(503, 'Could not verify the LMeve session. Try again.');
}
