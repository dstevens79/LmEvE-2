<?php
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/corporation-scope.php';
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') api_fail(405, 'POST required');
$user = api_require_site_admin();
$body = api_read_json();
$id = (int)($body['corporationId'] ?? 0);
if ($id <= 0 || !is_bool($body['active'] ?? null)) api_fail(400, 'Invalid corporation or status');
api_page_corporation_id($user, $id);
$active = (int)$body['active'];
$db = api_connect([]);
api_select_db($db, api_get_db_config([])['database']);
$stmt = $db->prepare('UPDATE corporations SET is_active=? WHERE corporation_id=?');
if (!$stmt) api_fail(500, 'Could not prepare status change');
$stmt->bind_param('ii', $active, $id);
if (!$stmt->execute()) api_fail(500, 'Could not change corporation status');
if (!$stmt->affected_rows && !$db->query("SELECT 1 FROM corporations WHERE corporation_id=$id AND is_active=$active")->num_rows) {
    api_fail(404, 'Corporation unavailable');
}
api_respond(['ok'=>true, 'corporationId'=>$id, 'active'=>(bool)$active]);
