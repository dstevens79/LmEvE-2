<?php
require_once __DIR__.'/../_lib/locations.php';
require_once __DIR__ . '/../_lib/common.php';

$method = $_SERVER['REQUEST_METHOD'] ?? '';
if (!in_array($method, ['GET','POST'], true)) api_fail(405, 'Method not allowed');
$user = api_require_auth();
session_write_close();
header('Cache-Control: no-store');
$account = (int)$user['id'];
$pilot = (int)($user['character_id'] ?? 0);
if (($user['auth_method'] ?? '') !== 'esi' || $pilot <= 0) api_fail(403, 'Sign in with your EVE pilot to see personal assets');

$db = api_connect([]);
api_select_db($db, (string)(api_get_db_config([])['database'] ?? 'lmeve2'));
$fields = $method === 'POST' ? 'scopes,access_token' : 'scopes';
$stmt = $db->prepare("SELECT $fields FROM users WHERE id=? AND character_id=? AND is_active=1 LIMIT 1");
if (!$stmt) api_fail(500, 'Personal asset authorization could not be loaded');
$stmt->bind_param('ii', $account, $pilot);
if (!$stmt->execute()) api_fail(500, 'Personal asset authorization could not be loaded');
$grant = $stmt->get_result()->fetch_assoc();
$scopes = preg_split('/\s+/', trim((string)($grant['scopes'] ?? ''))) ?: [];
if (!in_array('esi-assets.read_assets.v1', $scopes, true)) api_fail(403, 'Authorize personal assets first');
if ($method === 'GET') {
    $read = $db->prepare('SELECT snapshot,synced_at FROM pilot_asset_snapshots WHERE user_id=? AND character_id=?');
    if (!$read) api_fail(503, 'Personal asset storage is unavailable');
    $read->bind_param('ii', $account, $pilot);
    if (!$read->execute()) api_fail(503, 'Could not load personal assets');
    $saved = $read->get_result()->fetch_assoc();
    $rows = $saved ? json_decode(gzdecode($saved['snapshot']), true) : [];
    if (!is_array($rows)) api_fail(500, 'Personal asset snapshot could not be read');
    api_respond(['ok'=>true, 'rows'=>$rows, 'syncedAt'=>$saved ? str_replace(' ', 'T', $saved['synced_at']).'Z' : null]);
}

// Only the pilot's explicit sync may call EVE. Leave the last snapshot intact
// on an expired grant, partial response or storage failure.
$input = api_read_json();
if (($input['action'] ?? '') !== 'sync' || (int)($input['characterId'] ?? 0) !== $pilot) api_fail(400, 'Choose your own pilot to sync assets');
require_once __DIR__ . '/esi/sync-core.php';
$lock = $db->query("SELECT GET_LOCK('lmeve_assets_$pilot',0) AS acquired");
if (!$lock || !(int)$lock->fetch_assoc()['acquired']) api_fail(409, 'Personal asset sync is already running');
if (empty($grant['access_token'])) api_fail(401, 'EVE authorization expired');

[$rows, $error] = sync_core_get_all(
    SYNC_CORE_ESI_BASE . '/characters/' . $pilot . '/assets/' . SYNC_CORE_DS,
    $grant['access_token'], 100
);
if ($error) {
    if ((int)$error['status'] === 401) api_fail(401, 'EVE authorization expired');
    api_fail(502, 'EVE could not return your personal assets');
}
if (!is_array($rows)) api_fail(502, 'Incomplete personal assets response');
if (in_array('esi-universe.read_structures.v1',$scopes,true)) {
    // Only use this pilot's token and previous snapshot, never a corporation grant.
    $old=$db->query("SELECT snapshot FROM pilot_asset_snapshots WHERE user_id=$account AND character_id=$pilot");
    $previous=$old?$old->fetch_row():null;
    $prior=$previous?json_decode((string)@gzdecode($previous[0]),true):[];
    personal_structure_names($rows,static function(int $id) use ($grant) {
        return sync_core_get_all(SYNC_CORE_ESI_BASE.'/universe/structures/'.$id.'/'.SYNC_CORE_DS,$grant['access_token'],1);
    },is_array($prior)?$prior:[]);
}
$packed = gzencode(json_encode($rows, JSON_THROW_ON_ERROR), 3);
if ($packed === false) api_fail(500, 'Could not prepare personal asset snapshot');
$save = $db->prepare('INSERT INTO pilot_asset_snapshots(user_id,character_id,snapshot,synced_at)
    VALUES (?,?,?,UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE snapshot=VALUES(snapshot),synced_at=VALUES(synced_at)');
if (!$save) api_fail(503, 'Personal asset storage is unavailable');
$save->bind_param('iis', $account, $pilot, $packed);
if (!$save->execute()) api_fail(500, 'Could not save personal assets');
api_respond(['ok'=>true, 'items'=>count($rows)]);

