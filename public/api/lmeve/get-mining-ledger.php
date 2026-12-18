<?php
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/corporation-scope.php';
require_once __DIR__ . '/../_lib/report-month.php';
$user = api_require_auth();
session_write_close();
$payload = api_read_json();
$corp = api_page_corporation_id($user, (int)($payload['corporationId'] ?? 0));
$mysqli = api_connect($payload);
$dbCfg = api_get_db_config($payload);
api_select_db($mysqli, (string)($dbCfg['database'] ?? 'lmeve2'));
api_require_managed_page_corporation($mysqli, $corp);
[, $start, $end] = report_period($payload);
$sql = "SELECT * FROM mining_ledger WHERE corporation_id=$corp AND date>='$start' AND date<'$end' ORDER BY date DESC";
$res = @$mysqli->query($sql);
if ($res === false) { api_fail(200, 'Query failed', ['error' => $mysqli->error]); }
$rows = [];
while ($row = $res->fetch_assoc()) { $rows[] = $row; }
$res->close();
$mysqli->close();
api_respond(['ok' => true, 'rows' => $rows, 'rowCount' => count($rows)]);
