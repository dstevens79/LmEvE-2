<?php
// Older registered URLs can still return here. Keep cancellation bound
// to the same pending browser request as a successful authorization.
header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');
$params = [];
foreach (['state', 'code', 'error'] as $key) {
    if (isset($_GET[$key]) && is_string($_GET[$key])) $params[$key] = $_GET[$key];
}
header('Location: /api/auth/esi/callback.php?' . http_build_query($params), true, 302);
exit;
