<?php
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/corporation-scope.php';
$user = api_require_auth();
$payload = api_read_json();
$corp = api_page_corporation_id($user, (int)($payload['corporationId'] ?? 0));
$mysqli = api_connect($payload);
$dbCfg = api_get_db_config($payload);
api_select_db($mysqli, (string)($dbCfg['database'] ?? 'lmeve2'));
api_require_managed_page_corporation($mysqli, $corp);
$walletScope = api_wallet_division_filter($user, 'division_id', false);
$sql = "SELECT * FROM wallet_divisions WHERE corporation_id = $corp$walletScope ORDER BY division_id";
$res = @$mysqli->query($sql);
if ($res === false) { api_fail(200, 'Query failed', ['error' => $mysqli->error]); }
$rows = [];
while ($row = $res->fetch_assoc()) { $rows[] = $row; }
$res->close();
$mysqli->close();
api_respond(['ok' => true, 'rows' => $rows, 'rowCount' => count($rows)]);
