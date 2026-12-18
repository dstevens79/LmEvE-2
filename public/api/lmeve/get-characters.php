<?php
require_once __DIR__.'/../_lib/locations.php';
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/corporation-scope.php';
$user = api_require_auth();
$payload = api_read_json();
$corp = api_page_corporation_id($user, (int)($payload['corporationId'] ?? 0));
$mysqli = api_connect($payload);
$dbCfg = api_get_db_config($payload);
api_select_db($mysqli, (string)($dbCfg['database'] ?? 'lmeve2'));
api_require_managed_page_corporation($mysqli, $corp);
$limit = api_limit($payload, 200, 2000);
// The members table is the real roster (populated by the sync core). There is no
// `characters` table in this schema.
$tracking = api_is_site_admin($user) || api_is_eve_director($user)
    ? ',last_login,tracking_at,is_online,location_id,location_name,ship_type_id,ship_type_name,joined_date' : '';
$sql = "SELECT id,character_id,character_name,corporation_id,corporation_name,alliance_id,alliance_name,
  roles,titles,is_active,access_level $tracking FROM members WHERE corporation_id = $corp AND is_active=1 ORDER BY character_name LIMIT $limit";
$res = @$mysqli->query($sql);
if ($res === false) { api_fail(200, 'Query failed', ['error' => $mysqli->error]); }
$rows = [];
while ($row = $res->fetch_assoc()) { $rows[] = $row; }
$res->close();
location_labels($mysqli,$corp,$rows);
$mysqli->close();
api_respond(['ok' => true, 'rows' => $rows, 'rowCount' => count($rows)]);
