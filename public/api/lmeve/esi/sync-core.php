<?php
// Shared server-side corp ESI sync core. Used by:
//   - public/api/lmeve/esi/sync-run.php  (HTTP, session auth, manual "Run now")
//   - public/bin/poller.php              (CLI system cron, no session)
//
// The browser never touches raw corp tokens. This core resolves the vaulted
// corp token from corporation_esi_grants, refreshes it when expired/401, fetches the
// ESI segment, upserts rows into the app database, and records per-process
// sync bookkeeping in corp_sync_log (+ legacy corporations.last_sync*).

declare(strict_types=1);

require_once __DIR__ . '/../../_lib/common.php';
require_once __DIR__ . '/../../_lib/dataset-revisions.php';
require_once __DIR__ . '/sync-queue.php';
require_once __DIR__ . '/finance-sync.php';

define('SYNC_CORE_ESI_BASE', 'https://esi.evetech.net/latest');
define('SYNC_CORE_DS', '?datasource=tranquility');

// Server-implemented segments, in stable execution order. Every segment has a
// vaulted-corp-token ESI source (no browser, no personal token) and writes to
// the app database. The full table list lives in server/schema/lmeve-schema.sql —
// this core only fetches + upserts into those tables.
const SYNC_CORE_SEGMENTS = [
  'members',      // /corporations/{id}/members/           -> members (+roles/titles enrichment)
  'assets',       // /corporations/{id}/assets/            -> assets
  'industry',     // /corporations/{id}/industry/jobs/     -> industry_jobs
  'market',       // /corporations/{id}/orders[/history]   -> market_orders + market_order_history
  'wallets',      // /corporations/{id}/wallets[/div]      -> wallet_divisions + wallet_transactions (30-day window)
  'mining',       // /corporation/{id}/mining/observers    -> mining_ledger (per-pilot extraction rows)
  'contracts',    // /corporations/{id}/contracts[+items]  -> contracts + contract_items
  'killmails',
  'structures',   // /corporations/{id}/structures/        -> structures (+container_logs on access)
  'pricing',      // /markets/prices (public, no token)    -> market_prices
];

// SPA process id (DataSyncSettings) -> server segment. Null => personal-token
// only (never run by the cron poller or the manual server endpoint).
function sync_core_process_segment(string $processType): ?string {
  static $map = null;
  if ($map === null) {
    $map = [
      'corporation_members'   => 'members',
      'members'               => 'members',
      'corporation_assets'    => 'assets',
      'assets'                => 'assets',
      'industry_jobs'         => 'industry',
      'manufacturing'         => 'industry',
      'market_orders'         => 'market',
      'market'                => 'market',
      'corporation_wallets'   => 'wallets',
      'mining_ledger'         => 'mining',
      'corporation_contracts' => 'contracts',
      'structures'            => 'structures',
      'killmails'             => 'killmails',
      'container_logs'        => 'structures',
      'item_pricing'          => 'pricing',
    ];
  }
  return $map[$processType] ?? null;
}

// Scope required per segment (verified against the official ESI OpenAPI spec).
function sync_core_segment_scopes(): array {
  static $scopes = null;
  if ($scopes === null) {
    $scopes = [
      'members'   => 'esi-corporations.read_corporation_membership.v1',
      'assets'    => 'esi-assets.read_corporation_assets.v1',
      'industry'  => 'esi-industry.read_corporation_jobs.v1',
      'market'    => 'esi-markets.read_corporation_orders.v1',
      'wallets'   => 'esi-wallet.read_corporation_wallets.v1',
      'mining'    => 'esi-industry.read_corporation_mining.v1',
      'killmails' => 'esi-killmails.read_corporation_killmails.v1',
      'contracts' => 'esi-contracts.read_corporation_contracts.v1',
      'structures'=> 'esi-corporations.read_structures.v1',
      // Public endpoint — no corp scope required; the token is only reused for
      // rate-limiting identity, never verified.
      'pricing'   => null,
    ];
  }
  return $scopes;
}

// Default per-process schedule (minutes) for newly registered corps.
function sync_core_default_intervals(): array {
  static $defaults = null;
  if ($defaults === null) {
    $defaults = [
      'corporation_members'   => 60,     // membership churns fastest
      'industry_jobs'         => 15,     // jobs complete within minutes/hours
      'market_orders'         => 30,     // orders are placed/cancelled often

      'corporation_assets'    => 360,
      'killmails'             => 30,
      'mining_ledger'         => 360,
      'structures'            => 1440,   // structures rarely change; logs ride along
      'corporation_wallets'   => 180,    // transactions post frequently, cap the scan window
      'corporation_contracts' => 720,    // contract state changes are slower
      'item_pricing'          => 360,    // market prices move daily-ish


    ];
  }
  return $defaults;
}

function sync_core_all_process_ids(): array {
  return array_keys(sync_core_default_intervals());
}

// ---------------------------------------------------------------------------
// Migrations run under Settings > Connectivity, never in the polling loop.
function sync_core_ensure_schema(mysqli $db): void {
  sync_queue_ensure_schema($db);
  if (!$db->query('SELECT tracking_at FROM members LIMIT 0') ||
      !$db->query('SELECT last_sync_process FROM corporations LIMIT 0') ||
      !$db->query('SELECT authorized_at FROM corporation_esi_grants LIMIT 0'))
    throw new RuntimeException('Run the schema upgrade in Connectivity before syncing.');
}

/**
 * Seed default config rows for a corporation (no-op for existing rows).
 */
function sync_core_seed_process_config(mysqli $db, int $corpId): void {
  $values = [];
  foreach (sync_core_default_intervals() as $key => $interval) {
    $values[] = "($corpId,'$key',1,$interval)";
  }
  if (!$db->query('INSERT IGNORE INTO sync_process_config (corporation_id,process_type,enabled,interval_minutes) VALUES '.implode(',', $values))) {
    throw new RuntimeException('Could not initialize the sync schedule');
  }
}

// ---------------------------------------------------------------------------
// ESI transport
// ---------------------------------------------------------------------------

/**
 * Single ESI GET. Returns [body, httpCode, curlError, nextUrl].
 */
function sync_core_get_one(string $url, string $accessToken): array {
  $ch = curl_init($url);
  curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
  curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
  $structureLookup=strpos($url,'/universe/structures/')!==false;
  curl_setopt($ch, CURLOPT_TIMEOUT, $structureLookup?4:30);
  // Empty token => public ESI endpoint (market prices, killmail details).
  $headers = [
    'User-Agent: LMeve-2',
    'Accept: application/json',
  ];
  if ($accessToken !== '') {
    array_unshift($headers, 'Authorization: Bearer ' . $accessToken);
  }
  curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
  // PHP's cURL extension has no curl_getheader() API. Capture the pagination
  // Link header while cURL receives it instead, so every segment can share
  // this transport safely.
  $link = '';
  $pageCount = 1;
  curl_setopt($ch, CURLOPT_HEADERFUNCTION, static function ($curl, string $header) use (&$link, &$pageCount): int {
    if (stripos($header, 'Link:') === 0) {
      $link = trim(substr($header, 5));
    } elseif (stripos($header, 'X-Pages:') === 0) {
      $pageCount = max(1, (int)trim(substr($header, 8)));
    }
    return strlen($header);
  });
  $body = curl_exec($ch);
  $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
  $err = curl_error($ch);
  curl_close($ch);

  $next = null;
  if (is_string($link) && $link !== '' && preg_match('/<([^>]+)>;\s*rel="next"/', $link, $m)) {
    $next = $m[1];
  }
  if ($next !== null) {
    $target = parse_url($next);
    if (substr($next, 0, 1) === '/' && substr($next, 0, 2) !== '//') {
      $next = 'https://esi.evetech.net' . $next;
    } elseif (($target['scheme'] ?? '') !== 'https' || ($target['host'] ?? '') !== 'esi.evetech.net'
        || isset($target['user']) || isset($target['port'])) {
      return [null, 502, 'Invalid ESI pagination URL', null];
    }
  } elseif ($pageCount > 1) {
    parse_str((string)parse_url($url, PHP_URL_QUERY), $params);
    $page = max(1, (int)($params['page'] ?? 1));
    if ($page < $pageCount) {
      $params['page'] = $page + 1;
      $next = explode('?', $url, 2)[0] . '?' . http_build_query($params);
    }
  }
  if ($body === false) {
    $body = null;
  }
  return [$body, $code, $err !== '' ? $err : null, $next];
}

/**
 * Fetch a paginated ESI list. Returns [items: array, error: ?array{status,message}].
 */
function sync_core_get_all(string $url, string $accessToken, int $maxPages = 50): array {
  $items = [];
  $current = $url;
  $pages = 0;
  while ($current !== null && $pages < $maxPages) {
    list($body, $code, $err, $next) = sync_core_get_one($current, $accessToken);

    if ($body === null || $code < 200 || $code >= 300) {
      return [
        $items,
        ['status' => $code > 0 ? $code : 0, 'message' => 'ESI request failed (HTTP ' . $code . ')' . ($err ? ': ' . $err : '')],
      ];
    }

    $data = json_decode((string)$body, true);
    if (!is_array($data)) {
      return [$items, ['status' => 502, 'message' => 'ESI returned a non-JSON response']];
    }
    $items = array_merge($items, $data);
    $pages++;
    $current = $next;
  }
  return [$items, $current === null ? null : ['status' => 502, 'message' => 'ESI page limit reached before completion']];
}

// ---------------------------------------------------------------------------
// Token resolution + refresh (throws Exception on hard failure)
// ---------------------------------------------------------------------------

/**
 * Refresh the vaulted corp token via EVE SSO and persist the new pair.
 */
function sync_core_refresh_token(mysqli $db, int $corpId, int $characterId, string $refreshToken): array {
  $esiCfg = api_get_esi_config([]);
  $clientId = (string)($esiCfg['clientId'] ?? '');
  $clientSecret = (string)($esiCfg['clientSecret'] ?? '');
  if ($clientId === '' || $clientSecret === '') {
    throw new Exception('ESI is not configured (clientId/clientSecret missing in server settings)', 400);
  }

  $ch = curl_init('https://login.eveonline.com/v2/oauth/token');
  curl_setopt($ch, CURLOPT_POST, true);
  curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
  curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
  curl_setopt($ch, CURLOPT_TIMEOUT, 30);
  curl_setopt($ch, CURLOPT_HTTPHEADER, [
    'Content-Type: application/x-www-form-urlencoded',
    'Authorization: Basic ' . base64_encode($clientId . ':' . $clientSecret),
    'User-Agent: LMeve-2',
  ]);
  curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query([
    'grant_type' => 'refresh_token',
    'refresh_token' => $refreshToken,
  ]));
  $resp = curl_exec($ch);
  $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
  $err = curl_error($ch);
  curl_close($ch);

  if ($resp === false || $code < 200 || $code >= 300) {
    throw new Exception(
      'Corp ESI token refresh failed (HTTP ' . $code . '). Re-run Corp ESI consent from the Corporations page.',
      401
    );
  }
  $data = json_decode((string)$resp, true);
  if (!is_array($data) || empty($data['access_token'])) {
    throw new Exception('Corp ESI token refresh returned no access token', 401);
  }

  $newAccess = (string)$data['access_token'];
  $newRefresh = isset($data['refresh_token']) && is_string($data['refresh_token']) && $data['refresh_token'] !== ''
    ? $data['refresh_token'] : $refreshToken;
  $expiresIn = (int)($data['expires_in'] ?? 0);
  $expiry = (new DateTime('@' . (time() + max($expiresIn, 0))))->format('Y-m-d H:i:s');

  $stmt = @$db->prepare('UPDATE corporation_esi_grants SET access_token=?, refresh_token=?, token_expiry=? WHERE character_id=? AND corporation_id=? AND BINARY refresh_token=?');
  if (!$stmt) throw new Exception('DB prepare failed: ' . $db->error, 500);
  $stmt->bind_param('sssiis', $newAccess, $newRefresh, $expiry, $characterId, $corpId, $refreshToken);
  if (!$stmt->execute()) throw new Exception('DB execute failed: ' . $stmt->error, 500);
  if ($stmt->affected_rows !== 1) throw new Exception('Corporation consent changed during refresh. Retry the sync.', 409);
  $stmt->close();

  $stmt2 = @$db->prepare('UPDATE corporations SET last_token_refresh=NOW() WHERE corporation_id=?');
  if ($stmt2) {
    $stmt2->bind_param('i', $corpId);
    @$stmt2->execute();
    $stmt2->close();
  }

  return ['access' => $newAccess, 'refresh' => $newRefresh, 'expiry' => $expiry];
}

// ---------------------------------------------------------------------------
// Upsert
// ---------------------------------------------------------------------------

/**
 * Upsert records into a table (same column contract as the upsert-*.php
 * endpoints so the read paths stay identical). Returns count summary.
 */
function sync_core_datetime(?string $stamp): ?string {
  if (!$stamp) return null;
  $time = strtotime($stamp);
  return $time === false ? null : gmdate('Y-m-d H:i:s', $time);
}

function sync_core_upsert(mysqli $db, string $table, array $cols, array $typeMap, array $records): array {
  $updateCols = [];
  foreach ($cols as $c) {
    if ($c === $cols[0]) continue; // unique key
    if ($table === 'members' && $c === 'titles' && !isset($records[0]['titles'])) {
      array_unshift($updateCols,'titles=IF(corporation_id=VALUES(corporation_id),titles,JSON_ARRAY())');
      continue;
    }
    $updateCols[] = $c . '=VALUES(' . $c . ')';
  }
  $sql = 'INSERT INTO ' . $table . ' (' . implode(',', $cols) . ') VALUES ('
    . implode(',', array_fill(0, count($cols), '?')) . ') ON DUPLICATE KEY UPDATE '
    . implode(', ', $updateCols);

  $stmt = @$db->prepare($sql);
  if (!$stmt) {
    throw new Exception('DB prepare failed: ' . $db->error, 500);
  }

  $typeStr = '';
  foreach ($cols as $c) $typeStr .= $typeMap[$c];

  $inserted = 0; $updated = 0; $failed = 0;
  foreach ($records as $r) {
    if (!is_array($r)) { $failed++; continue; }
    if ($table==='members' && !isset($r['titles'])) $r['titles']='[]';
    $vals = [];
    foreach ($cols as $c) $vals[] = $r[$c] ?? null;
    $bindParams = [$typeStr];
    foreach ($vals as $k => $v) $bindParams[] = &$vals[$k];
    call_user_func_array([$stmt, 'bind_param'], $bindParams);
    if (!$stmt->execute()) { $failed++; continue; }
    if ($stmt->affected_rows === 1) $inserted++; else $updated++;
  }
  $stmt->close();
  return ['inserted' => $inserted, 'updated' => $updated, 'failed' => $failed];
}

// ---------------------------------------------------------------------------
// Segment bodies (shared by HTTP + poller)
// ---------------------------------------------------------------------------

/**
 * Fetch+upsert one segment. Mutates $tokenState on refresh/401 retry.
 * Throws Exception on hard failure; returns ['fetched','inserted','updated','failed'].
 */
function sync_core_member_names(array $ids): array {
  $names = [];
  foreach (array_chunk($ids, 1000) as $batch) {
    $curl = curl_init(SYNC_CORE_ESI_BASE . '/universe/names/' . SYNC_CORE_DS);
    curl_setopt_array($curl, [
      CURLOPT_POST => true,
      CURLOPT_POSTFIELDS => json_encode($batch),
      CURLOPT_RETURNTRANSFER => true,
      CURLOPT_CONNECTTIMEOUT => 5,
      CURLOPT_TIMEOUT => 15,
      CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'User-Agent: LMeve-2'],
    ]);
    $body = curl_exec($curl);
    $status = (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    curl_close($curl);
    if ($status !== 200 || $body === false) continue;
    $rows = json_decode($body, true);
    foreach (is_array($rows) ? $rows : [] as $row) {
      if (isset($row['id'], $row['name'])) $names[(int)$row['id']] = (string)$row['name'];
    }
  }
  return $names;
}

function sync_core_division_names(mysqli $db, int $corpId, array $token, callable $fetch): array {
  if (!in_array('esi-corporations.read_divisions.v1', $token['scopes'], true)) return [];
  list($data, $err) = $fetch(SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/divisions/' . SYNC_CORE_DS, 1);
  if ($err) throw new RuntimeException('Division names: ' . $err['message']);
  $wallet = array_column($data['wallet'] ?? [], 'name', 'division');
  $hangar = array_column($data['hangar'] ?? [], 'name', 'division');
  $rows = [];
  for ($n=1; $n<=7; $n++) {
    $rows[] = ['corporation_id'=>$corpId, 'division_id'=>$n,
      'hangar_name'=>$hangar[$n] ?? null, 'wallet_name'=>$wallet[$n] ?? null];
  }
  $result = sync_core_upsert($db, 'corporation_divisions',
    ['corporation_id','division_id','hangar_name','wallet_name'],
    ['corporation_id'=>'i','division_id'=>'i','hangar_name'=>'s','wallet_name'=>'s'], $rows);
  if ($result['failed']) throw new RuntimeException('Could not store division names');
  return $wallet;
}

// Private structure names stay within the authorizing corporation. Bound both
// requests per pass and retries for inaccessible sites. Never probe container IDs.
function sync_core_location_names(mysqli $db, int $corpId, array $token, callable $fetch): void {
  if (!in_array('esi-universe.read_structures.v1', $token['scopes'] ?? [], true)) return;
  try {
    $sites = $db->query("SELECT ref.id FROM (
        SELECT a.location_id id,MIN(a.priority) priority FROM (
          SELECT location_id,0 priority FROM assets WHERE corporation_id=$corpId AND location_flag='OfficeFolder'
          UNION ALL SELECT facility_id,1 FROM industry_jobs WHERE corporation_id=$corpId
          UNION ALL SELECT location_id,2 FROM market_orders WHERE corporation_id=$corpId
          UNION ALL SELECT location_id,3 FROM members WHERE corporation_id=$corpId AND is_active=1
          UNION ALL SELECT location_id,4 FROM market_order_history WHERE corporation_id=$corpId
          UNION ALL SELECT location_id,5 FROM wallet_transactions WHERE corporation_id=$corpId
          UNION ALL SELECT x.location_id,2 FROM assets x
            WHERE x.corporation_id=$corpId AND x.location_type='item'
            AND x.location_id BETWEEN 1000000000000 AND 9999999999999
            AND NOT EXISTS (SELECT 1 FROM assets parent WHERE parent.corporation_id=x.corporation_id AND parent.item_id=x.location_id)
        ) a WHERE a.location_id BETWEEN 1000000000000 AND 9999999999999 GROUP BY a.location_id
      ) ref LEFT JOIN structures s ON s.corporation_id=$corpId AND s.structure_id=ref.id
      LEFT JOIN corporation_location_names n ON n.corporation_id=$corpId AND n.location_id=ref.id
      WHERE COALESCE(s.name,'')='' AND (n.checked_at IS NULL OR n.checked_at < UTC_TIMESTAMP() - INTERVAL 1 DAY)
      ORDER BY n.checked_at IS NOT NULL,ref.priority,n.checked_at,ref.id LIMIT 5");
    if (!$sites) throw new RuntimeException('Cannot read facility IDs');
    $write = $db->prepare('INSERT INTO corporation_location_names
      (corporation_id,location_id,location_name,checked_at) VALUES(?,?,?,UTC_TIMESTAMP())
      ON DUPLICATE KEY UPDATE location_name=VALUES(location_name), checked_at=VALUES(checked_at)');
    if (!$write) throw new RuntimeException('Cannot cache facility names');
    $deadline=microtime(true)+8;
    foreach ($sites as $site) {
      if (microtime(true)>=$deadline) break;
      $id = (int)$site['id'];
      [$data, $err] = $fetch(SYNC_CORE_ESI_BASE . '/universe/structures/' . $id . '/' . SYNC_CORE_DS, 1);
      if ($err && !in_array((int)$err['status'], [403,404], true)) break;
      $name = !$err && !empty($data['name']) ? $data['name'] : null;
      $write->bind_param('iis', $corpId, $id, $name);
      if (!$write->execute()) throw new RuntimeException('Cannot store facility name');
    }
    $write->close();
  } catch (Throwable $e) {
    error_log('LMeve facility lookup failed for corporation ' . $corpId);
  }
}

// EVE exposes custom names separately from item types. Only query singleton
// containers and ships in this corporation's saved inventory.
function sync_core_asset_names(mysqli $db, int $corpId, string $access): int {
  $count=0;
  $items=$db->query("SELECT a.item_id,g.categoryID FROM assets a JOIN EveStaticData.invTypes t ON t.typeID=a.type_id JOIN EveStaticData.invGroups g ON g.groupID=t.groupID
    WHERE a.corporation_id=$corpId AND a.is_singleton=1 AND (g.categoryID=6 OR t.groupID IN (12,340,448,649))
  ");
  if (!$items) return 0;
  // ESI rejects a whole request when even one ship has moved since the asset snapshot.
  $groups=['containers'=>[], 'ships'=>[]];
  foreach ($items as $item) $groups[(int)$item['categoryID']===6?'ships':'containers'][]=(int)$item['item_id'];
  $batches=array_merge(array_chunk($groups['containers'],1000),array_chunk($groups['ships'],1000));
  $write=$db->prepare('INSERT INTO corporation_asset_names VALUES(?,?,?) ON DUPLICATE KEY UPDATE custom_name=VALUES(custom_name)');
  foreach ($batches as $batch) {
    $ch=curl_init(SYNC_CORE_ESI_BASE.'/corporations/'.$corpId.'/assets/names/'.SYNC_CORE_DS);
    curl_setopt_array($ch,[CURLOPT_POST=>true,CURLOPT_POSTFIELDS=>json_encode($batch),
      CURLOPT_RETURNTRANSFER=>true,CURLOPT_CONNECTTIMEOUT=>4,CURLOPT_TIMEOUT=>12,
      CURLOPT_HTTPHEADER=>['Authorization: Bearer '.$access,'Content-Type: application/json','User-Agent: LMeve-2']]);
    $data=json_decode((string)curl_exec($ch),true);
    $code=curl_getinfo($ch,CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($code!==200 || !is_array($data)) { error_log('LMeve asset names HTTP '.$code); continue; }
    foreach ($data as $r) {
      $id=(int)($r['item_id']??0);
      if (!in_array($id,$batch,true)) continue;
      $name=trim($r['name']??'');
      if ($name==='' || $name==='None') {
        $db->query("DELETE FROM corporation_asset_names WHERE corporation_id=$corpId AND item_id=$id");
        continue;
      }
      $write->bind_param('iis',$corpId,$id,$name);
      if ($write->execute()) $count++;
    }
  }
  return $count;
}

function sync_core_execute_segment(
  mysqli $db,
  array $corpRow,
  string $segment,
  int $corpId,
  array &$tokenState
): array {
  $corpName = (string)$corpRow['corporation_name'];
  $allianceId = (int)($corpRow['alliance_id'] ?? 0);
  $allianceName = (string)($corpRow['alliance_name'] ?? '');

  $esiFetch = function (string $url, int $maxPages) use ($db, $corpId, &$tokenState): array {
    $r = sync_core_get_all($url, $tokenState['access'], $maxPages);
    if ($r[1] !== null && (int)$r[1]['status'] === 401 && !$tokenState['retryUsed']) {
      $tokenState['retryUsed'] = true;
      $new = sync_core_refresh_token($db, $corpId, $tokenState['characterId'], $tokenState['refresh']);
      $tokenState['access'] = $new['access'];
      $tokenState['refresh'] = $new['refresh'];
      $tokenState['refreshed'] = true;
      $r = sync_core_get_all($url, $tokenState['access'], $maxPages);
    }
    return $r;
  };

  $records = [];
  $fetched = 0;
  $summary = ['inserted' => 0, 'updated' => 0, 'failed' => 0];

  switch ($segment) {
    case 'members': {
      list($rawMembers, $err) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/members/' . SYNC_CORE_DS, 100);
      if ($err) throw new Exception($err['message'], (int)$err['status']);
      $fetched = count($rawMembers);

      $memberIds = [];
      foreach ($rawMembers as $member) {
        $id = is_int($member) ? $member : (is_array($member) ? (int)($member['character_id'] ?? 0) : 0);
        if ($id <= 0) throw new RuntimeException('ESI returned an invalid corporation member ID');
        $memberIds[$id] = $id;
      }
      $memberNames = sync_core_member_names(array_values($memberIds));
      $base = SYNC_CORE_ESI_BASE . '/corporations/' . $corpId;
      list($roleRows, $rolesError) = $esiFetch($base . '/roles/' . SYNC_CORE_DS, 100);
      if ($rolesError) throw new RuntimeException('Member roles: ' . $rolesError['message']);
      $rolesByPilot = array_column($roleRows, 'roles', 'character_id');
      $titlesByPilot=null;
      if (in_array('esi-corporations.read_titles.v1',$tokenState['scopes'],true)) {
        require_once __DIR__.'/../../_lib/member-titles.php';
        [$titleNames,$titlesByPilot]=member_titles($base,$esiFetch);
      }
      $tracking = [];
      if (in_array('esi-corporations.track_members.v1', $tokenState['scopes'], true)) {
        list($rows, $trackingError) = $esiFetch($base . '/membertracking/' . SYNC_CORE_DS, 100);
        if ($trackingError) throw new RuntimeException('Member tracking: ' . $trackingError['message']);
        $tracking = array_column($rows, null, 'character_id');
      }
      // Alliance lookup is public, optional and deliberately outside SSO.
      if ($allianceId && !$allianceName) {
        list($alliance, $lookupError) = sync_core_get_all(SYNC_CORE_ESI_BASE . '/alliances/' . $allianceId . '/' . SYNC_CORE_DS, '', 1);
        if (!$lookupError && !empty($alliance['name'])) {
          $allianceName = $alliance['name'];
          foreach (['corporations', 'users'] as $table) {
            $u = $db->prepare("UPDATE $table SET alliance_name=? WHERE corporation_id=? AND alliance_id=?");
            if ($u) {
              $u->bind_param('sii', $allianceName, $corpId, $allianceId);
              $u->execute();
              $u->close();
            }
          }
        }
      }

      foreach ($memberIds as $cid) {
        $roles = $rolesByPilot[$cid] ?? [];
        $ceo = $cid === (int)$corpRow['ceo_id'];
        if ($ceo) $roles[] = 'CEO';
        $track = $tracking[$cid] ?? [];
        $logon = sync_core_datetime($track['logon_date'] ?? null);
        $logoff = sync_core_datetime($track['logoff_date'] ?? null);
        $records[] = [
          'character_id' => $cid,
          'character_name' => $memberNames[$cid] ?? ('Character ' . $cid),
          'corporation_id' => $corpId,
          'corporation_name' => $corpName,
          'alliance_id' => $allianceId > 0 ? $allianceId : null,
          'alliance_name' => $allianceName !== '' ? $allianceName : null,
          'roles' => json_encode(array_values(array_unique($roles))),
          'access_level' => $ceo ? 'ceo' : (in_array('Director', $roles, true) ? 'director' : 'member'),
          'joined_date' => sync_core_datetime($track['start_date'] ?? null),
          'tracking_at' => $logon && $logoff ? gmdate('Y-m-d H:i:s') : null,
          'is_active' => 1,
          'titles' => $titlesByPilot===null ? null : json_encode($titlesByPilot[$cid]??[],JSON_THROW_ON_ERROR),
          'last_login' => $logon,
          'location_id' => $track['location_id'] ?? null,
          'location_name' => null,
          'ship_type_id' => $track['ship_type_id'] ?? null,
          'ship_type_name' => null,
          'is_online' => $logon && $logoff && $logon > $logoff ? 1 : 0,
        ];
      }

      if (!$db->begin_transaction()) throw new RuntimeException('Could not open roster transaction');
      try {
        if ($titlesByPilot!==null) {
          $catalog=$db->prepare('REPLACE INTO corporation_title_catalog(corporation_id,names) VALUES (?,?)');
          $json=json_encode($titleNames,JSON_THROW_ON_ERROR);
          $catalog->bind_param('is',$corpId,$json);
          if (!$catalog->execute()) throw new RuntimeException('Could not save corporation titles');
        }
        $summary = sync_core_upsert($db, 'members', [
          'character_id','character_name','corporation_id','corporation_name',
          'alliance_id','alliance_name','roles','titles','last_login',
          'location_id','location_name','ship_type_id','ship_type_name',
          'is_online','tracking_at','access_level','joined_date','is_active'
        ], [
          'character_id'=>'i','character_name'=>'s','corporation_id'=>'i','corporation_name'=>'s',
          'alliance_id'=>'i','alliance_name'=>'s','roles'=>'s','titles'=>'s','last_login'=>'s',
          'location_id'=>'i','location_name'=>'s','ship_type_id'=>'i','ship_type_name'=>'s',
          'is_online'=>'i','tracking_at'=>'s','access_level'=>'s','joined_date'=>'s','is_active'=>'i'
        ], $records);

        if (!$memberIds || !$db->query("UPDATE members SET is_active=0,is_online=0,tracking_at=NULL
          WHERE corporation_id=$corpId AND character_id NOT IN (" . implode(',', $memberIds) . ')')) {
          throw new RuntimeException('Could not reconcile active roster');
        }
        // Keep corp member count fresh.
        $memberCount = count($rawMembers);
        $up = @$db->prepare('UPDATE corporations SET member_count=? WHERE corporation_id=?');
        if ($summary['failed'] || !$up) throw new RuntimeException('Could not persist corporation roster');
        $up->bind_param('ii', $memberCount, $corpId);
        $updated = $up->execute();
        $up->close();
        if (!$updated || !$db->commit()) throw new RuntimeException('Could not commit corporation roster');
      } catch (Throwable $error) {
        $db->rollback();
        throw $error;
      }
      break;
    }

    case 'killmails': {
      require_once __DIR__.'/../../_lib/kill-feed.php';
      [$refs,$error]=$esiFetch(SYNC_CORE_ESI_BASE.'/corporations/'.$corpId.'/killmails/recent/'.SYNC_CORE_DS,100);
      if ($error) throw new RuntimeException($error['message']);
      $fetched=count($refs);
      $summary=kill_feed_import($db,$corpId,$refs,static function($id,$hash) {
        return sync_core_get_all(SYNC_CORE_ESI_BASE."/killmails/$id/$hash/".SYNC_CORE_DS,'',1);
      },'sync_core_member_names');
      break;
    }

    case 'assets': {
      sync_core_division_names($db, $corpId, $tokenState, $esiFetch);
      list($raw, $err) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/assets/' . SYNC_CORE_DS, 100);
      if ($err) throw new Exception($err['message'], (int)$err['status']);
      $fetched = count($raw);

      foreach ($raw as $a) {
        $itemId = (int)($a['item_id'] ?? 0);
        if ($itemId <= 0) continue;
        $flag = isset($a['location_flag']) ? (string)$a['location_flag'] : null;
        $records[] = [
          'item_id' => $itemId,
          'type_id' => (int)($a['type_id'] ?? 0),
          'location_id' => isset($a['location_id']) ? (int)$a['location_id'] : null,
          'location_type' => (string)($a['location_type'] ?? 'other'),
          'location_flag' => $flag,
          'quantity' => (int)($a['quantity'] ?? 0),
          'is_singleton' => !empty($a['is_singleton']) ? 1 : 0,
          'is_blueprint_copy' => !empty($a['is_blueprint_copy']) ? 1 : 0,
          'owner_id' => $corpId,
          'corporation_id' => $corpId,
        ];
      }

      if (count($records) !== $fetched) throw new RuntimeException('Incomplete ESI asset snapshot');
      if (!$db->begin_transaction()) throw new RuntimeException('Could not open asset transaction');
      try {
        $summary = sync_core_upsert($db, 'assets', [
          'item_id','type_id','location_id','location_type','location_flag','quantity',
          'is_singleton','is_blueprint_copy','owner_id','corporation_id'
        ], [
          'item_id'=>'i','type_id'=>'i','location_id'=>'i','location_type'=>'s','location_flag'=>'s',
          'quantity'=>'i','is_singleton'=>'i','is_blueprint_copy'=>'i','owner_id'=>'i','corporation_id'=>'i'
        ], $records);
        // Retire moved assets only after a complete, validated snapshot.
        $ids = implode(',', array_column($records, 'item_id')) ?: '0';
        if ($summary['failed'] > 0 || !$db->query("DELETE FROM assets WHERE corporation_id=$corpId AND item_id NOT IN ($ids)") || !$db->commit()) {
          throw new RuntimeException('Could not write corporation assets');
        }
      } catch (Throwable $error) {
        $db->rollback();
        throw $error;
      }
      try { sync_core_asset_names($db,$corpId,$tokenState['access']); }
      catch (Throwable $e) { error_log('LMeve container names unavailable'); }
      break;
    }

    case 'industry': {
      list($raw, $err) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/industry/jobs/' . SYNC_CORE_DS . '&include_completed=true', 50);
      if ($err) throw new Exception($err['message'], (int)$err['status']);
      $fetched = count($raw);

      foreach ($raw as $j) {
        $jobId = (int)($j['job_id'] ?? 0);
        if ($jobId <= 0) continue;
        $completedDate = sync_core_datetime($j['completed_date'] ?? null);
        $records[] = [
          'job_id' => $jobId,
          'corporation_id' => $corpId,
          'installer_id' => isset($j['installer_id']) ? (int)$j['installer_id'] : null,
          'facility_id' => isset($j['facility_id']) ? (int)$j['facility_id'] : null,
          'activity_id' => isset($j['activity_id']) ? (int)$j['activity_id'] : null,
          'blueprint_type_id' => isset($j['blueprint_type_id']) ? (int)$j['blueprint_type_id'] : null,
          'product_type_id' => isset($j['product_type_id']) ? (int)$j['product_type_id'] : null,
          'runs' => (int)($j['runs'] ?? 0),
          // ESI installation cost for the entire job. Material cost is estimated separately.
          'cost' => isset($j['cost']) && is_numeric($j['cost']) ? (float)$j['cost'] : null,
          // Successful runs may be omitted for deterministic activities.
          'completed_runs' => isset($j['successful_runs']) && is_numeric($j['successful_runs']) ? (int)$j['successful_runs'] : null,
          'status' => (string)($j['status'] ?? ''),
          'duration' => (int)($j['duration'] ?? 0),
          'start_date' => sync_core_datetime($j['start_date'] ?? null),
          'end_date' => sync_core_datetime($j['end_date'] ?? null),
          'completed_date' => $completedDate,
        ];
      }

      $summary = sync_core_upsert($db, 'industry_jobs', [
        'job_id','corporation_id','installer_id','facility_id','activity_id',
        'blueprint_type_id','product_type_id','runs','cost','completed_runs','status','duration',
        'start_date','end_date','completed_date'
      ], [
        'job_id'=>'i','corporation_id'=>'i','installer_id'=>'i','facility_id'=>'i','activity_id'=>'i',
        'blueprint_type_id'=>'i','product_type_id'=>'i','runs'=>'i','cost'=>'d','completed_runs'=>'i','status'=>'s','duration'=>'i',
        'start_date'=>'s','end_date'=>'s','completed_date'=>'s'
      ], $records);
      break;
    }

    case 'market': {
      // The corp's own open buy/sell orders — paginated. (The old /markets/ +
      // per-station scan called an endpoint that does not exist in ESI.)
      list($raw, $err) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/orders/' . SYNC_CORE_DS, 100);
      if ($err) throw new Exception($err['message'], (int)$err['status']);
      $fetched = count($raw);

      foreach ((array)$raw as $o) {
        if (!is_array($o)) continue;
        // /corporations/{id}/orders returns this corp's own orders only.
        if (isset($o['corporation_id']) && (int)$o['corporation_id'] !== 0 && (int)$o['corporation_id'] !== $corpId) continue;
        $orderId = isset($o['order_id']) ? (int)$o['order_id'] : 0;
        if ($orderId <= 0) continue;

        // Spec fields: volume_remain, min_volume, duration, issued, state(range enum), region_id.
        $volumeRemain = null;
        foreach (['volume_remain', 'volume_remained'] as $vk) {
          if (isset($o[$vk]) && is_numeric($o[$vk])) { $volumeRemain = (int)$o[$vk]; break; }
        }
        $minVolume = (isset($o['min_volume']) && is_numeric($o['min_volume']) && (int)$o['min_volume'] > 0) ? (int)$o['min_volume'] : null;

        $records[] = [
          'order_id' => $orderId,
          'corporation_id' => $corpId,
          'type_id' => isset($o['type_id']) ? (int)$o['type_id'] : 0,
          'region_id' => isset($o['region_id']) && (int)$o['region_id'] > 0 ? (int)$o['region_id'] : null,
          'location_id' => isset($o['location_id']) ? (int)$o['location_id'] : null,
          'volume_total' => isset($o['volume_total']) ? (int)$o['volume_total'] : 0,
          'volume_remain' => $volumeRemain !== null ? $volumeRemain : (isset($o['volume_total']) ? (int)$o['volume_total'] : 0),
          'min_volume' => $minVolume,
          'price' => isset($o['price']) && is_numeric($o['price']) ? (float)$o['price'] : 0.0,
          'is_buy_order' => !empty($o['is_buy_order']) ? 1 : 0,
          'duration' => isset($o['duration']) && is_numeric($o['duration']) ? (int)$o['duration'] : null,
          'issued' => !empty($o['issued']) && is_string($o['issued']) ? $o['issued'] : null,
          // range = ESI jump-range number (1/2/3 or 10/20/30). Open orders carry no state.
          'state' => isset($o['range']) ? (string)$o['range'] : 'active',
        ];
      }

      $summary = sync_core_upsert($db, 'market_orders', [
        'order_id','corporation_id','type_id','region_id','location_id','volume_total',
        'volume_remain','min_volume','price','is_buy_order','duration','issued','state'
      ], [
        'order_id'=>'i','corporation_id'=>'i','type_id'=>'i','region_id'=>'i','location_id'=>'i',
        'volume_total'=>'i','volume_remain'=>'i','min_volume'=>'i','price'=>'d','is_buy_order'=>'i',
        'duration'=>'i','issued'=>'s','state'=>'s'
      ], $records);

      // Closed orders — the real source for the Market page's sales section.
      list($rawHistory, $hErr) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/orders/history' . SYNC_CORE_DS, 50);
      if ($hErr) throw new Exception($hErr['message'], (int)$hErr['status']);

      $historyRecords = [];
      foreach ((array)$rawHistory as $o) {
        if (!is_array($o)) continue;
        $orderId = isset($o['order_id']) ? (int)$o['order_id'] : 0;
        if ($orderId <= 0) continue;
        $historyRecords[] = [
          'order_id' => $orderId,
          'corporation_id' => $corpId,
          'type_id' => isset($o['type_id']) ? (int)$o['type_id'] : 0,
          'region_id' => isset($o['region_id']) && (int)$o['region_id'] > 0 ? (int)$o['region_id'] : null,
          'location_id' => isset($o['location_id']) ? (int)$o['location_id'] : null,
          'volume_total' => isset($o['volume_total']) ? (int)$o['volume_total'] : 0,
          'price' => isset($o['price']) && is_numeric($o['price']) ? (float)$o['price'] : 0.0,
          'is_buy_order' => !empty($o['is_buy_order']) ? 1 : 0,
          'issued' => !empty($o['issued']) && is_string($o['issued']) ? $o['issued'] : null,
          'state' => isset($o['state']) && is_string($o['state']) ? $o['state'] : (string)($o['status'] ?? ''),
        ];
      }

      if ($historyRecords) {
        $h = sync_core_upsert($db, 'market_order_history', [
          'order_id','corporation_id','type_id','region_id','location_id','volume_total',
          'price','is_buy_order','issued','state'
        ], [
          'order_id'=>'i','corporation_id'=>'i','type_id'=>'i','region_id'=>'i','location_id'=>'i',
          'volume_total'=>'i','price'=>'d','is_buy_order'=>'i','issued'=>'s','state'=>'s'
        ], $historyRecords);
        $summary['inserted'] += $h['inserted'];
        $summary['updated']  += $h['updated'];
        $summary['failed']   += $h['failed'];
      }
      break;
    }

    case 'wallets': {
      $names = sync_core_division_names($db, $corpId, $tokenState, $esiFetch);
      return finance_sync_wallets($db, $corpId, $esiFetch, $names);
    }

    case 'mining': {
      // Corporate mining: /corporation/{id}/mining/observers lists the pilots
      // (observer_type=character), then each observer's extractions give per-day
      // rows: character_id, date, type_id (ore), quantity, moon_id/structure_id.
      list($observers, $err) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporation/' . $corpId . '/mining/observers' . SYNC_CORE_DS, 10);
      if ($err) throw new Exception($err['message'], (int)$err['status']);

      $charObservers = [];
      foreach ((array)$observers as $o) {
        if (!is_array($o)) continue;
        // ESI shape: rows keyed by observer_id, or objects with observer_type.
        $oid = isset($o['observer_id']) ? (int)$o['observer_id'] : 0;
        $otype = isset($o['observer_type']) ? (string)$o['observer_type'] : '';
        if ($oid <= 0) {
          // Keyed object: the key is the observer id.
          continue;
        }
        if ($otype === '' || mb_strtolower($otype) === 'character') $charObservers[$oid] = true;
      }

      // Also accept the keyed-object variant: {"<observer_id>": {...}}.
      foreach ((array)$observers as $oid => $_o) {
        if (is_numeric($oid)) $charObservers[(int)$oid] = true;
      }

      $fetchedCount = 0;
      $recordsOut = [];
      foreach (array_keys($charObservers) as $observerId) {
        list($raw, $oErr) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporation/' . $corpId . '/mining/observers/' . (int)$observerId . SYNC_CORE_DS, 10);
        if ($oErr || !is_array($raw)) continue;

        foreach ((array)$raw as $row) {
          if (!is_array($row)) continue;
          $characterId = isset($row['character_id']) && (int)$row['character_id'] > 0 ? (int)$row['character_id'] : (int)$observerId;
          $typeId = isset($row['type_id']) ? (int)$row['type_id'] : 0;
          if ($typeId <= 0) continue;

          // ESI rows carry last_updated (ISO datetime); the ledger keys on day.
          $dateIso = null;
          foreach (['last_updated', 'extraction_start_time', 'chunk_arrival_time'] as $k) {
            if (!empty($row[$k]) && is_string($row[$k])) { $dateIso = $row[$k]; break; }
          }

          $recordsOut[] = [
            'corporation_id' => $corpId,
            'character_id' => $characterId,
            'date' => $dateIso !== null ? (new DateTime('@' . strtotime($dateIso)))->format('Y-m-d') : date('Y-m-d'),
            'type_id' => $typeId,
            'quantity' => isset($row['quantity']) ? (int)$row['quantity'] : 0,
            'system_id' => null, // not exposed by the observer endpoint; UI shows "—"
          ];
        }

        $fetchedCount += count((array)$raw);
        usleep(200000); // be polite between observer fetches
      }

      $fetched = $fetchedCount;
      if ($recordsOut) {
        // The observer endpoint exposes no solar system, so the table unique key
        // (which includes solar_system_id) cannot dedupe. Merge manually on
        // (corporation, character, date, type): update quantity when it changed,
        // insert otherwise.
        $ins = @$db->prepare(
          'INSERT INTO mining_ledger (corporation_id, character_id, date, type_id, quantity, solar_system_id)
           VALUES (?, ?, ?, ?, ?, NULL)'
        );
        $sel = @$db->prepare(
          'SELECT id, quantity FROM mining_ledger
           WHERE corporation_id=? AND character_id=? AND date=? AND type_id=? LIMIT 1'
        );
        $upd = @$db->prepare('UPDATE mining_ledger SET quantity=? WHERE id=?');
        if (!$ins || !$sel || !$upd) throw new Exception('DB prepare failed', 500);

        $summary = ['inserted' => 0, 'updated' => 0, 'failed' => 0];
        foreach ($recordsOut as $mo) {
          try {
            $sid = (int)$mo['corporation_id'];
            $cid = (int)$mo['character_id'];
            $day = (string)$mo['date'];
            $tid = (int)$mo['type_id'];
            $qty = (int)$mo['quantity'];

            $sel->bind_param('iiss', $sid, $cid, $day, $tid);
            @$sel->execute();
            $sr = $sel ? $sel->get_result() : null;
            $cur = $sr ? $sr->fetch_assoc() : null;
            if ($cur) {
              if ((int)$cur['quantity'] !== $qty && $upd) {
                $recordId = (int)$cur['id'];
                $upd->bind_param('ii', $qty, $recordId);
                @$upd->execute();
                $summary['updated']++;
              }
              continue; // same data already stored
            }
            $ins->bind_param('iissi', $sid, $cid, $day, $tid, $qty);
            if (!$ins->execute()) { $summary['failed']++; continue; }
            $summary['inserted'] += ($ins->affected_rows === 1) ? 1 : 0;
          } catch (Throwable $e) {
            $summary['failed']++;
          }
        }
        $ins->close(); $sel->close(); $upd->close();

        // Backfill miner names from the members table (best effort, one query).
        try {
          @$db->query(
            "UPDATE mining_ledger ml LEFT JOIN members m ON m.character_id=ml.character_id AND m.corporation_id=ml.corporation_id
             SET ml.character_name=m.character_name
             WHERE ml.corporation_id=" . (int)$corpId . " AND (ml.character_name IS NULL OR ml.character_name='')"
          );
        } catch (Throwable $e) { /* non-fatal */ }
      } else {
        $summary = ['inserted' => 0, 'updated' => 0, 'failed' => 0];
      }
      break;
    }

    case 'contracts': {
      list($rawContracts, $err) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/contracts' . SYNC_CORE_DS, 50);
      if ($err) throw new Exception($err['message'], (int)$err['status']);
      $fetched = count((array)$rawContracts);

      // Collect contracts + all items first. Items are inserted in one batch
      // after stale rows for this corp are removed, so re-polls never duplicate
      // and completed contracts' items get pruned cleanly.
      $allItemRecords = [];

      foreach ((array)$rawContracts as $c) {
        if (!is_array($c)) continue;
        $contractId = isset($c['contract_id']) ? (int)$c['contract_id'] : 0;
        if ($contractId <= 0) continue;

        // Contract items (paginated). Non-fatal if they fail.
        list($rawItems, $iErr) = $esiFetch(
          SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/contracts/' . $contractId . '/items' . SYNC_CORE_DS, 20);
        if (!$iErr) {
          foreach ((array)$rawItems as $it) {
            if (!is_array($it)) continue;
            $recordId = isset($it['record_id']) ? (int)$it['record_id'] : 0;
            if ($recordId <= 0) continue;
            // Sign encodes direction: included (provided) = +qty, requested = -qty.
            $allItemRecords[] = [
              'contract_id' => $contractId,
              'record_id' => $recordId,
              'type_id' => isset($it['type_id']) ? (int)$it['type_id'] : 0,
              'quantity' => !empty($it['is_included'])
                ? (isset($it['raw_quantity']) ? (int)$it['raw_quantity'] : 1)
                : (isset($it['raw_quantity']) ? -(int)$it['raw_quantity'] : -1),
              'is_singleton' => !empty($it['is_singleton']) ? 1 : 0,
            ];
          }
        }

        $records[] = [
          'contract_id' => $contractId,
          'corporation_id' => $corpId,
          'issuer_id' => isset($c['issuer_id']) ? (int)$c['issuer_id'] : 0,
          'assignee_id' => isset($c['assignee_id']) && is_numeric($c['assignee_id']) && (int)$c['assignee_id'] > 0 ? (int)$c['assignee_id'] : null,
          'acceptor_id' => isset($c['acceptor_id']) && is_numeric($c['acceptor_id']) && (int)$c['acceptor_id'] > 0 ? (int)$c['acceptor_id'] : null,
          'type' => (string)($c['contract_type'] ?? $c['type'] ?? ''),
          'status' => (string)($c['status'] ?? ''),
          'title' => isset($c['title']) && trim((string)$c['title']) !== '' ? (string)$c['title'] : null,
          'for_corporation' => !empty($c['for_corporation']) ? 1 : 0,
          'availability' => isset($c['availability']) ? (string)$c['availability'] : null,
          'date_issued' => !empty($c['date_issued']) ? (string)$c['date_issued'] : null,
          'date_expired' => !empty($c['date_expired']) ? (string)$c['date_expired']
            : (!empty($c['date_expires']) ? (string)$c['date_expires'] : null),
          'date_accepted' => isset($c['date_accepted']) && is_string($c['date_accepted']) && $c['date_accepted'] !== '' ? (string)$c['date_accepted'] : null,
          'date_completed' => isset($c['date_completed']) && is_string($c['date_completed']) && $c['date_completed'] !== '' ? (string)$c['date_completed'] : null,
          'price' => isset($c['price']) && is_numeric($c['price']) ? (float)$c['price'] : null,
          'reward' => isset($c['reward']) && is_numeric($c['reward']) ? (float)$c['reward'] : null,
          'collateral' => isset($c['collateral']) && is_numeric($c['collateral']) ? (float)$c['collateral'] : null,
        ];

      }

      // Replace this corp's item rows wholesale (re-fetched in full every run).
      // Scoped to this corp so we never touch other corporations' rows.
      $del = @$db->prepare(
        'DELETE ci FROM contract_items ci JOIN contracts ct ON ct.contract_id=ci.contract_id WHERE ct.corporation_id=?'
      );
      if ($del) {
        $cidDel = $corpId;
        $del->bind_param('i', $cidDel);
        @$del->execute();
        $del->close();
      }

      if ($allItemRecords) {
        $s = sync_core_upsert($db, 'contract_items', [
          'contract_id','record_id','type_id','quantity','is_singleton'
        ], [
          'contract_id'=>'i','record_id'=>'i','type_id'=>'i','quantity'=>'i','is_singleton'=>'i'
        ], $allItemRecords);
        $summary['inserted'] += $s['inserted'];
        $summary['updated']  += $s['updated'];
        $summary['failed']   += $s['failed'];
      }

      if ($records) {
        $s = sync_core_upsert($db, 'contracts', [
          'contract_id','corporation_id','issuer_id','assignee_id','acceptor_id','type','status','title',
          'for_corporation','availability','date_issued','date_expired','date_accepted',
          'date_completed','price','reward','collateral'
        ], [
          'contract_id'=>'i','corporation_id'=>'i','issuer_id'=>'i','assignee_id'=>'i','acceptor_id'=>'i',
          'type'=>'s','status'=>'s','title'=>'s','for_corporation'=>'i','availability'=>'s','date_issued'=>'s',
          'date_expired'=>'s','date_accepted'=>'s','date_completed'=>'s','price'=>'d','reward'=>'d','collateral'=>'d'
        ], $records);
        $summary['inserted'] += $s['inserted'];
        $summary['updated']  += $s['updated'];
        $summary['failed']   += $s['failed'];
      } else {
        $summary = ['inserted' => 0, 'updated' => 0, 'failed' => 0];
      }
      break;
    }

    case 'structures': {
      list($rawStructures, $err) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/structures' . SYNC_CORE_DS, 50);
      if ($err) throw new Exception($err['message'], (int)$err['status']);

      foreach ((array)$rawStructures as $s) {
        if (!is_array($s)) continue;
        $structureId = isset($s['structure_id']) ? (int)$s['structure_id'] : 0;
        if ($structureId <= 0) continue;
        $records[] = [
          'structure_id' => $structureId,
          'corporation_id' => $corpId,
          'type_id' => isset($s['type_id']) ? (int)$s['type_id'] : 0,
          'system_id' => isset($s['system_id']) ? (int)$s['system_id'] : null,
          'status' => isset($s['state']) && is_string($s['state']) ? $s['state'] : null,
          'name' => isset($s['name']) && trim((string)$s['name']) !== '' ? (string)$s['name'] : null,
        ];
      }

      // Container access logs ride along with the same auth domain.
      $logRecords = [];
      list($rawLogs, $_logErr) = $esiFetch(SYNC_CORE_ESI_BASE . '/corporations/' . $corpId . '/containers/logs' . SYNC_CORE_DS, 10);
      foreach ((array)$rawLogs as $lg) {
        if (!is_array($lg)) continue;
        $containerId = isset($lg['container_id']) ? (int)$lg['container_id'] : 0;
        if ($containerId <= 0 || !isset($lg['logged_at'])) continue;
        $logRecords[] = [
          'corporation_id' => $corpId,
          'logged_at' => (string)$lg['logged_at'],
          'character_id' => isset($lg['character_id']) ? (int)$lg['character_id'] : 0,
          'container_id' => $containerId,
          'container_type_id' => isset($lg['container_type_id']) ? (int)$lg['container_type_id'] : 0,
          'action' => isset($lg['action']) && is_string($lg['action']) ? $lg['action'] : '',
          'location_id' => isset($lg['location_id']) ? (int)$lg['location_id'] : 0,
          'type_id' => isset($lg['type_id']) ? (int)$lg['type_id'] : 0,
          'quantity' => isset($lg['quantity']) && is_numeric($lg['quantity']) ? (int)$lg['quantity'] : 0,
        ];
      }

      $fetched = count($records) + (isset($logRecords) ? count((array)$logRecords) : 0);
      if ($records) {
        $s = sync_core_upsert($db, 'structures', [
          'structure_id','corporation_id','type_id','system_id','status','name'
        ], [
          'structure_id'=>'i','corporation_id'=>'i','type_id'=>'i','system_id'=>'i','status'=>'s','name'=>'s'
        ], $records);
        $summary['inserted'] += $s['inserted'];
        $summary['updated']  += $s['updated'];
        $summary['failed']   += $s['failed'];
      } else {
        $summary = ['inserted' => 0, 'updated' => 0, 'failed' => 0];
      }
      if (isset($logRecords) && count($logRecords)) {
        // container_logs has no unique key; keep the most recent per (container, character).
        $ls = sync_core_upsert_container_logs($db, $corpId, $logRecords);
        $summary['inserted'] += $ls['inserted'];
        $summary['updated']  += $ls['updated'];
      }
      break;
    }

    case 'pricing': {
      // Public market prices — no token needed.
      list($rawPrices, $err) = sync_core_get_all(SYNC_CORE_ESI_BASE . '/markets/prices' . SYNC_CORE_DS, '');
      if ($err) throw new Exception($err['message'], (int)$err['status']);

      foreach ((array)$rawPrices as $p) {
        if (!is_array($p)) continue;
        $typeId = isset($p['type_id']) ? (int)$p['type_id'] : 0;
        if ($typeId <= 0) continue;
        $records[] = [
          'type_id' => $typeId,
          'adjusted_price' => isset($p['adjusted_price']) && is_numeric($p['adjusted_price']) ? (float)$p['adjusted_price'] : null,
          'average_price' => isset($p['average_price']) && is_numeric($p['average_price']) ? (float)$p['average_price'] : null,
        ];
      }

      $fetched = count($records);
      if ($records) {
        if (!$db->begin_transaction()) throw new RuntimeException('Could not start pricing transaction');
        try {
          $summary = sync_core_upsert($db, 'market_prices', ['type_id','adjusted_price','average_price'],
            ['type_id'=>'i','adjusted_price'=>'d','average_price'=>'d'], $records);
          if ($summary['failed'] || !$db->commit()) throw new RuntimeException('Could not write market prices');
        } catch (Throwable $error) {
          $db->rollback();
          throw $error;
        }
      } else {
        $summary = ['inserted' => 0, 'updated' => 0, 'failed' => 0];
      }
      break;
    }

    default:
      throw new Exception('Unsupported segment: ' . $segment, 400);
  }

  if (in_array($segment,['assets','industry','structures','market','wallets','members'],true) && !$summary['failed']) {
    sync_core_location_names($db,$corpId,$tokenState,$esiFetch);
  }
  return [
    'fetched' => $fetched,
    'inserted' => $summary['inserted'],
    'updated' => $summary['updated'],
    'failed' => $summary['failed'],
  ];
}

// ---------------------------------------------------------------------------
// Top-level entry point (used by HTTP endpoint and CLI poller)
// ---------------------------------------------------------------------------

/**
 * Resolve the corp row + vaulted token state for a segment run.
 * Manual runs intentionally ignore the enabled flag (explicit user action);
 * due-ness is enforced by the poller against sync_process_config.
 * Returns [corpRow, tokenState] or throws Exception with an HTTP-ish code.
 */
function sync_core_prepare_run(mysqli $db, int $corpId, string $segment, int $preferredCharId): array {
  $stmt = @$db->prepare(
    'SELECT corporation_id, corporation_name, is_active, ceo_id, alliance_id, alliance_name
     FROM corporations WHERE corporation_id=? LIMIT 1'
  );
  if (!$stmt) throw new Exception('DB prepare failed', 500);
  $stmt->bind_param('i', $corpId);
  $stmt->execute();
  $res = $stmt->get_result();
  $corpRow = $res ? $res->fetch_assoc() : null;
  $stmt->close();
  if (!$corpRow) {
    throw new Exception('Corporation not registered. Complete Corp ESI consent from the Corporations page first.', 404);
  }

  sync_core_seed_process_config($db, $corpId);

  if (!(int)$corpRow['is_active']) throw new Exception('Corporation is inactive', 403);
  if ($segment === 'pricing') {
    return [$corpRow, ['access' => '', 'refresh' => '', 'characterId' => 0, 'refreshed' => false, 'retryUsed' => true]];
  }

  $ceoId = (int)$corpRow['ceo_id'];
  $stmt = $db->prepare(
    'SELECT character_id, access_token, refresh_token, token_expiry, scopes
     FROM corporation_esi_grants WHERE corporation_id=? AND character_id=?'
  );
  if (!$stmt) throw new Exception('Corporation grant query could not be prepared', 500);
  $stmt->bind_param('ii', $corpId, $ceoId);
  $stmt->execute();
  $res = $stmt->get_result();
  $tokenRow = $res ? $res->fetch_assoc() : null;
  $stmt->close();
  if (!$tokenRow) {
    throw new Exception('No corp ESI token in server vault for this corporation. Have the current CEO authorize corporation access on the ESI page.', 409);
  }

  // Public segments (pricing) do not verify the token's scopes.
  $requiredScope = sync_core_segment_scopes()[$segment];
  $scopeList = preg_split('/\s+/', trim((string)($tokenRow['scopes'] ?? ''))) ?: [];
  if ($requiredScope !== null) {
    if (!in_array($requiredScope, $scopeList, true)) {
      throw new Exception('Corp token is missing scope ' . $requiredScope . '. Re-run Corp ESI consent with full scopes.', 403);
    }
  }

  $tokenState = [
    'scopes' => $scopeList,
    'access' => (string)$tokenRow['access_token'],
    'refresh' => (string)$tokenRow['refresh_token'],
    'characterId' => (int)$tokenRow['character_id'],
    'refreshed' => false,
    'retryUsed' => false,
  ];

  // Proactive refresh when expired (60s buffer); unknown expiry left to the 401 retry.
  $expiryRaw = trim((string)($tokenRow['token_expiry'] ?? ''));
  if ($expiryRaw !== '') {
    $expiryTime = strtotime($expiryRaw);
    if ($expiryTime === false || $expiryTime <= time() + 60) {
      $new = sync_core_refresh_token($db, $corpId, $tokenState['characterId'], $tokenState['refresh']);
      $tokenState['access'] = $new['access'];
      $tokenState['refresh'] = $new['refresh'];
      $tokenState['refreshed'] = true;
    }
  }

  return [$corpRow, $tokenState];
}

/**
 * Record one run's outcome in corp_sync_log + legacy corporations columns.
 */
function sync_core_record_run(
  mysqli $db,
  int $corpId,
  string $processType,
  bool $success,
  ?string $error,
  int $items,
  int $tookMs
): void {
  $stmt = @$db->prepare(
    'INSERT INTO corp_sync_log (corporation_id, process_type, last_run_at, last_status, last_items, last_error, took_ms)
     VALUES (?, ?, NOW(), ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE last_run_at=NOW(), last_status=VALUES(last_status), last_items=VALUES(last_items), last_error=VALUES(last_error), took_ms=VALUES(took_ms)'
  );
  if ($stmt) {
    $status = $success ? 'success' : 'error';
    $stmt->bind_param('issisi', $corpId, $processType, $status, $items, $error, $tookMs);
    @$stmt->execute();
    $stmt->close();
  }

  // Legacy per-corp bookkeeping (last successful segment wins) for existing pages.
  if ($success) {
    $now = (new DateTime())->format('Y-m-d H:i:s');
    $up = @$db->prepare(
      'UPDATE corporations SET last_sync=?, last_sync_process=?, last_sync_items=?, last_sync_error=NULL WHERE corporation_id=?'
    );
    if ($up) {
      $up->bind_param('ssii', $now, $processType, $items, $corpId);
      @$up->execute();
      $up->close();
    }
  } else {
    $up = @$db->prepare('UPDATE corporations SET last_sync_error=? WHERE corporation_id=?');
    if ($up) {
      $up->bind_param('si', $error, $corpId);
      @$up->execute();
      $up->close();
    }
  }
}

// ---------------------------------------------------------------------------
// Segment helpers
// ---------------------------------------------------------------------------

/**
 * Upsert container access logs, keeping only the newest entry per
 * (container_id, character_id). The ESI endpoint returns a rolling window, so
 * every poll re-sees recent rows — dedupe before insert. Never throws.
 */
function sync_core_upsert_container_logs(mysqli $db, int $corpId, array $logRecords): array {
  // Keep the latest per (container_id, character_id).
  $latest = [];
  foreach ($logRecords as $lg) {
    if (!is_array($lg)) continue;
    $key = ((int)($lg['container_id'] ?? 0)) . ':' . ((int)($lg['character_id'] ?? 0));
    $when = (string)($lg['logged_at'] ?? '');
    $cur = isset($latest[$key]) ? $latest[$key] : null;
    if ($cur === null || strcmp($when, (string)$cur['_when']) > 0) {
      $lg['_when'] = $when;
      $latest[$key] = $lg;
    }
  }

  // Drop stale rows for this corp that the current window no longer reports.
  try {
    @$db->query('DELETE FROM container_logs WHERE corporation_id=' . (int)$corpId);
  } catch (Throwable $e) { /* non-fatal */ }

  $inserted = 0; $updated = 0; $failed = 0;
  $stmt = @$db->prepare(
    'INSERT INTO container_logs (corporation_id, logged_at, character_id, container_id, container_type_id, action, location_id, type_id, quantity)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  if (!$stmt) return ['inserted' => 0, 'updated' => 0, 'failed' => count($latest)];

  foreach ($latest as $lg) {
    try {
      $loggedAt = (string)($lg['logged_at'] ?? '') ?: date('Y-m-d H:i:s');
      $characterId = (int)($lg['character_id'] ?? 0);
      $containerId = (int)($lg['container_id'] ?? 0);
      $containerTypeId = (int)($lg['container_type_id'] ?? 0);
      $action = (string)($lg['action'] ?? '');
      $locationId = (int)($lg['location_id'] ?? 0);
      $typeId = (int)($lg['type_id'] ?? 0);
      $quantity = (int)($lg['quantity'] ?? 0);
      $stmt->bind_param('isiiisiii', $corpId, $loggedAt, $characterId, $containerId,
        $containerTypeId, $action, $locationId, $typeId, $quantity);
      if (!$stmt->execute()) { $failed++; continue; }
      $inserted++;
    } catch (Throwable $e) { $failed++; }
  }
  $stmt->close();
  return ['inserted' => $inserted, 'updated' => $updated, 'failed' => $failed];
}

/**
 * Run one segment end-to-end. Never throws; returns:
 * ['ok'=>bool,'httpCode'=>int,'processType','corporationId','corporationName',
 *  'tokenCharacterId','tokenRefreshed','fetched','inserted','updated','failed',
 *  'tookMs','error'?]
 */
function sync_core_run_segment(
  mysqli $db,
  int $corpId,
  string $segment,
  int $preferredCharId = 0
): array {
  $startMs = (int)(microtime(true) * 1000);
  $base = [
    'processType' => $segment,
    'corporationId' => $corpId,
    'tookMs' => 0,
  ];

  try {
    sync_core_ensure_schema($db);
    list($corpRow, $tokenState) = array_slice(
      sync_core_prepare_run($db, $corpId, $segment, $preferredCharId), 0, 2
    );
    $result = sync_core_execute_segment($db, $corpRow, $segment, $corpId, $tokenState);

    if ($segment === 'industry' || $segment === 'pricing') finance_capture_basis($db, $corpId);
    dataset_after_sync($db,$corpId,$segment);
    $tookMs = (int)(microtime(true) * 1000) - $startMs;
    if (!empty($result['failed'])) throw new RuntimeException('One or more database writes failed');
    $items = (int)($result['inserted'] + $result['updated']);
    sync_core_record_run($db, $corpId, $segment, true, null, $items, $tookMs);

    return array_merge($base, [
      'ok' => true,
      'httpCode' => 200,
      'corporationName' => (string)$corpRow['corporation_name'],
      'tokenCharacterId' => $tokenState['characterId'],
      'tokenRefreshed' => $tokenState['refreshed'] ? 1 : 0,
    ], $result, ['tookMs' => $tookMs]);
  } catch (Throwable $e) {
    $tookMs = (int)(microtime(true) * 1000) - $startMs;
    $code = $e->getCode();
    if (!is_int($code) || $code < 400 || $code > 599) $code = 502;
    if (isset($corpRow)) dataset_after_sync($db,$corpId,$segment);
    sync_core_record_run($db, $corpId, $segment, false, $e->getMessage(), 0, $tookMs);
    return array_merge($base, [
      'ok' => false,
      'httpCode' => $code,
      'error' => $e->getMessage(),
      'tookMs' => $tookMs,
    ]);
  }
}
