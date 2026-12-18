<?php
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__.'/../_lib/corporation-scope.php';
require_once __DIR__.'/../_lib/dataset-revisions.php';
header('Cache-Control: private, no-store');
$user=api_checked_session_user(true);
if (!$user) api_fail(401,'Sign in again');
session_write_close();
$payload = api_read_json();
$mysqli = api_connect($payload);
$dbCfg = api_get_db_config($payload);
api_select_db($mysqli, (string)($dbCfg['database'] ?? 'lmeve2'));
$limit = api_limit($payload, 200, 2000);
$pilotCorporation = (int)($user['corporation_id'] ?? 0);
$isEvePilot = ($user['auth_method'] ?? '') === 'esi';
$filter = !$isEvePilot && api_is_site_admin($user)
    ? ''
    : "WHERE c.corporation_id = $pilotCorporation" . (api_is_site_admin($user) ? "" : " AND c.is_active = 1");
$sql = "SELECT c.corporation_id, c.corporation_name, c.ticker, c.alliance_id, c.alliance_name,
  c.member_count, c.ceo_id, c.ceo_name, c.description, c.url, c.is_active, c.registration_date,
  c.last_token_refresh, c.last_sync, c.last_sync_process, c.last_sync_items, c.last_sync_error,
  (SELECT g.authorized_at FROM corporation_esi_grants g WHERE g.corporation_id=c.corporation_id AND g.character_id=c.ceo_id) AS authorized_at,
  (SELECT g.scopes FROM corporation_esi_grants g WHERE g.corporation_id=c.corporation_id AND g.character_id=c.ceo_id) AS registered_scopes,
  EXISTS (SELECT 1 FROM corporation_esi_grants g WHERE g.corporation_id=c.corporation_id
          AND g.character_id=c.ceo_id) AS has_vaulted_token
  FROM corporations c $filter ORDER BY c.corporation_id LIMIT $limit";
$res = @$mysqli->query($sql);
if ($res === false) {
    api_fail(200, 'Query failed', ['error' => $mysqli->error]);
}
$rows = [];
while ($row = $res->fetch_assoc()) {
    $row['has_vaulted_token'] = (bool)$row['has_vaulted_token'];
    $rows[] = $row;
}
$res->close();
$mysqli->close();
$cache=null;
foreach ($rows as $row) {
    if ($isEvePilot && (int)$row['corporation_id']===$pilotCorporation && (int)$row['is_active']===1)
        $cache=dataset_grants($user);
}
api_respond(['ok' => true, 'rows' => $rows, 'rowCount' => count($rows),'cache'=>$cache]);
