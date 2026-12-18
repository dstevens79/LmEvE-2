<?php
declare(strict_types=1);

require_once __DIR__ . '/../_lib/corporation-scope.php';
require_once __DIR__ . '/../_lib/bootstrap-auth.php';
require_once __DIR__ . '/../_lib/role-config-lib.php';

$issuer = api_require_site_admin();
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if (!in_array($method, ['GET', 'POST'], true)) api_fail(405, 'Method not allowed');

$db = api_connect([]);
$cfg = api_get_db_config([]);
api_select_db($db, (string)$cfg['database']);
role_config_seed_defaults($db);

if ($method === 'GET') {
    $result = $db->query(
        'SELECT u.id, u.username, u.role, u.is_active, e.issued_by, e.reason, e.issued_at,
                e.linked_character_id, e.linked_at, u.character_name
         FROM external_pilot_accounts e JOIN users u ON u.id=e.user_id
         ORDER BY e.issued_at DESC, u.id DESC'
    );
    if (!$result) api_fail(500, 'Unable to list external pilot accounts');
    $roles = $db->query('SELECT `key`, name FROM role_definitions WHERE corporation_id IS NULL ORDER BY name');
    if (!$roles) api_fail(500, 'Unable to list site roles');
    api_respond(['ok' => true, 'accounts' => $result->fetch_all(MYSQLI_ASSOC),
                 'roles' => $roles->fetch_all(MYSQLI_ASSOC)]);
}

$body = api_read_json();
$username = trim((string)($body['username'] ?? ''));
$password = (string)($body['password'] ?? '');
$reason = trim((string)($body['reason'] ?? ''));
$role = (string)($body['role'] ?? 'guest');
if (!preg_match('/^[A-Za-z0-9_.-]{3,64}$/D', $username)) {
    api_fail(400, 'Use 3–64 letters, numbers, periods, underscores, or dashes for the username');
}
if (strlen($password) < 12 || strlen($password) > 72 || strpos($password, chr(0)) !== false) {
    api_fail(400, 'Use a temporary password of 12–72 bytes');
}
if ($reason === '' || strlen($reason) > 1000) api_fail(400, 'Enter an invitation reason of up to 1000 bytes');
if (in_array(strtolower($username), ['admin', 'administrator', 'root'], true) || bootstrap_find_user($username)) {
    api_fail(409, 'That username is reserved or already exists');
}
$roleCheck = $db->prepare('SELECT 1 FROM role_definitions WHERE `key`=? AND corporation_id IS NULL LIMIT 1');
if (!$roleCheck) api_fail(500, 'Unable to check the site role');
$roleCheck->bind_param('s', $role);
if (!$roleCheck->execute()) api_fail(500, 'Unable to check the site role');
$hasRole = (bool)$roleCheck->get_result()->fetch_row();
$roleCheck->close();
if (!$hasRole) api_fail(400, 'Select an existing site role');

$hash = password_hash($password, PASSWORD_BCRYPT);
$issuedBy = (string)($issuer['id'] ?? '');
if (!$hash || $issuedBy === '' || !$db->begin_transaction()) api_fail(500, 'Unable to create the account');

try {
    $account = $db->prepare("INSERT INTO users (username,password,auth_method,role,corporation_id)
                            VALUES (?,?,'manual',?,NULL)");
    if (!$account) throw new RuntimeException('Could not prepare account creation');
    $account->bind_param('sss', $username, $hash, $role);
    if (!$account->execute()) {
        if ($account->errno === 1062) {
            $db->rollback();
            api_fail(409, 'That username already exists');
        }
        throw new RuntimeException('Could not create account');
    }
    $id = (int)$account->insert_id;
    $account->close();
    $record = $db->prepare('INSERT INTO external_pilot_accounts (user_id,issued_by,reason) VALUES (?,?,?)');
    if (!$record) throw new RuntimeException('Could not prepare issuance record');
    $record->bind_param('iss', $id, $issuedBy, $reason);
    if (!$record->execute()) throw new RuntimeException('Could not save issuance record');
    $record->close();
    if (!$db->commit()) throw new RuntimeException('Could not commit account creation');
    api_respond(['ok' => true, 'userId' => $id], 201);
} catch (Throwable $error) {
    $db->rollback();
    error_log('LMeve external account issuance: ' . $error->getMessage());
    api_fail(500, 'Unable to create the external pilot account');
}
