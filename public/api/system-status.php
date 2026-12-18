<?php
// Aggregate system status with light caching (10 minutes). Provides EVE/ESI/SDE/DB/CorpESI/server metrics.
// GET /api/system-status.php[?refresh=1]

require_once __DIR__ . '/_lib/common.php';
require_once __DIR__ . '/_lib/service-status.php';
require_once __DIR__ . '/_lib/esi-readiness.php';
api_require_auth();

header('Content-Type: application/json');
header('Cache-Control: no-store');

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method !== 'GET') {
  http_response_code(405);
  echo 'Method Not Allowed';
  exit;
}

$cacheTtlSec = 600; // 10 minutes
$refresh = isset($_GET['refresh']) && ($_GET['refresh'] === '1' || $_GET['refresh'] === 'true');
$storage = api_storage_dir();
$cacheFile = $storage ? rtrim($storage, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'system-status-v2.json' : null;

function fetch_json_with_timeout($url, $timeout = 5) {
  $ctx = stream_context_create([
    'http' => [
      'method' => 'GET',
      'timeout' => $timeout,
      'ignore_errors' => true,
      'header' => "User-Agent: LMeve-2/Status\r\n",
    ]
  ]);
  $raw = @file_get_contents($url, false, $ctx);
  if ($raw === false) return null;
  $j = json_decode($raw, true);
  return is_array($j) ? $j : null;
}

function parse_sde_age_status($version) {
  // Expect version like YYYY-MM-DD-... or similar; fall back to unknown
  $dateStr = null;
  if (is_string($version) && strlen($version) >= 10) {
    // find first YYYY-MM-DD pattern
    if (preg_match('/(\\d{4}-\\d{2}-\\d{2})/', $version, $m)) {
      $dateStr = $m[1];
    }
  }
  if (!$dateStr) return [ 'ageDays' => null, 'status' => 'unknown' ];
  $ts = strtotime($dateStr);
  if ($ts === false) return [ 'ageDays' => null, 'status' => 'unknown' ];
  $ageDays = (int) floor((time() - $ts) / 86400);
  // thresholds: < 90 green, < 180 yellow, else red
  $status = $ageDays < 90 ? 'green' : ($ageDays < 180 ? 'yellow' : 'red');
  return [ 'ageDays' => $ageDays, 'status' => $status ];
}

// Serve cache if fresh
if (!$refresh && $cacheFile && file_exists($cacheFile)) {
  $stat = @stat($cacheFile);
  if ($stat && (time() - (int)$stat['mtime']) < $cacheTtlSec) {
    $raw = @file_get_contents($cacheFile);
    if ($raw !== false) {
      echo $raw;
      exit;
    }
  }
}

// Compute status
$status = [
  'lastUpdated' => date('c'),
  'eve' => [ 'status' => 'unknown', 'players' => 0 ],
  'esi' => [ 'status' => 'unknown' ],
  'corpEsi' => [ 'status' => 'unknown', 'corpCount' => 0 ],
  'sde' => [ 'currentVersion' => null, 'latestVersion' => null, 'ageDays' => null, 'status' => 'unknown' ],
  'database' => [ 'connected' => false ],
  'activeUsers' => 0,
  'server' => [ 'hostname' => null, 'publicIp' => null ],
];

$publicStatus = api_eve_service_status();
$status['esi']['status'] = $publicStatus['esi'];
$status['eve']['status'] = $publicStatus['eve'];
$status['eve']['players'] = $publicStatus['players'];

// Load server settings to assess corp ESI and SDE
$settings = api_load_server_settings();
$configuredEsi = false;
if (is_array($settings)) {
  $root = api_resolve_settings_root($settings);
  $esiRoot = isset($root['esi']) && is_array($root['esi']) ? $root['esi'] : [];
  $configuredEsi = !empty($esiRoot['clientId']);

  // corp ESI: look for configured corporations arrays
  $corps = [];
  if (isset($root['corporations']) && is_array($root['corporations'])) $corps = $root['corporations'];
  if (isset($esiRoot['registeredCorps']) && is_array($esiRoot['registeredCorps'])) $corps = $esiRoot['registeredCorps'];
  if (isset($esiRoot['corporations']) && is_array($esiRoot['corporations'])) $corps = $esiRoot['corporations'];
  $corpCount = 0;
  foreach ($corps as $c) {
    if (is_array($c)) {
      $active = isset($c['isActive']) ? (bool)$c['isActive'] : true;
      if ($active) $corpCount++;
    } else if (is_numeric($c)) {
      $corpCount++;
    }
  }
  $status['corpEsi']['corpCount'] = $corpCount;
  $status['corpEsi']['status'] = $corpCount > 0 ? 'online' : 'offline';

  // SDE current version from settings
  if (isset($root['sde']) && is_array($root['sde'])) {
    $cur = $root['sde']['currentVersion'] ?? null;
    if ($cur) $status['sde']['currentVersion'] = $cur;
    $parsed = parse_sde_age_status($cur);
    $status['sde']['ageDays'] = $parsed['ageDays'];
    $status['sde']['status'] = $parsed['status'];
  }
}

// Database connectivity and active user count (best-effort)
try {
  $cfg = api_get_db_config();
  $db = mysqli_init();
  if (!$db || !$db->options(MYSQLI_OPT_CONNECT_TIMEOUT, 2) ||
      !@$db->real_connect($cfg['host'], $cfg['username'], $cfg['password'], $cfg['database'], $cfg['port'])) {
    throw new RuntimeException('Database unavailable');
  }
  $status['database']['connected'] = true;
  // Active users in last 15 minutes
  $active = 0;
  if ($res = @$db->query("SHOW TABLES LIKE 'users'")) {
    if ($res->num_rows > 0) {
      $res->close();
      if ($res2 = @$db->query("SELECT COUNT(*) AS c FROM users WHERE last_login >= (NOW() - INTERVAL 15 MINUTE)")) {
        if ($row = $res2->fetch_assoc()) { $active = (int)$row['c']; }
        $res2->close();
      }
    } else {
      $res->close();
    }
  }
  $status['activeUsers'] = $active;

  // Also count active corporations from the database if the table exists
  $dbCorpCount = null;
  $t = @$db->query("SHOW TABLES LIKE 'corporations'");
  if ($t && $t->num_rows > 0) {
    $t->close();
    $q = @$db->query("SELECT COUNT(*) AS c, COUNT(g.corporation_id) AS grants FROM corporations c LEFT JOIN corporation_esi_grants g ON g.corporation_id=c.corporation_id AND g.character_id=c.ceo_id WHERE c.is_active = 1");
    if ($q && ($r = $q->fetch_assoc())) { $dbCorpCount = (int)$r['c'];
      $grantCount = (int)$r['grants']; }
    if ($q) $q->close();
  }
  if ($dbCorpCount !== null) {
    $status['corpEsi']['corpCount'] = $dbCorpCount;
    $status['corpEsi']['status'] = $grantCount > 0 ? 'online' : 'offline';
  }

  @$db->close();
} catch (Throwable $e) {
  // leave database.connected=false and activeUsers=0
}

// Local server metadata does not require a request back to Apache.
$status['server']['hostname'] = gethostname() ?: null;
$publicHost = parse_url((string)getenv('LMEVE_PUBLIC_URL'), PHP_URL_HOST);
if (is_string($publicHost) && filter_var($publicHost, FILTER_VALIDATE_IP)) {
  $status['server']['publicIp'] = $publicHost;
}

$out = json_encode([ 'ok' => true, 'status' => $status, 'esiConfigured' => $configuredEsi ], JSON_UNESCAPED_SLASHES);
if ($cacheFile) { @file_put_contents($cacheFile, $out); }

echo $out;
