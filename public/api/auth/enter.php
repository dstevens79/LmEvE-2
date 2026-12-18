<?php
// The browser returns the rotated cookie here. Deliver the current app and
// its public user together instead of reopening a cached /?auth=ok page.
declare(strict_types=1);
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/session.php';
header('Cache-Control: private, no-store');
header('Referrer-Policy: no-referrer');
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    http_response_code(405);
    exit;
}
$user = api_checked_session_user();
session_write_close();
$html = file_get_contents(__DIR__ . '/../../index.html');
if (!$html || strpos($html, '</head>') === false) {
    http_response_code(503);
    exit('LMeve could not open the application. <a href="/">Try again</a>');
}
// The session contains only api_public_user_from_row fields plus permissions.
// Explicitly allowlist fields here too, including for future legacy sessions.
$fields = ['id','username','role','auth_method','character_id','character_name',
    'corporation_id','corporation_name','alliance_id','alliance_name','scopes',
    'last_login','session_expiry','token_expiry','is_active','is_admin','bootstrap',
    'eve_is_ceo','eve_role_groups','corp_home_station_id','role_label','role_permissions'];
$public = $user ? array_intersect_key($user, array_flip($fields)) : null;
$initial = json_encode(['user'=>$public], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS |
    JSON_HEX_QUOT | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
echo str_replace('</head>', '<script type="application/json" id="lmeve-session">' .
    $initial . '</script></head>', $html);
