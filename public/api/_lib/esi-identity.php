<?php
// Shared ESI identity enrichment + site role derivation for login handoff.
// EVE profile lookups for the server callback.

declare(strict_types=1);

require_once __DIR__ . '/role-config-lib.php';

/**
 * Minimal HTTP GET helper (JSON body).
 * @return array{0: ?string, 1: int, 2: ?string} [body, httpCode, curlError]
 */
function esi_http_get(string $url, array $headers = [], int $timeout = 6): array {
    $ch = curl_init($url);
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 3);
    curl_setopt($ch, CURLOPT_TIMEOUT, $timeout);
    if (count($headers) > 0) {
        curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
    }
    $started = microtime(true);
    $resp = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    $elapsed = microtime(true) - $started;
    if ($elapsed >= 1 || $resp === false) {
        $route = preg_replace('~(?<=/)\d+(?=/|$)~', '{id}', (string)parse_url($url, PHP_URL_PATH));
        error_log(sprintf('LMeve ESI identity %s HTTP %d in %.2fs', $route, $code, $elapsed));
    }
    if ($resp === false) {
        return [null, $code > 0 ? $code : 0, $err !== '' ? $err : 'request_failed'];
    }
    return [$resp, $code, null];
}

/**
 * Parse scopes from SSO verify string or array into a list.
 * @param mixed $scopes
 * @return string[]
 */
function esi_parse_scopes($scopes): array {
    if (is_array($scopes)) {
        return array_values(array_filter(array_map('strval', $scopes), static function ($s) { return $s !== ''; }));
    }
    if (!is_string($scopes) || trim($scopes) === '') {
        return [];
    }
    return preg_split('/\s+/', trim($scopes)) ?: [];
}

function esi_enrich_character_identity(int $characterId, string $accessToken, array $grantedScopes = [], ?mysqli $db = null, bool $registration = false): array {
    $out = [
        'corporation_id' => 0,
        'corporation_name' => null,
        'corporation_ticker' => null,
        'alliance_id' => null,
        'alliance_name' => null,
        'ceo_id' => null,
        'member_count' => null,
        'eve_roles' => [],
        'eve_role_groups' => [],
        'corp_home_station_id' => 0,
        'titles' => [],
        'db_mapped_role' => null,
    ];

    $ua = ['User-Agent: LMeve-2'];
    $auth = array_merge($ua, ['Authorization: Bearer ' . $accessToken]);

    // 1) Character public profile → corporation_id (+ alliance sometimes absent here)
    $charUrl = "https://esi.evetech.net/latest/characters/{$characterId}/?datasource=tranquility";
    list($cbody, $ccode) = esi_http_get($charUrl, $ua);
    if ($cbody !== null && $ccode >= 200 && $ccode < 300) {
        $char = json_decode($cbody, true);
        if (is_array($char)) {
            $out['corporation_id'] = (int)($char['corporation_id'] ?? 0);
            if (!empty($char['alliance_id'])) {
                $out['alliance_id'] = (int)$char['alliance_id'];
            }
        }
    }

    $corpId = (int)$out['corporation_id'];
    if ($corpId > 0) {
        // 2) Corporation public profile → name/ticker/ceo/alliance
        $corpUrl = "https://esi.evetech.net/latest/corporations/{$corpId}/?datasource=tranquility";
        list($corpBody, $corpCode) = esi_http_get($corpUrl, $ua);
        if ($corpBody !== null && $corpCode >= 200 && $corpCode < 300) {
            $corp = json_decode($corpBody, true);
            if (is_array($corp)) {
                $out['corporation_name'] = isset($corp['name']) ? (string)$corp['name'] : null;
                $out['corporation_ticker'] = isset($corp['ticker']) ? (string)$corp['ticker'] : null;
                if (!empty($corp['alliance_id'])) {
                    $out['alliance_id'] = (int)$corp['alliance_id'];
                }
                $out['corp_home_station_id'] = (int)($corp['home_station_id'] ?? 0);
                if (!empty($corp['ceo_id'])) {
                    $out['ceo_id'] = (int)$corp['ceo_id'];
                }
                if (isset($corp['member_count'])) {
                    $out['member_count'] = (int)$corp['member_count'];
                }
            }
        }
    }

    // CEO is verified from the public record. Skip optional enrichment
    // during registration, and never borrow last login's membership.
    if ($registration || !$corpId || !$db) return $out;
    $stmt = $db->prepare('SELECT alliance_id, alliance_name FROM corporations WHERE corporation_id=? AND is_active=1');
    if (!$stmt) throw new RuntimeException('Could not check tracked corporation');
    $stmt->bind_param('i', $corpId);
    $stmt->execute();
    $tracked = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$tracked) return $out;
    if ($out['alliance_id'] && (int)$tracked['alliance_id'] === $out['alliance_id']) {
        $out['alliance_name'] = $tracked['alliance_name'];
    }
    if ($out['ceo_id'] === $characterId ||
        !in_array('esi-characters.read_corporation_roles.v1', $grantedScopes, true)) return $out;

    $rolesUrl = "https://esi.evetech.net/latest/characters/{$characterId}/roles/?datasource=tranquility";
    list($rbody, $rcode) = esi_http_get($rolesUrl, $auth, 4);
    if ($rbody !== null && $rcode >= 200 && $rcode < 300) {
        $roles = json_decode($rbody, true);
        if (is_array($roles)) {
            $list = [];
            foreach (['roles', 'roles_at_hq', 'roles_at_base', 'roles_at_other'] as $key) {
                if (!empty($roles[$key]) && is_array($roles[$key])) {
                    $out['eve_role_groups'][$key] = array_values(array_filter($roles[$key], 'is_string'));
                    foreach ($roles[$key] as $role) {
                        $list[] = (string)$role;
                    }
                }
            }
            $out['eve_roles'] = array_values(array_unique($list));
        }
    }

    $rules = role_config_load_mappings($db, $corpId);
    if (in_array('title', array_column($rules, 'kind'), true)) {
        $titlesUrl = "https://esi.evetech.net/latest/characters/{$characterId}/titles/?datasource=tranquility";
        list($tbody, $tcode) = esi_http_get($titlesUrl, $auth, 3);
        if ($tbody !== null && $tcode >= 200 && $tcode < 300) {
            $tdoc = json_decode($tbody, true);
            if (is_array($tdoc)) {
                foreach ($tdoc as $entry) {
                    if (is_array($entry) && !empty($entry['title_name'])) {
                        $out['titles'][] = (string)$entry['title_name'];
                    }
                }
            }
        }
    }

    // An EVE title/role is a session capability within this corporation.
    // Never promote a pilot's persistent site account from EVE data.
    $res = role_config_resolve($db, $corpId, $out['eve_roles'], $out['titles'], $rules);
    if (!empty($res['matched']) && !in_array($res['roleKey'], ['super_admin', 'admin', 'site_admin'], true)) {
        $out['db_mapped_role'] = $res['roleKey'];
    }
    return $out;
}

function esi_seed_corporation_row(mysqli $db, array $identity, ?int $characterId = null, ?string $characterName = null): void {
    $corpId = (int)($identity['corporation_id'] ?? 0);
    if ($corpId <= 0) {
        throw new RuntimeException('Missing corporation ID');
    }

    $name = (string)($identity['corporation_name'] ?? ('Corporation ' . $corpId));
    $ticker = (string)($identity['corporation_ticker'] ?? '????');
    if ($ticker === '') {
        $ticker = '????';
    }

    // mysqli bind_param is awkward with SQL NULL ints — use 0 as "unknown" and
    // only write alliance/ceo when we have real positive IDs.
    $allianceId = isset($identity['alliance_id']) && (int)$identity['alliance_id'] > 0
        ? (int)$identity['alliance_id']
        : 0;
    $allianceName = isset($identity['alliance_name']) && $identity['alliance_name'] !== null && $identity['alliance_name'] !== ''
        ? (string)$identity['alliance_name']
        : '';
    $memberCount = isset($identity['member_count']) && $identity['member_count'] !== null
        ? (int)$identity['member_count']
        : 0;
    $ceoId = isset($identity['ceo_id']) && (int)$identity['ceo_id'] > 0
        ? (int)$identity['ceo_id']
        : ($characterId !== null && $characterId > 0 ? (int)$characterId : 0);
    $ceoName = '';
    if ($ceoId > 0 && $characterId !== null && $ceoId === (int)$characterId && is_string($characterName) && $characterName !== '') {
        $ceoName = $characterName;
    }

    $check = @$db->prepare('SELECT id FROM corporations WHERE corporation_id=? LIMIT 1');
    if (!$check) {
        throw new RuntimeException('Cannot prepare corporation lookup');
    }
    $check->bind_param('i', $corpId);
    if (!$check->execute()) throw new RuntimeException('Cannot look up corporation');
    $res = $check->get_result();
    $exists = $res && $res->fetch_assoc();
    $check->close();

    if ($exists) {
        // Refresh public metadata only; never touch secrets/scopes.
        $sql = 'UPDATE corporations SET corporation_name=?, ticker=?, last_update=NOW()';
        $types = 'ss';
        $params = [$name, $ticker];

        if ($allianceId > 0) {
            $sql .= ', alliance_id=?';
            $types .= 'i';
            $params[] = $allianceId;
        }
        if ($allianceName !== '') {
            $sql .= ', alliance_name=?';
            $types .= 's';
            $params[] = $allianceName;
        }
        if ($memberCount > 0) {
            $sql .= ', member_count=?';
            $types .= 'i';
            $params[] = $memberCount;
        }
        if ($ceoId > 0) {
            $sql .= ', ceo_id=?';
            $types .= 'i';
            $params[] = $ceoId;
        }
        if ($ceoName !== '') {
            $sql .= ', ceo_name=?';
            $types .= 's';
            $params[] = $ceoName;
        }
        $sql .= ' WHERE corporation_id=?';
        $types .= 'i';
        $params[] = $corpId;

        $upd = @$db->prepare($sql);
        if (!$upd) throw new RuntimeException('Cannot prepare corporation update');
        $upd->bind_param($types, ...$params);
        if (!$upd->execute()) throw new RuntimeException('Cannot save corporation');
        $upd->close();
        return;
    }

    $ins = @$db->prepare(
        'INSERT INTO corporations (
            corporation_id, corporation_name, ticker, alliance_id, alliance_name,
            member_count, ceo_id, ceo_name, is_active, registration_date
         ) VALUES (?,?,?,?,?,?,?,?,1,NOW())'
    );
    if (!$ins) throw new RuntimeException('Cannot prepare corporation insert');
    // Store 0/'' when unknown; app treats non-positive as empty.
    $ins->bind_param(
        'issisiis',
        $corpId,
        $name,
        $ticker,
        $allianceId,
        $allianceName,
        $memberCount,
        $ceoId,
        $ceoName
    );
    if (!$ins->execute()) throw new RuntimeException('Cannot create corporation');
    $ins->close();
}
