<?php
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/corporation-scope.php';
$user = api_require_auth();
session_write_close();
$payload = api_read_json();
$corp = api_page_corporation_id($user, (int)($payload['corporationId'] ?? 0));
$mysqli = api_connect($payload);
$dbCfg = api_get_db_config($payload);
api_select_db($mysqli, (string)($dbCfg['database'] ?? 'lmeve2'));
api_require_managed_page_corporation($mysqli, $corp);
$limit = api_limit($payload, 200, 2000);
$status = isset($payload['status']) ? preg_replace('/[^a-z_]/', '', strtolower((string)$payload['status'])) : '';
$where = "j.corporation_id = $corp";
if (!api_can_manage_manufacturing($user)) {
    $character = (int)($user['character_id'] ?? 0);
    $where .= " AND j.installer_id=$character AND j.installer_id>0";
}
if ($status !== '') { $where .= " AND j.status = '$status'"; }
$offset=max(0,(int)($payload['offset']??0));
$sql = "SELECT j.*, b.units_per_run, m.character_name AS installer_name, COALESCE(NULLIF(s.name,''),site.location_name) AS facility_name
        FROM industry_jobs j
        LEFT JOIN industry_job_basis b ON b.corporation_id=j.corporation_id AND b.job_id=j.job_id
        LEFT JOIN members m ON m.corporation_id=j.corporation_id AND m.character_id=j.installer_id
        LEFT JOIN corporation_location_names site ON site.corporation_id=j.corporation_id AND site.location_id=j.facility_id
        LEFT JOIN structures s ON s.corporation_id=j.corporation_id AND s.structure_id=j.facility_id
        WHERE $where ORDER BY j.end_date DESC, j.job_id DESC LIMIT $limit OFFSET $offset";
$res = @$mysqli->query($sql);
if ($res === false) { api_fail(200, 'Query failed', ['error' => $mysqli->error]); }
$rows = [];
while ($row = $res->fetch_assoc()) { $rows[] = $row; }
$res->close();
$mysqli->close();
api_respond(['ok' => true, 'rows' => $rows, 'rowCount' => count($rows)]);
