<?php
// EVE SSO OAuth callback: exchange code, verify, enrich identity, store tokens, establish browser session.
require_once __DIR__ . '/../../_lib/common.php';
require_once __DIR__ . '/../../_lib/session.php';
require_once __DIR__ . '/../../_lib/corporation-grant.php';
require_once __DIR__ . '/../../_lib/external-pilot-account.php';
require_once __DIR__ . '/../../_lib/esi-identity.php';
require_once __DIR__ . '/../../_lib/role-config-lib.php';

require_once __DIR__ . '/../../_lib/pilot-login.php';
header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');

function http_post_form($url, $headers, $data) {
  $ch = curl_init($url);
  curl_setopt($ch, CURLOPT_POST, true);
  curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
  curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 4);
  curl_setopt($ch, CURLOPT_TIMEOUT, 10);
  curl_setopt($ch, CURLOPT_HTTPHEADER, array_merge(['Content-Type: application/x-www-form-urlencoded'], $headers));
  curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query($data));
  $resp = curl_exec($ch);
  $code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
  $err = curl_error($ch);
  curl_close($ch);
  if ($resp === false) return [null, $code, $err];
  return [$resp, $code, null];
}

function callback_fail(string $reason, int $status = 400): void {
  if (($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
    header('Location: /?' . http_build_query(['auth' => 'error', 'reason' => $reason]), true, 302);
    exit;
  }
  api_fail($status, 'EVE authorization could not be completed', ['reason' => $reason]);
}

function corporation_callback_progress_file(string $state): string {
  return sys_get_temp_dir() . '/lmeve-corp-registration-' . hash('sha256', $state);
}

function corporation_callback_progress(string $state, string $stage): void {
  @file_put_contents(corporation_callback_progress_file($state), $stage, LOCK_EX);
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (!in_array($method, ['GET', 'POST'], true)) callback_fail('method_not_allowed', 405);
$payload = $method === 'POST' ? api_read_json() : $_GET;
$state = $payload['state'] ?? '';
if (!is_string($state) || !preg_match('/^[0-9a-f]{64}$/D', $state)) callback_fail('invalid_state');

// The random progress key returns a phase only. Do not reopen or write
// the session cookie from a poll racing with session ID rotation.
if ($method === 'POST' && ($_GET['progress'] ?? '') === 'registration') {
  $stage = @file_get_contents(corporation_callback_progress_file($state));
  api_respond(['stage' => $stage ?: 'verify']);
}

$priorUser = api_session_user();
if ($method === 'GET') {
  $pending = api_oauth_verify_state($state);
  if (!$pending) callback_fail('invalid_state');
  if (!empty($payload['error'])) {
    api_oauth_consume_state($state);
    $reason = $payload['error'];
    callback_fail(in_array($reason, ['access_denied','invalid_scope','temporarily_unavailable'], true)
        ? $reason : 'eve_authorization_failed');
  }
  if (empty($payload['code'])) callback_fail('missing_code');
  $mailSetup=!empty($pending['mail_corp']);
  $showCorporationRegistration = !empty($pending['register_corporation']);
  session_write_close();
  header('Content-Type: text/html; charset=UTF-8');
  require __DIR__ . '/../../_lib/corporation-registration-progress.php';
  exit;
}

$code = $payload['code'] ?? null;
if (!is_string($code) || $code === '') callback_fail('missing_code');
$oauthMeta = api_oauth_consume_state($state);
if (!$oauthMeta) callback_fail('invalid_state', 409);
$registerCorporation = !empty($oauthMeta['register_corporation']);
$linkUserId = (int)($oauthMeta['link_user_id'] ?? 0);
if ($linkUserId > 0 && ((int)($priorUser['id'] ?? 0) !== $linkUserId
    || ($priorUser['auth_method'] ?? '') !== 'manual')) {
  callback_fail('link_requires_original_session', 403);
}
if (!session_write_close()) callback_fail('session_failed', 503);
corporation_callback_progress($state, 'verify');
register_shutdown_function(static function () use ($state): void {
  @unlink(corporation_callback_progress_file($state));
});

$transaction = false;
try {
  $esiCfg = api_get_esi_config([]);
  $clientId = (string)($esiCfg['clientId'] ?? '');
  $clientSecret = (string)($esiCfg['clientSecret'] ?? '');
  $redirectUri = $oauthMeta['redirect_uri'];
  if (!$clientId || !$clientSecret || $clientId !== $oauthMeta['client_id']) {
    callback_fail('esi_not_configured', 503);
  }

  $basic = base64_encode($clientId . ':' . $clientSecret);

  $tokenUrl = 'https://login.eveonline.com/v2/oauth/token';
  $tokenBody = [
    'grant_type' => 'authorization_code',
    'code' => $code,
  ];
  if ($redirectUri !== '') {
    $tokenBody['redirect_uri'] = $redirectUri;
  }
  list($resp, $status, $err) = http_post_form($tokenUrl, ["Authorization: Basic " . $basic], $tokenBody);
  if ($resp === null || $status < 200 || $status >= 300) {
    callback_fail('token_exchange_failed', 502);
  }
  $tokenData = json_decode($resp, true);
  if (!is_array($tokenData) || empty($tokenData['access_token'])) {
    callback_fail('invalid_token_response', 502);
  }
  $accessToken = (string)$tokenData['access_token'];
  $refreshToken = isset($tokenData['refresh_token']) ? (string)$tokenData['refresh_token'] : null;
  $expiresIn = (int)($tokenData['expires_in'] ?? 0);
  if ($expiresIn <= 0) callback_fail('invalid_token_response', 502);
  $expiresAt = (new DateTimeImmutable('+' . max($expiresIn, 0) . ' seconds'))->format('Y-m-d H:i:s');

  list($vbody, $vcode, $verr) = esi_http_get(
    'https://login.eveonline.com/v2/oauth/verify',
    ['Authorization: Bearer ' . $accessToken, 'User-Agent: LMeve-2']
  );
  if ($vbody === null || $vcode < 200 || $vcode >= 300) {
    callback_fail('sso_verify_failed', 502);
  }
  $verify = json_decode($vbody, true);
  if (!is_array($verify) || empty($verify['CharacterID'])) {
    callback_fail('invalid_verify_response', 502);
  }
  $characterId = (int)$verify['CharacterID'];
  $characterName = (string)$verify['CharacterName'];
  $claimsPart = explode('.', $accessToken)[1] ?? '';
  $claimsJson = base64_decode(strtr($claimsPart, '-_', '+/'), true);
  $claims = $claimsJson === false ? null : json_decode($claimsJson, true);
  $audience = (array)($claims['aud'] ?? []);
  if (!in_array($clientId, $audience, true) || !in_array('EVE Online', $audience, true)
      || !in_array($claims['iss'] ?? '', ['https://login.eveonline.com', 'https://login.eveonline.com/', 'login.eveonline.com'], true)
      || (int)($claims['exp'] ?? 0) <= time()
      || ($claims['sub'] ?? '') !== 'CHARACTER:EVE:' . $characterId) {
    callback_fail('invalid_token_claims');
  }

  $owner = $claims['owner'] ?? $verify['CharacterOwnerHash'] ?? '';
  if (!is_string($owner) || $owner === '' || $characterId <= 0) callback_fail('invalid_verify_response', 502);
  if ($oauthMeta['expected_character_id'] && $oauthMeta['expected_character_id'] !== $characterId) {
    callback_fail('pilot_mismatch', 403);
  }
  $scopeList = esi_parse_scopes($claims['scp'] ?? $verify['Scopes'] ?? []);
  $scopes = implode(' ', $scopeList);
  if (array_diff($oauthMeta['scopes'], $scopeList) ||
      (($registerCorporation || $oauthMeta['personal']) && !$refreshToken)) {
    callback_fail('missing_scopes', 403);
  }

  corporation_callback_progress($state, 'identity');
  $db = api_connect([]);
  $dbCfg = api_get_db_config([]);
  api_select_db($db, (string)($dbCfg['database'] ?? 'lmeve2'));
  if (!empty($oauthMeta['mail_corp'])) {
    require_once __DIR__.'/../../_lib/channel-access.php';
    require_once __DIR__.'/../../_lib/eve-mail.php';
    if (!$refreshToken || !api_oauth_verify_state($state,true)) callback_fail('invalid_state',409);
    $admin=api_checked_session_user(true);
    if (!$admin || (int)$admin['id']!==$oauthMeta['mail_admin'] || channel_manager($admin)!==$oauthMeta['mail_corp'])
        callback_fail('invalid_state',403);
    $corp=(int)$oauthMeta['mail_corp'];
    channel_registered($db,$corp);
    if (!$db->query("SELECT GET_LOCK('lmeve_mail_$corp',5)")->fetch_row()[0]) callback_fail('sender_busy',409);
    mail_store_sender($db,$corp,$characterId,$characterName,$accessToken,$refreshToken,time()+$expiresIn);
    unset($_SESSION[LMEVE_SESSION_OAUTH_KEY]);
    session_write_close();
    api_respond(['ok'=>true,'mailSender'=>true]);
  }
  $identity = esi_enrich_character_identity($characterId, $accessToken, $scopeList, $db, $registerCorporation);
  $corpId = (int)$identity['corporation_id'];
  $isCeo = (int)$identity['ceo_id'] === $characterId;
  if ($registerCorporation) {
    if (!$corpId || !$identity['ceo_id']) callback_fail('corporation_lookup_failed', 502);
    if (!$isCeo) callback_fail('corporation_consent_requires_ceo', 403);
    require_once __DIR__ . '/../../lmeve/esi/sync-core.php';
    // Schema initialization commits implicitly and must precede the transaction.
    sync_queue_ensure_schema($db);
  }

  // No external calls under the session lock. Logout or a newer login wins.
  if (!api_oauth_verify_state($state, true)) callback_fail('invalid_state', 409);
  corporation_callback_progress($state, 'save');
  mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
  if (!$db->begin_transaction()) throw new RuntimeException('Could not start transaction');
  $transaction = true;
  $personal = $oauthMeta['personal'] ? [
    'access' => $accessToken, 'refresh' => $refreshToken, 'expiry' => $expiresAt, 'scopes' => $scopes,
  ] : null;
  $row = lmeve_save_pilot($db, $characterId, $characterName, hash('sha256', $owner),
                           $identity, $linkUserId, $personal);
  if (!empty($oauthMeta['selection']) && !in_array('esi-skills.read_skills.v1',$scopeList,true)) {
    $db->query("DELETE FROM manufacturing_skills WHERE character_id=$characterId AND corporation_id=$corpId");
  }
  if ($registerCorporation) {
    esi_seed_corporation_row($db, $identity, $characterId, $characterName);
    lmeve_save_corporation_grant($db, $corpId, $characterId, $accessToken, $refreshToken, $expiresAt, $scopes);
    sync_core_seed_process_config($db, $corpId);
    sync_queue_batch($db, $corpId, $characterId, 'registration');
  }
  api_touch_user_session($db, (int)$row['id']);
  if (!$db->commit()) throw new RuntimeException('Could not commit transaction');
  $transaction = false;

  corporation_callback_progress($state, 'session');
  $public = api_public_user_from_row($row);
  $public['eve_role_groups'] = $identity['eve_role_groups'];
  $public['corp_home_station_id'] = $identity['corp_home_station_id'];
  $public['eve_is_ceo'] = $isCeo;
  $public['eve_mapped_role'] = $identity['db_mapped_role'];
  api_apply_session_permissions($db, $public);
  api_session_establish($public);
  if (!session_write_close()) callback_fail('session_failed', 503);
  $db->close();
  if ($registerCorporation) sync_queue_wake();
  api_respond(['ok' => true,'pilot'=>$characterId,
    'skillConsent'=>!empty($oauthMeta['personal']) && in_array('esi-skills.read_skills.v1',$scopeList,true),
    'selection'=>!empty($oauthMeta['selection']), 'needsCorpSetup' => $registerCorporation, 'profileUnavailable' => !$corpId]);
} catch (Throwable $e) {
  if ($transaction) $db->rollback();
  if ($e instanceof DomainException) callback_fail($e->getMessage(), 409);
  error_log('LMeve EVE callback failed at ' . basename($e->getFile()) . ':' . $e->getLine()
    . ' (' . get_class($e) . ', ' . (int)$e->getCode() . ')');
  callback_fail('save_failed', 500);
}
