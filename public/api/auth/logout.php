<?php
// Destroy the browser-bound app session.
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/session.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
  http_response_code(405);
  echo 'Method Not Allowed';
  exit;
}

api_session_clear(true);
api_respond(['ok' => true, 'loggedOut' => true]);
