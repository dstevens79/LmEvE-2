<?php
// Per-corporation sync process configuration + run status.
//
// GET  ?corporationId=N   -> { ok, corporationId, processes: [ {processType, enabled, intervalMinutes, serverSegment|null, lastRunAt|null, lastStatus|null, lastItems|null, lastError|null, tookMs|null} ] }
// POST { corporationId, updates: [ { processType, enabled?, intervalMinutes? } ] } -> upserts config rows
//
// Auth: session required; site admin / super_admin always, otherwise the
// session character must belong to the target corporation.

require_once __DIR__ . '/../../_lib/common.php';
require_once __DIR__ . '/../../_lib/session.php';
require_once __DIR__ . '/../esi/sync-core.php';

require_once __DIR__ . '/../../_lib/corporation-scope.php';
require_once __DIR__ . '/../../_lib/corporation-grant.php';
$user = api_require_auth();
session_write_close();
header('Cache-Control: no-store');

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if (!in_array($method, ['GET', 'POST'], true)) {
  http_response_code(405);
  echo 'Method Not Allowed';
  exit;
}

$mysqli = api_connect([]);
$dbCfg = api_get_db_config([]);
api_select_db($mysqli, (string)($dbCfg['database'] ?? 'lmeve2'));

// ---------------------------------------------------------------------------
// GET: config + status for one corp
// ---------------------------------------------------------------------------

if ($method === 'GET') {
  $corpId = isset($_GET['corporationId']) ? (int)$_GET['corporationId'] : 0;
  if ($corpId <= 0) api_fail(400, 'corporationId query param required');
  api_require_sync_manager($user, $corpId);

  $corp = $mysqli->query("SELECT c.last_sync,g.scopes,g.token_expiry,b.job_ids
    FROM corporations c LEFT JOIN corporation_esi_grants g
      ON g.corporation_id=c.corporation_id AND g.character_id=c.ceo_id
    LEFT JOIN corp_sync_batch b ON b.corporation_id=c.corporation_id
    WHERE c.corporation_id=$corpId AND c.is_active=1");
  if (!$corp) api_fail(500, 'Could not load sync state');
  $state = $corp->fetch_assoc();
  if (!$state) api_fail(404, 'Corporation is not registered');
  $scopes = preg_split('/\s+/', trim((string)$state['scopes']));
  $batchIds = array_map('intval', json_decode((string)$state['job_ids'], true) ?: []);
  $batchList = implode(',', $batchIds) ?: '0';
  $jobs = $mysqli->query("SELECT id,segment,status,request_source,created_at,started_at,finished_at,error_message
    FROM esi_sync_jobs WHERE corporation_id=$corpId AND (active_key IS NOT NULL OR id IN ($batchList))
    ORDER BY id DESC");
  $history = $mysqli->query("SELECT id,segment,status,request_source,created_at,started_at,finished_at,error_message
    FROM esi_sync_jobs WHERE corporation_id=$corpId ORDER BY id DESC LIMIT 15");
  $config = $mysqli->query("SELECT * FROM sync_process_config WHERE corporation_id=$corpId");
  $log = $mysqli->query("SELECT * FROM corp_sync_log WHERE corporation_id=$corpId");
  if (!$jobs || !$history || !$config || !$log) api_fail(500, 'Could not read sync history');
  $cfg = array_column($config->fetch_all(MYSQLI_ASSOC), null, 'process_type');
  $last = array_column($log->fetch_all(MYSQLI_ASSOC), null, 'process_type');
  $processes = [];
  foreach (sync_core_default_intervals() as $key => $minutes) {
    $segment = sync_core_process_segment($key);
    if (!$segment) continue;
    $row = $last[$segment] ?? [];
    $processes[] = [
      'processType'=>$key, 'serverSegment'=>$segment,
      'enabled'=>(bool)($cfg[$key]['enabled'] ?? true),
      'intervalMinutes'=>(int)($cfg[$key]['interval_minutes'] ?? $minutes),
      'lastRunAt'=>$row['last_run_at'] ?? null, 'lastStatus'=>$row['last_status'] ?? null,
      'lastItems'=>isset($row['last_items']) ? (int)$row['last_items'] : null,
      'lastError'=>$row['last_error'] ?? null, 'tookMs'=>isset($row['took_ms']) ? (int)$row['took_ms'] : null,
    ];
  }
  api_respond([
    'ok'=>true, 'corporationId'=>$corpId, 'lastSync'=>$state['last_sync'],
    'hasGrant'=>!empty($state['scopes']), 'tokenExpiry'=>$state['token_expiry'],
    'missingScopes'=>array_values(array_diff(array_merge(lmeve_corporation_grant_scopes(),['esi-universe.read_structures.v1']), $scopes)),
    'processes'=>$processes, 'batchIds'=>$batchIds,
    'jobs'=>$jobs->fetch_all(MYSQLI_ASSOC), 'history'=>$history->fetch_all(MYSQLI_ASSOC)
  ]);
}

// ---------------------------------------------------------------------------
// POST: update config rows for one corp
// ---------------------------------------------------------------------------

$payload = api_read_json();
api_expect($payload, ['corporationId', 'updates']);

$corpId = (int)$payload['corporationId'];
if ($corpId <= 0) api_fail(400, 'corporationId must be a positive integer');
api_require_sync_manager($user, $corpId);

$knownIds = sync_core_all_process_ids();
$updates = is_array($payload['updates']) ? $payload['updates'] : [];
if (count($updates) > 50) api_fail(400, 'Too many updates in one request');

sync_core_ensure_schema($mysqli);
sync_core_seed_process_config($mysqli, $corpId);

$applied = 0;
foreach ($updates as $u) {
  if (!is_array($u)) continue;
  $processType = (string)($u['processType'] ?? '');
  if (!in_array($processType, $knownIds, true)) {
    api_fail(400, 'Unknown processType: ' . $processType);
  }

  // Current values are the base; patch whatever was sent.
  $cur = ['enabled' => null, 'intervalMinutes' => null];
  $stmt = @$mysqli->prepare('SELECT enabled, interval_minutes FROM sync_process_config WHERE corporation_id=? AND process_type=? LIMIT 1');
  if ($stmt) {
    $stmt->bind_param('is', $corpId, $processType);
    @$stmt->execute();
    $res = $stmt ? $stmt->get_result() : null;
    $row = $res ? $res->fetch_assoc() : null;
    $stmt->close();
    if ($row) {
      $cur['enabled'] = (bool)(int)$row['enabled'];
      $cur['intervalMinutes'] = (int)$row['interval_minutes'];
    }
  }

  if (array_key_exists('enabled', $u)) $cur['enabled'] = filter_var($u['enabled'], FILTER_VALIDATE_BOOLEAN);
  if (array_key_exists('intervalMinutes', $u)) {
    $minutes = (int)$u['intervalMinutes'];
    // Clamp to a sane window: 5 min (cron granularity) .. 30 days.
    $cur['intervalMinutes'] = max(5, min($minutes, 43200));
  }

  if ($cur['enabled'] === null || $cur['intervalMinutes'] === null) continue; // nothing to change

  $stmt = @$mysqli->prepare(
    'INSERT INTO sync_process_config (corporation_id, process_type, enabled, interval_minutes)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE enabled=VALUES(enabled), interval_minutes=VALUES(interval_minutes)'
  );
  if (!$stmt) api_fail(500, 'DB prepare failed', ['error' => $mysqli->error]);
  $enabled = $cur['enabled'] ? 1 : 0;
  $minutes = (int)$cur['intervalMinutes'];
  $stmt->bind_param('isii', $corpId, $processType, $enabled, $minutes);
  if (!$stmt->execute()) api_fail(500, 'DB execute failed', ['error' => $mysqli->error]);
  $stmt->close();
  $applied++;
}

$mysqli->close();
api_respond([
  'ok' => true,
  'corporationId' => $corpId,
  'applied' => $applied,
]);
