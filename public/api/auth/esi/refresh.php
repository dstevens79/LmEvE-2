<?php
// Refresh EVE SSO tokens for the current browser session's character and update DB vault.
require_once __DIR__ . '/../../_lib/common.php';
require_once __DIR__ . '/../../_lib/session.php';
$sessionUser = api_require_auth();
session_write_close();
header('Cache-Control: no-store');

function http_post_form($url, $headers, $data) {
  $ch = curl_init($url);
  curl_setopt($ch, CURLOPT_POST, true);
  curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 4);
  curl_setopt($ch, CURLOPT_TIMEOUT, 10);
  curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
  curl_setopt($ch, CURLOPT_HTTPHEADER, array_merge(['Content-Type: application/x-www-form-urlencoded'], $headers));
  curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query($data));
  $resp = curl_exec($ch);
  $code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
  $err = curl_error($ch);
  curl_close($ch);
  if ($resp === false) return [null, $code, $err];
  return [$resp, $code, null];
}

if (strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
  http_response_code(405);
  echo 'Method Not Allowed';
  exit;
}

$payload = api_read_json();
$characterId = (int)($sessionUser['character_id'] ?? 0);
if (($sessionUser['auth_method'] ?? '') !== 'esi' || $characterId <= 0 ||
    (isset($payload['characterId']) && (int)$payload['characterId'] !== $characterId)) {
  api_fail(403, 'Sign in as the pilot whose grant needs refreshing');
}

try {
  $db = api_connect([]);
  $dbCfg = api_get_db_config([]);
  api_select_db($db, (string)($dbCfg['database'] ?? 'lmeve2'));
  // A rotating refresh token may only be redeemed once. Serialize simultaneous
  // requests from different tabs. MySQL releases this lock on disconnect.
  $lock = $db->query("SELECT GET_LOCK('lmeve_personal_$characterId', 0) AS acquired");
  if (!$lock || !(int)$lock->fetch_assoc()['acquired']) api_fail(409, 'Personal access is refreshing. Try again shortly.');
  $stmt = $db->prepare('SELECT refresh_token, scopes, token_expiry FROM users WHERE character_id=? AND is_active=1 LIMIT 1');
  if (!$stmt) api_fail(500, 'Could not load pilot authorization');
  $stmt->bind_param('i', $characterId);
  $stmt->execute();
  $row = $stmt->get_result()->fetch_assoc();
  $stmt->close();
  require_once __DIR__ . '/../../_lib/corporation-grant.php';
  $scopes = preg_split('/\s+/', trim((string)($row['scopes'] ?? ''))) ?: [];
  if (!array_intersect(['esi-assets.read_assets.v1','esi-planets.manage_planets.v1','esi-skills.read_skills.v1','esi-industry.read_character_jobs.v1','esi-wallet.read_character_wallet.v1','esi-characters.read_blueprints.v1','esi-universe.read_structures.v1'],$scopes) || array_intersect(lmeve_corporation_grant_scopes(), $scopes)) {
    api_fail(403, 'Authorize personal access from the ESI page.');
  }
  $refreshToken = trim((string)($row['refresh_token'] ?? ''));
  if ($refreshToken === '') {
    api_fail(400, 'No refresh token available for character');
  }

  $esiCfg = api_get_esi_config([]);
  $clientId = (string)($esiCfg['clientId'] ?? '');
  $clientSecret = (string)($esiCfg['clientSecret'] ?? '');
  if ($clientId === '' || $clientSecret === '') {
    api_fail(400, 'ESI is not configured');
  }
  $basic = base64_encode($clientId . ':' . $clientSecret);

  $tokenUrl = 'https://login.eveonline.com/v2/oauth/token';
  list($resp, $status, $err) = http_post_form($tokenUrl, ["Authorization: Basic " . $basic], [
    'grant_type' => 'refresh_token',
    'refresh_token' => $refreshToken,
  ]);
  if ($resp === null || $status < 200 || $status >= 300) {
    api_fail(502, 'EVE could not refresh the pilot grant. Renew personal permissions on the ESI page.');
  }
  $tokenData = json_decode($resp, true);
  if (!is_array($tokenData) || empty($tokenData['access_token'])) {
    api_fail(502, 'Invalid token response');
  }
  $accessToken = (string)$tokenData['access_token'];
  $newRefresh = isset($tokenData['refresh_token']) ? (string)$tokenData['refresh_token'] : $refreshToken;
  $expiresIn = (int)($tokenData['expires_in'] ?? 0);
  $expiresAt = (new DateTimeImmutable('+' . max($expiresIn, 0) . ' seconds'))->format('Y-m-d H:i:s');

  $stmt = @$db->prepare('UPDATE users SET access_token=?, refresh_token=?, token_expiry=?, updated_date=NOW() WHERE character_id=? AND is_active=1 AND BINARY refresh_token=?');
  if (!$stmt) { api_fail(500, 'Could not prepare pilot authorization'); }
  $stmt->bind_param('sssis', $accessToken, $newRefresh, $expiresAt, $characterId, $refreshToken);
  if (!$stmt->execute()) api_fail(500, 'Could not save pilot authorization');
  if (!$stmt->affected_rows) api_fail(409, 'Pilot authorization changed. Reload personal assets.');
  $stmt->close();

  // Token rotation must never regenerate the PHP login session or change its identity.
  $db->close();
  api_respond([
    'ok' => true,
    'characterId' => $characterId,
    'expiresAt' => gmdate('c', strtotime($expiresAt)),
    // Do not return raw tokens to the browser in server-vault mode.
  ]);
} catch (Throwable $e) {
  api_fail(500, 'Could not refresh pilot authorization');
}