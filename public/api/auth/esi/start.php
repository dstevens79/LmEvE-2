<?php
// Begin server-side ESI OAuth: persist CSRF state in PHP session and return authorize URL.
require_once __DIR__ . '/../../_lib/common.php';
require_once __DIR__ . '/../../_lib/session.php';
require_once __DIR__ . '/../../_lib/corporation-grant.php';
require_once __DIR__ . '/../../_lib/esi-readiness.php';

header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$intent = (string)($_GET['intent'] ?? '');
$browserRedirect = $method === 'GET' && in_array($intent, ['login', 'corporation', 'corporation-locations'], true);
if (!$browserRedirect && $method !== 'POST') {
  http_response_code(405);
  echo 'Method Not Allowed';
  exit;
}

$grantForm=$method==='POST' && isset($_POST['grant']);
if ($grantForm) {
  $origin=($_SERVER['HTTPS']??'')==='on'?'https://':'http://';
  $origin.=$_SERVER['HTTP_HOST']??'';
  if (strcasecmp($origin,$_SERVER['HTTP_ORIGIN']??'')!==0 || !in_array($_POST['grant'],['selection','corporation'],true))
    api_fail(403,'Submit permissions from the LMeve ESI page.');
  $body=['scopeType'=>$_POST['grant'],'permissions'=>$_POST['permissions']??[]];
  ob_start(static function($out){
    $failure=json_decode($out,true);
    if (!isset($failure['error'])) return $out;
    header('Content-Type: text/html; charset=utf-8');
    return '<!doctype html><title>EVE permissions</title><main style="font:18px system-ui;margin:10%;color-scheme:dark"><h1>Authorization could not start</h1><p>'.htmlspecialchars($failure['error'],ENT_QUOTES,'UTF-8').'</p><a href="/">Return to LMeve</a></main>';
  });
} else $body = $browserRedirect ? ['scopeType' => $intent === 'login' ? 'basic' : $intent] : api_read_json();
$esiCfg = api_get_esi_config([]);
$clientId = (string)($esiCfg['clientId'] ?? '');
if ($clientId === '' || (string)($esiCfg['clientSecret'] ?? '') === '') {
  api_fail(400, 'Save the ESI Client ID and Secret before starting SSO');
}

if (!api_esi_database_ready(api_get_db_config())) {
  api_fail(503, 'EVE sign-in is unavailable until the LMeve database is ready');
}

// ALWAYS use the server-configured public callback URL.
// Browser host (LAN IP) must never become redirect_uri — CCP requires an exact match
// with the EVE application callback (typically the public IP/hostname).
$redirectUri = api_get_esi_callback_url([]);

$scopeType = strtolower((string)($body['scopeType'] ?? 'basic'));
$registerCorporation = in_array($scopeType, ['corporation','corporation-locations'], true);
if (!in_array($scopeType, ['basic', 'selection', 'link', 'mail-sender', 'corporation', 'corporation-locations', 'enhanced', 'personal-assets','personal-locations', 'personal-pi','personal-skills'], true)) {
  api_fail(400, 'Unknown EVE authorization request');
}
if (!$redirectUri) api_fail(503, 'Configure the public EVE callback address');
$callbackOrigin = substr($redirectUri, 0, -strlen('/api/auth/esi/callback.php'));
$host = (string)($_SERVER['HTTP_HOST'] ?? '');
$user = api_checked_session_user();
$pilotId = (int)($user['character_id'] ?? 0);
$mailCorp=0;
if ($scopeType==='mail-sender') {
  require_once __DIR__.'/../../_lib/channel-access.php';
  $mailCorp=channel_manager($user??[]);
  $db=api_connect([]);
  api_select_db($db,api_get_db_config()['database']);
  channel_registered($db,$mailCorp);
  $db->close();
}
$personal = in_array($scopeType, ['selection','personal-assets','personal-locations', 'enhanced','personal-pi','personal-skills'], true);
if ($personal && ($pilotId <= 0 || ($user['auth_method'] ?? '') !== 'esi')) {
  api_fail(401, 'Sign in with your pilot before granting personal permissions');
}
// Establish the nonce cookie on the host CCP returns to. Never carry a
// manual account or a pilot upgrade between unrelated browser origins.
if (strcasecmp($host, preg_replace('#^https?://#', '', $callbackOrigin)) !== 0) {
  if ($mailCorp || $personal || $scopeType === 'link' || ($registerCorporation && $pilotId > 0)) {
    api_fail(409, 'Sign in at ' . $callbackOrigin . ' to update permissions or link a pilot.');
  }
  $next = $callbackOrigin . '/api/auth/esi/start.php?intent=' . ($registerCorporation ? $scopeType : 'login');
  if (!$browserRedirect) api_respond(['ok' => true, 'authorizeUrl' => $next, 'callbackOrigin' => $callbackOrigin]);
  header('Location: ' . $next, true, 302);
  exit;
}
$linkUserId = null;
if ($scopeType === 'link') {
  $linkUserId = filter_var($user['id'] ?? '', FILTER_VALIDATE_INT);
  if (!$linkUserId || $pilotId || ($user['auth_method'] ?? '') !== 'manual') {
    api_fail(409, 'Sign in to a local database account before linking an EVE pilot');
  }
}

$scopes = ['esi-characters.read_corporation_roles.v1'];
if ($mailCorp) {
  $scopes=['esi-mail.send_mail.v1'];
} elseif ($registerCorporation) {
  $scopes = array_merge($scopes, lmeve_corporation_grant_scopes());
  $scopes[]='esi-universe.read_structures.v1';
} elseif ($scopeType === 'personal-locations') {
  $scopes[] = 'esi-assets.read_assets.v1';
  $scopes[] = 'esi-universe.read_structures.v1';
} elseif ($scopeType === 'personal-assets') {
  $scopes[] = 'esi-assets.read_assets.v1';
} elseif ($scopeType === 'personal-skills') {
  $scopes[] = 'esi-skills.read_skills.v1';
} elseif ($scopeType === 'personal-pi') {
  $scopes[] = 'esi-planets.manage_planets.v1';
} elseif ($scopeType === 'enhanced') {
  $scopes = array_merge($scopes, [
    'esi-industry.read_character_jobs.v1',
    'esi-wallet.read_character_wallet.v1',
    'esi-assets.read_assets.v1',
    'esi-characters.read_blueprints.v1',
  ]);
}

// A pilot has one refreshable grant. Preserve prior personal permissions
// when enabling a single additional feature.
if ($personal) {
  $allowed=['esi-assets.read_assets.v1','esi-industry.read_character_jobs.v1','esi-wallet.read_character_wallet.v1',
    'esi-characters.read_blueprints.v1','esi-planets.manage_planets.v1','esi-skills.read_skills.v1','esi-universe.read_structures.v1'];
  $old=$user['scopes']??[];
  if ($scopeType==='selection') {
    $old=$body['selected']??null;
    if (isset($body['permissions'])) {
      $keys=$body['permissions'];
      if (!is_array($keys)) api_fail(400,'Invalid pilot permission list');
      $lookup=[];
      foreach ($allowed as $scope) $lookup[explode('.',$scope)[1]]=$scope;
      $old=[];
      foreach ($keys as $key) {
        if (!is_string($key) || !isset($lookup[$key])) api_fail(400,'Unknown pilot permission');
        $old[]=$lookup[$key];
      }
    }
    if (!is_array($old) || array_filter($old,'is_string')!==$old || array_diff($old,$allowed))
      api_fail(400,'Unknown pilot permission');
  }
  if (is_string($old)) $old=preg_split('/[ ,]+/',$old);
  $scopes=array_values(array_unique(array_merge($scopes,array_intersect($allowed,$old))));
}

// Bind upgrades to the pilot who requested them.
$meta = [
  'redirect_uri' => $redirectUri,
  'scopes' => $scopes,
  'client_id' => $clientId,
  'register_corporation' => $registerCorporation,
  'link_user_id' => $linkUserId,
  'expected_character_id' => ($personal || $registerCorporation) ? $pilotId : 0,
  'personal' => $personal,
  'selection' => $scopeType==='selection',
  'mail_corp' => $mailCorp,
  'mail_admin' => $mailCorp ? (int)$user['id'] : 0,
];
// A retried start must not replace the state already sent to EVE.
$attempt=$body['attempt']??null;
$retryable=is_string($attempt) && preg_match('/^[0-9-]{7,43}$/D',$attempt) && ($registerCorporation || $scopeType==='selection');
$last=$_SESSION['esi_start_attempt']??[];
if ($retryable && ($last['id']??null)===$attempt && api_oauth_verify_state($last['state'])===$meta) {
  $state=$last['state'];
} else {
  $state=api_oauth_issue_state($meta);
  unset($_SESSION['esi_start_attempt']);
  if ($retryable) $_SESSION['esi_start_attempt']=['id'=>$attempt,'state'=>$state];
}

if (!session_write_close()) api_fail(503, 'Could not save EVE sign-in request');

$params = [
  'response_type' => 'code',
  'redirect_uri' => $redirectUri,
  'client_id' => $clientId,
  'state' => $state,
];
if (count($scopes) > 0) {
  $params['scope'] = implode(' ', $scopes);
}

$authorizeUrl = 'https://login.eveonline.com/v2/oauth/authorize/?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);

if ($browserRedirect || $grantForm) {
  header('Cache-Control: no-store');
  header('Location: ' . $authorizeUrl, true, $grantForm ? 303 : 302);
  exit;
}

api_respond(['ok' => true, 'authorizeUrl' => $authorizeUrl, 'callbackOrigin' => $callbackOrigin]);
