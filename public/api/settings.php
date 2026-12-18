<?php
// Server-backed settings storage for persistence across origins
// GET returns masked settings and a database revision for explicit saves.
// POST -> saves posted JSON as settings

require_once __DIR__ . '/_lib/common.php';
header('Cache-Control: private, no-store');
api_require_admin();
if (session_status() === PHP_SESSION_ACTIVE) session_write_close();

// Resolve a writable storage directory (server/storage → LMEVE_STORAGE_DIR → system temp).
$storeDir = api_storage_dir();
if ($storeDir === null) {
  api_fail(500, 'Failed to resolve writable settings storage directory', [
    'candidates' => array_values(array_filter([
      __DIR__ . '/../../server/storage',
      getenv('LMEVE_STORAGE_DIR') ?: null,
      rtrim(sys_get_temp_dir(), DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'lmeve2-storage',
    ]))
  ]);
}

$storeFile = $storeDir . DIRECTORY_SEPARATOR . 'settings.json';

// Helper: merge incoming into existing with secret preservation.
// Never store the mask "***" as a real secret, and never wipe a saved secret
// when the client reloads and posts the mask or an empty field.
function merge_settings(array $existing, array $incoming): array {
  $merged = $existing;
  $secretKeys = ['password', 'clientSecret', 'sudoPassword', 'smtpPassword'];
  foreach ($incoming as $key => $value) {
    if (is_array($value)) {
      $existingChild = isset($existing[$key]) && is_array($existing[$key]) ? $existing[$key] : [];
      foreach ($secretKeys as $secretKey) {
        if (!array_key_exists($secretKey, $value)) {
          continue;
        }
        $v = $value[$secretKey];
        $existingSecret = $existingChild[$secretKey] ?? '';
        $existingReal = is_string($existingSecret) && $existingSecret !== '' && $existingSecret !== '***';
        if ($v === '***' || $v === '' || $v === null || !is_string($v)) {
          if ($existingReal) {
            $value[$secretKey] = $existingSecret;
          } else {
            unset($value[$secretKey]);
          }
        }
      }
      $merged[$key] = merge_settings($existingChild, $value);
    } else {
      $merged[$key] = $value;
    }
  }
  return $merged;
}

// Expose only the fields the form uses. Never hash passwords into a public revision.
function database_form(array $db): array {
  $form = array_intersect_key($db, array_flip(['host','port','database','username','sudoUsername']));
  foreach (['password', 'sudoPassword'] as $key) {
    $set = api_secret_is_real($db[$key] ?? null);
    $form[$key.'Set'] = $set;
    $form[$key] = $set ? '***' : '';
  }
  $form['configured'] = !empty($db['host']) && !empty($db['username']) && $form['passwordSet'];
  $form['revision'] = hash('sha256', json_encode([$form, $db['revision'] ?? '']));
  return $form;
}

function read_settings(string $path): array {
  if (!file_exists($path)) return [];
  $raw = @file_get_contents($path);
  $data = $raw === false ? null : json_decode($raw, true);
  if (!is_array($data)) api_fail(503, 'Cannot read saved settings. No changes were made.');
  $root = api_resolve_settings_root($data);
  if (array_key_exists('database', $root) && !is_array($root['database'])) {
    api_fail(503, 'Saved database settings are invalid.');
  }
  return $data;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'GET') {
  $root = api_resolve_settings_root(read_settings($storeFile));
  $maskSecrets = function ($value) use (&$maskSecrets) {
    if (!is_array($value)) return $value;
    foreach ($value as $key => $item) {
      $value[$key] = in_array($key, ['password','clientSecret','sudoPassword','smtpPassword','sshPassword'], true)
        ? (api_secret_is_real($item) ? '***' : '') : $maskSecrets($item);
    }
    return $value;
  };
  $maskedRoot = $maskSecrets($root);
  $maskedRoot['database'] = database_form($root['database'] ?? []);
  if (($_GET['section'] ?? '') === 'database') {
    api_respond(['ok'=>true, 'settings'=>['database'=>$maskedRoot['database']]]);
  }
  if (!isset($maskedRoot['esi']) || !is_array($maskedRoot['esi'])) {
    $maskedRoot['esi'] = [];
  }
  if (isset($root['esi']) && is_array($root['esi'])) {
    $rawSecret = isset($root['esi']['clientSecret']) ? (string)$root['esi']['clientSecret'] : '';
    $secretSet = ($rawSecret !== '' && $rawSecret !== '***');
    $maskedRoot['esi']['clientSecretSet'] = $secretSet;
    $maskedRoot['esi']['clientSecret'] = $secretSet ? '***' : '';
  }
  // Callback is derived even before ESI credentials have been saved.
  $maskedRoot['esi']['callbackUrl'] = api_get_esi_callback_url([]);
  api_respond(['ok' => true, 'settings' => $maskedRoot]);
}

if ($method === 'POST') {
  $payload = api_read_json();

  // Serialize read/merge/write across concurrent admin tabs and category saves.
  $lock = @fopen($storeFile . '.lock', 'c');
  if (!$lock || !flock($lock, LOCK_EX)) api_fail(503, 'Could not lock settings');
  $existing = read_settings($storeFile);
  $existingRoot = api_resolve_settings_root($existing);
  $incomingRoot = api_resolve_settings_root($payload);
  if (array_key_exists('settings', $incomingRoot)) api_fail(400, 'Nested settings are invalid');
  $savingDb = array_key_exists('database', $incomingRoot);
  if ($savingDb) {
    $db = $incomingRoot['database'];
    $current = database_form($existingRoot['database'] ?? []);
    if (!is_array($db) || count($incomingRoot) !== 1 || ($db['revision'] ?? null) !== $current['revision']) {
      api_fail(409, 'Reload the saved database settings before saving. Nothing was changed.');
    }
    foreach (['host','database','username'] as $field) {
      if (!is_string($db[$field] ?? null) || trim($db[$field]) === '') api_fail(422, 'Complete the database connection fields');
      $db[$field] = trim($db[$field]);
    }
    if (!is_int($db['port'] ?? null) || $db['port'] < 1 || $db['port'] > 65535) api_fail(422, 'Invalid database port');
    $incomingRoot['database'] = array_intersect_key($db, array_flip(['host','port','database','username','password','sudoUsername','sudoPassword']));
  }
  if (isset($incomingRoot['esi']) && is_array($incomingRoot['esi'])) {
    unset($incomingRoot['esi']['callbackUrl'], $incomingRoot['esi']['clientSecretSet']);
  }
  $mergedRoot = merge_settings($existingRoot, $incomingRoot);
  if ($savingDb) {
    require_once __DIR__ . '/_lib/esi-readiness.php';
    $candidate = $mergedRoot['database'];
    if (!api_secret_is_real($candidate['password'] ?? null) || api_esi_database_status($candidate)['status'] !== 'online') {
      api_fail(422, 'MySQL could not open that database. The saved connection is unchanged.');
    }
    $mergedRoot['database']['revision'] = bin2hex(random_bytes(16));
    $mergedRoot['database']['sudoHost'] = $candidate['host'];
    $mergedRoot['database']['sudoPort'] = $candidate['port'];
  }
  if (isset($mergedRoot['esi']) && is_array($mergedRoot['esi'])) {
    unset($mergedRoot['esi']['callbackUrl'], $mergedRoot['esi']['clientSecretSet']);
  }

  $toStore = $mergedRoot;
  if (isset($existing['settings']) && is_array($existing['settings'])) {
    $toStore = $existing;
    $toStore['settings'] = $mergedRoot;
  }
  // Readers (including cron) always see a complete old or new file.
  $bytes = json_encode($toStore, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR);
  $tmp = @tempnam($storeDir, '.settings-');
  if (!$tmp || realpath(dirname($tmp)) !== realpath($storeDir) ||
      !@chmod($tmp, 0640) || @file_put_contents($tmp, $bytes) !== strlen($bytes) || !@rename($tmp, $storeFile)) {
    if ($tmp) @unlink($tmp);
    api_fail(503, 'Could not save settings. The previous settings are intact.');
  }
  fclose($lock);
  api_respond($savingDb ? ['ok'=>true, 'settings'=>['database'=>database_form($mergedRoot['database'])]] : ['ok'=>true]);
}

http_response_code(405);
echo 'Method Not Allowed';
