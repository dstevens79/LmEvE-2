<?php
// Browser-bound app session helpers for LMeve auth.
// This is the application session (admin or ESI identity), separate from EVE tokens.

declare(strict_types=1);

require_once __DIR__ . '/role-config-lib.php';

const LMEVE_SESSION_NAME = 'LMEVESESSID';
const LMEVE_SESSION_USER_KEY = 'lmeve_user';
const LMEVE_SESSION_OAUTH_KEY = 'lmeve_oauth';
const LMEVE_SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

/**
 * Start a secure PHP session once per request.
 */
function api_session_start(): void {
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }

    // Prefer the host the browser actually used. Private/LAN HTTP must NOT get
    // Secure cookies or login appears broken on local IP while public HTTPS works.
    $host = (string)($_SERVER['HTTP_HOST'] ?? $_SERVER['SERVER_NAME'] ?? '');
    $hostNoPort = strtolower(preg_replace('/:\d+$/', '', $host) ?? $host);
    $isLoopback = in_array($hostNoPort, ['localhost', '127.0.0.1', '::1'], true)
            || strpos($hostNoPort, '127.') === 0;
    $isPrivateLan = (bool)preg_match(
        '/^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/',
        $hostNoPort
    );

    $httpsDirect = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (isset($_SERVER['SERVER_PORT']) && (int)$_SERVER['SERVER_PORT'] === 443);
    $httpsForwarded = isset($_SERVER['HTTP_X_FORWARDED_PROTO'])
        && strtolower((string)$_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https';

    // Only trust forwarded proto for non-LAN hosts (public reverse proxy).
    $secure = $isLoopback || $isPrivateLan
        ? $httpsDirect
        : ($httpsDirect || $httpsForwarded);

    // Allow same-origin SPA + PHP API cookie auth.
    if (PHP_VERSION_ID >= 70300) {
        session_set_cookie_params([
            'lifetime' => 0,
            'path' => '/',
            'secure' => $secure,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    } else {
        session_set_cookie_params(0, '/; samesite=Lax', '', $secure, true);
    }

    session_name(LMEVE_SESSION_NAME);
    // Debian/Ubuntu clean the shared PHP directory on their own 24-minute
    // schedule. Keep LMeve sessions in private storage with the app lifetime.
    ini_set('session.use_strict_mode', '1');
    ini_set('session.gc_maxlifetime', (string)LMEVE_SESSION_TTL_SECONDS);
    if (session_module_name() === 'files') {
        $storage = api_storage_dir();
        if (!$storage) throw new RuntimeException('Session storage unavailable');
        $dir = $storage . '/sessions';
        if (!is_dir($dir) && !@mkdir($dir, 0700) && !is_dir($dir)) {
            throw new RuntimeException('Could not initialize session storage');
        }
        session_save_path($dir);
        ini_set('session.gc_probability', '1');
        ini_set('session.gc_divisor', '100');
    }
    if (!session_start()) throw new RuntimeException('Session storage unavailable');
    header('Cache-Control: no-store');
}

/**
 * Normalize role aliases to the site role set.
 */
function api_normalize_role($role): string {
    $raw = strtolower(trim((string)$role));
    $raw = preg_replace('/[\s-]+/', '_', $raw) ?? $raw;
    if ($raw === '') {
        return 'corp_member';
    }

    $aliases = [
        'super_admin' => 'super_admin',
        'superadmin' => 'super_admin',
        'admin' => 'super_admin',
        'administrator' => 'super_admin',
        'root' => 'super_admin',
        'system_admin' => 'super_admin',
        'site_admin' => 'super_admin',
        'corp_admin' => 'corp_admin',
        'corporation_admin' => 'corp_admin',
        'corpadmin' => 'corp_admin',
        'corp_director' => 'corp_director',
        'director' => 'corp_director',
        'corp_manager' => 'corp_manager',
        'manager' => 'corp_manager',
        'corp_member' => 'corp_member',
        'member' => 'corp_member',
        'user' => 'corp_member',
        'guest' => 'guest',
        'public' => 'guest',
    ];

    if (isset($aliases[$raw])) {
        return $aliases[$raw];
    }

    // Custom, data-defined role keys (from role_definitions) must pass through verbatim.
    // Unknown garbage still collapses to corp_member rather than leaking a fake capability set.
    require_once __DIR__ . '/role-config-lib.php';
    if (preg_match('/^[a-z0-9_\-]{2,64}$/', $raw)) {
        return $raw;
    }

    return 'corp_member';
}

/**
 * True when this identity is a local/offline maintenance admin (or super_admin).
 *
 * @param array<string, mixed> $user
 */
function api_is_site_admin(array $user): bool {
    if (isset($user['is_active']) && !(int)$user['is_active']) {
        return false;
    }

    $role = api_normalize_role($user['role'] ?? '');
    if ($role === 'super_admin') {
        return true;
    }
    return ($user['id'] ?? '') === 'bootstrap-admin';
}

/**
 * Apply canonical capability flags onto a public session user payload.
 *
 * @param array<string, mixed> $user
 * @return array<string, mixed>
 */
function api_finalize_public_user(array $user): array {
    $authMethod = (string)($user['auth_method'] ?? 'manual');
    if ($authMethod !== 'esi' && $authMethod !== 'manual') {
        $authMethod = 'manual';
    }
    $user['auth_method'] = $authMethod;

    $role = api_normalize_role($user['role'] ?? 'corp_member');
    $isSiteAdmin = api_is_site_admin(array_merge($user, ['role' => $role]));
    if ($isSiteAdmin) {
        $role = 'super_admin';
    }
    $user['role'] = $role;
    $user['is_admin'] = ($role === 'super_admin' || $isSiteAdmin) ? 1 : 0;

    $id = $user['id'] ?? null;
        $idLower = is_string($id) ? strtolower($id) : '';
        $isBootstrap = !empty($user['bootstrap'])
            || $idLower === 'bootstrap-admin'
            || (is_string($id) && strpos($idLower, 'bootstrap') === 0);
        $user['bootstrap'] = $isBootstrap ? 1 : 0;

    if ($authMethod === 'manual' && empty($user['character_name'])) {
        $user['character_name'] = $user['username'] ?: 'Local Administrator';
    }

    if (!isset($user['is_active'])) {
        $user['is_active'] = 1;
    } else {
        $user['is_active'] = (int)(bool)$user['is_active'];
    }

    if (!isset($user['has_tokens'])) {
        $user['has_tokens'] = 0;
    } else {
        $user['has_tokens'] = (int)(bool)$user['has_tokens'];
    }

    if (!isset($user['scopes']) || !is_array($user['scopes'])) {
        $user['scopes'] = [];
    }

    return $user;
}

/**
 * Build a public user payload safe to return to the browser (no secrets/tokens).
 *
 * @param array<string, mixed> $row
 * @return array<string, mixed>
 */
function api_public_user_from_row(array $row): array {
    $authMethod = (string)($row['auth_method'] ?? 'manual');
    if ($authMethod !== 'esi' && $authMethod !== 'manual') {
        $authMethod = 'manual';
    }

    $scopesRaw = $row['scopes'] ?? '';
    $scopes = [];
    if (is_array($scopesRaw)) {
        $scopes = array_values(array_filter(array_map('strval', $scopesRaw)));
    } elseif (is_string($scopesRaw) && $scopesRaw !== '') {
        $scopes = preg_split('/\s+/', trim($scopesRaw)) ?: [];
    }

    $hasTokens = !empty($row['access_token']) || !empty($row['refresh_token']) || !empty($row['has_tokens']);

    // Expose token expiry metadata only — never raw tokens.
    $tokenExpiry = $row['token_expiry'] ?? ($row['tokenExpiry'] ?? null);
    if (is_string($tokenExpiry) && $tokenExpiry !== '' && strpos($tokenExpiry, 'T') === false) {
        // Normalize MySQL DATETIME to ISO-ish UTC for the browser.
        try {
            $tokenExpiry = (new DateTimeImmutable($tokenExpiry))->format('c');
        } catch (Throwable $e) {
            // keep original
        }
    }

    // Preserve string bootstrap ids; only cast numeric DB ids.
    $rawId = $row['id'] ?? null;
    $publicId = null;
    if (is_string($rawId) && $rawId !== '' && !is_numeric($rawId)) {
        $publicId = $rawId;
    } elseif ($rawId !== null && $rawId !== '') {
        $publicId = (int)$rawId;
    }

    $public = [
        'id' => $publicId,
        'username' => $row['username'] ?? null,
        'role' => $row['role'] ?? 'corp_member',
        'auth_method' => $authMethod,
        'character_id' => isset($row['character_id']) && $row['character_id'] !== null && $row['character_id'] !== ''
            ? (int)$row['character_id'] : null,
        'character_name' => $row['character_name'] ?? null,
        'corporation_id' => isset($row['corporation_id']) && $row['corporation_id'] !== null && $row['corporation_id'] !== ''
            ? (int)$row['corporation_id'] : null,
        'corporation_name' => $row['corporation_name'] ?? null,
        'alliance_id' => isset($row['alliance_id']) && $row['alliance_id'] !== null && $row['alliance_id'] !== ''
            ? (int)$row['alliance_id'] : null,
        'alliance_name' => $row['alliance_name'] ?? null,
        'scopes' => $scopes,
        'last_login' => $row['last_login'] ?? null,
        'session_expiry' => $row['session_expiry'] ?? null,
        'token_expiry' => $tokenExpiry,
        'is_active' => isset($row['is_active']) ? (int)$row['is_active'] : 1,
        'has_tokens' => $hasTokens ? 1 : 0,
        'bootstrap' => !empty($row['bootstrap']) ? 1 : 0,
        'is_admin' => !empty($row['is_admin']) || !empty($row['isAdmin']) ? 1 : 0,
    ];

    return api_finalize_public_user($public);
}

function api_apply_session_permissions(mysqli $db, array &$public): void {
    $corp = (int)($public['corporation_id'] ?? 0);
    if (!$corp) return;
    $mapped = api_normalize_role($public['eve_mapped_role'] ?? 'corp_member');
    if ($public['role'] === 'corp_member' && $mapped !== 'super_admin') {
        $public['role'] = $mapped;
    }
    role_config_attach_permissions($db, $corp, $public['role'], $public);
}

/**
 * Establish browser session and return the finalized public user payload (with expiry).
 * Callers must use the returned array in API responses — the input is not by-ref.
 *
 * @param array<string, mixed> $publicUser
 * @return array<string, mixed>
 */
function api_session_establish(array $publicUser): array {
    api_session_start();

    // Prevent session fixation after privilege change.
    if (!session_regenerate_id(true)) throw new RuntimeException('Could not rotate session');
    unset($_SESSION[LMEVE_SESSION_OAUTH_KEY]);

    $publicUser = api_finalize_public_user($publicUser);
    $expiresAt = time() + LMEVE_SESSION_TTL_SECONDS;
    $publicUser['session_expiry'] = gmdate('c', $expiresAt);
    $publicUser['session_established_at'] = gmdate('c');

    $_SESSION['account_checked_at'] = time();
    $_SESSION[LMEVE_SESSION_USER_KEY] = $publicUser;
    $_SESSION['lmeve_session_expires_at'] = $expiresAt;

    return $publicUser;
}

/**
 * Get the current session user, or null if missing/expired.
 */
function api_session_user(): ?array {
    api_session_start();

    $expiresAt = isset($_SESSION['lmeve_session_expires_at']) ? (int)$_SESSION['lmeve_session_expires_at'] : 0;
    if ($expiresAt > 0 && time() > $expiresAt) {
        api_session_clear(false);
        return null;
    }

    $user = $_SESSION[LMEVE_SESSION_USER_KEY] ?? null;
    return is_array($user) ? $user : null;
}

// Always recheck on full page loads. Long-running tabs also pick up
// disabled accounts and changed site roles during normal API activity.
function api_checked_session_user(bool $force = false): ?array {
  $sessionUser = api_session_user();
  if (!$sessionUser || !empty($sessionUser['bootstrap'])) return $sessionUser;
  if (!$force && (int)($_SESSION['account_checked_at'] ?? 0) > time() - 60) return $sessionUser;
  $db = api_connect([]);
  $cfg = api_get_db_config([]);
  api_select_db($db, (string)($cfg['database'] ?? 'lmeve2'));
  $id = (int)$sessionUser['id'];
  $stmt = $db->prepare('SELECT id, username, role, auth_method, character_id, character_name,
    corporation_id, corporation_name, alliance_id, alliance_name, scopes, last_login, is_active,
    (refresh_token IS NOT NULL) AS has_tokens, token_expiry FROM users WHERE id=? LIMIT 1');
  if (!$stmt) throw new RuntimeException('Account lookup unavailable');
  $stmt->bind_param('i', $id);
  if (!$stmt->execute()) throw new RuntimeException('Account lookup failed');
  $row = $stmt->get_result()->fetch_assoc();
  $stmt->close();
  if (!$row || !(int)$row['is_active'] ||
      (int)$row['character_id'] !== (int)($sessionUser['character_id'] ?? 0)) {
    api_session_clear(true);
    $db->close();
    return null;
  }

  $public = api_public_user_from_row($row);
  $public['auth_method'] = $sessionUser['auth_method'];
  $public['session_expiry'] = $sessionUser['session_expiry'];
  if ($public['corporation_id'] === ($sessionUser['corporation_id'] ?? null)) {
    foreach (['eve_role_groups','corp_home_station_id','eve_is_ceo','eve_mapped_role'] as $key) {
      if (isset($sessionUser[$key])) $public[$key] = $sessionUser[$key];
    }
  } else {
    // Another login changed corporation. Require fresh EVE proof for corp access.
    $public['corporation_id'] = $public['corporation_name'] = null;
    $public['alliance_id'] = $public['alliance_name'] = null;
  }
  api_apply_session_permissions($db, $public);
  $_SESSION[LMEVE_SESSION_USER_KEY] = $public;
  $_SESSION['account_checked_at'] = time();
  $db->close();
  return $public;
}

/**
 * Clear auth session data. Optionally destroy the whole PHP session.
 */
function api_session_clear(bool $destroy = true): void {
    api_session_start();

    unset($_SESSION[LMEVE_SESSION_USER_KEY], $_SESSION['lmeve_session_expires_at'], $_SESSION[LMEVE_SESSION_OAUTH_KEY]);

    if (!$destroy) {
        return;
    }

    if (session_status() === PHP_SESSION_ACTIVE) {
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            setcookie(session_name(), '', time() - 42000, $params['path'] ?? '/', $params['domain'] ?? '', !empty($params['secure']), !empty($params['httponly']));
        }
        @session_destroy();
    }
}

// One pending request per browser. A newer start cancels any earlier tab.
// Only the random nonce leaves the server. PHP locks serialize consumption.
function api_oauth_issue_state(array $meta): string {
    api_session_start();
    $state = bin2hex(random_bytes(32));
    $_SESSION[LMEVE_SESSION_OAUTH_KEY] = [
        'hash' => hash('sha256', $state), 'expires' => time() + 900,
        'meta' => $meta, 'processing' => false,
    ];
    return $state;
}

function api_oauth_verify_state(string $state, bool $processing = false): ?array {
    api_session_start();
    $request = $_SESSION[LMEVE_SESSION_OAUTH_KEY] ?? null;
    if (!is_array($request) || !isset($request['hash'], $request['expires'], $request['meta'])
        || $request['expires'] <= time() || $processing !== ($request['processing'] ?? null)
        || !hash_equals($request['hash'], hash('sha256', $state))) return null;
    return $request['meta'];
}

function api_oauth_consume_state(string $state): ?array {
    $meta = api_oauth_verify_state($state);
    if ($meta !== null) $_SESSION[LMEVE_SESSION_OAUTH_KEY]['processing'] = true;
    return $meta;
}

/**
 * Best-effort update of users.session_expiry / last_login after auth.
 */
function api_touch_user_session(mysqli $db, int $userId): void {
    if ($userId <= 0) return;
    $expiry = (new DateTimeImmutable('+' . LMEVE_SESSION_TTL_SECONDS . ' seconds'))->format('Y-m-d H:i:s');
    $stmt = @$db->prepare('UPDATE users SET last_login=NOW(), session_expiry=?, updated_date=NOW() WHERE id=?');
    if (!$stmt) return;
    $stmt->bind_param('si', $expiry, $userId);
    @$stmt->execute();
    $stmt->close();
}
