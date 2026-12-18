<?php
require_once __DIR__.'/../_lib/locations.php';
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

// Order history is grouped by issue date. A closed order does not establish a sale.
[, $start, $end] = report_period($payload);
$sql = "SELECT * FROM market_order_history WHERE corporation_id=$corp AND issued>='$start' AND issued<'$end' ORDER BY issued DESC";
$res = @$mysqli->query($sql);
if ($res === false) { api_fail(200, 'Query failed', ['error' => $mysqli->error]); }
$rows = [];
while ($row = $res->fetch_assoc()) { $rows[] = $row; }
$res->close();
location_labels($mysqli,$corp,$rows);
$mysqli->close();
api_respond(['ok' => true, 'rows' => $rows, 'rowCount' => count($rows)]);
