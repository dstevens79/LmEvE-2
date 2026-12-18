<?php
// Server-side corporation ESI sync endpoint (manual "Run now" from the UI).
//
// The browser never touches raw corp tokens: this endpoint resolves the
// vaulted corp token from the users table, refreshes it when expired, fetches
// the requested ESI segment, and upserts rows into the app database. All of
// that logic lives in sync-core.php. Requests are first coalesced through the
// durable queue, so pages cannot flood ESI with duplicate corp+segment calls.
//
// POST { "processType": "members|assets|industry|market", "corporationId": 123 }
//       (SPA process ids like corporation_members / industry_jobs are accepted too)
//
// Auth: session required. Site admin / super_admin always; otherwise the
// session character must belong to the target corporation.

require_once __DIR__ . '/../../_lib/common.php';
require_once __DIR__ . '/../../_lib/session.php';
require_once __DIR__ . '/sync-core.php';

if (strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
  http_response_code(405);
  echo 'Method Not Allowed';
  exit;
}

require_once __DIR__ . '/../../_lib/corporation-scope.php';
$user = api_require_auth();
session_write_close();
$payload = api_read_json();
api_expect($payload, ['processType', 'corporationId']);
$corpId = (int)$payload['corporationId'];
api_require_sync_manager($user, $corpId);
$pilot = (int)($user['character_id'] ?? 0);
$process = (string)$payload['processType'];
$segment = in_array($process, SYNC_CORE_SEGMENTS, true) ? $process : sync_core_process_segment($process);
if ($process !== 'all' && !$segment) api_fail(400, 'Unsupported sync process');
$db = api_connect([]);
api_select_db($db, (string)(api_get_db_config([])['database'] ?? 'lmeve2'));
$registered = $db->query("SELECT 1 FROM corporations WHERE corporation_id=$corpId AND is_active=1");
if (!$registered || !$registered->num_rows) api_fail(404, 'Corporation is not registered');
if ($segment==='killmails' && !sync_queue_kill_granted($db,$corpId))
  api_fail(409,'Renew Corporation ESI before importing killmails.');
sync_queue_ensure_schema($db);
if ($process === 'all') {
  if (!$db->begin_transaction()) api_fail(500, 'Unable to start sync batch');
  $ids = sync_queue_batch($db, $corpId, $pilot, 'manual');
  if (!$db->commit()) api_fail(500, 'Unable to queue batch');
  if (!$ids) api_fail(409, 'All sync processes are disabled');
  sync_queue_wake();
  api_respond(['ok'=>true, 'queued'=>true, 'jobIds'=>$ids], 202);
}
$entry = sync_queue_enqueue($db, $corpId, $segment, 'manual', 100, $pilot);
sync_queue_wake();
api_respond(['ok'=>true, 'queued'=>true, 'jobId'=>(int)$entry['job']['id'],
  'jobStatus'=>$entry['job']['status'], 'deduplicated'=>!$entry['created'],
  'processType'=>$segment, 'corporationId'=>$corpId], 202);
