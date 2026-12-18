<?php
require_once __DIR__ . '/common.php';
require_once __DIR__ . '/session.php';

function api_require_site_admin(): array {
    $user = api_require_auth();
    if (!api_is_site_admin($user)) api_fail(403, 'Site administrator privileges required');
    return $user;
}

function api_page_corporation_id(array $user, int $requestedId = 0): int {
    $memberOf = (int)($user['corporation_id'] ?? 0);
    $corpId = $requestedId > 0 ? $requestedId : $memberOf;
    if (($user['auth_method'] ?? '') === 'esi' && $requestedId > 0 && $requestedId !== $memberOf) {
        api_fail(403, 'Corporation access denied');
    }
    if ($corpId > 0) api_require_corporation_access($user, $corpId);
    return $corpId;
}

function api_require_managed_page_corporation(mysqli $db, int $corpId): void {
    if ($corpId <= 0) api_respond(['ok' => true, 'rows' => [], 'rowCount' => 0]);
    $stmt = $db->prepare('SELECT 1 FROM corporations WHERE corporation_id=? AND is_active=1');
    if (!$stmt) api_fail(500, 'Unable to resolve managed corporation');
    $stmt->bind_param('i', $corpId);
    if (!$stmt->execute()) api_fail(500, 'Unable to resolve managed corporation');
    $managed = (bool)$stmt->get_result()->fetch_row();
    $stmt->close();
    if (!$managed) api_respond(['ok' => true, 'rows' => [], 'rowCount' => 0]);
}


function api_eve_global_roles(array $user): array {
    return array_map('strtolower', $user['eve_role_groups']['roles'] ?? []);
}

function api_is_eve_director(array $user): bool {
    return !empty($user['eve_is_ceo']) || in_array('director', api_eve_global_roles($user), true);
}

function api_wallet_division_filter(array $user, string $column, bool $transactions): string {
    $roles = api_eve_global_roles($user);
    if (api_is_site_admin($user) || api_is_eve_director($user) ||
        array_intersect($roles, ['accountant', 'junioraccountant'])) return '';

    $divisions = [];
    if (!$transactions) {
        for ($i = 1; $i <= 7; $i++) {
            if (in_array('accounttake' . $i, $roles, true) ||
                in_array('accountcanquery' . $i, $roles, true)) $divisions[] = $i;
        }
    }
    return $divisions ? ' AND ' . $column . ' IN (' . implode(',', $divisions) . ')' : ' AND 1=0';
}

function api_hangar_filter(array $user): string {
    if (api_is_site_admin($user) || api_is_eve_director($user)) return '';

    // HQ is the only office location we can identify from the pilot's verified profile.
    // Base and other-office grants are withheld until a trusted base and office mapping exists.
    $station = (int)($user['corp_home_station_id'] ?? 0);
    if ($station <= 0) return ' AND 1=0';
    $roles = array_map('strtolower', $user['eve_role_groups']['roles_at_hq'] ?? []);
    $flags = [];
    for ($i = 1; $i <= 7; $i++) {
        if (in_array('hangarquery' . $i, $roles, true) || in_array('hangartake' . $i, $roles, true)) {
            $flags[] = "'CorpSAG" . $i . "'";
        }
    }
    return $flags ? " AND COALESCE(office.location_id,a.location_id)=$station AND a.location_flag IN (" . implode(',', $flags) . ')' : ' AND 1=0';
}

function api_can_manage_manufacturing(array $user): bool {
    if (api_is_site_admin($user) || api_is_eve_director($user) ||
        in_array('factorymanager', api_eve_global_roles($user), true)) return true;
    if (isset($user['role_permissions']['canManageManufacturing'])) {
        return (bool)$user['role_permissions']['canManageManufacturing'];
    }
    return in_array($user['role'] ?? '', ['corp_admin', 'corp_director', 'corp_manager'], true);
}

function api_require_sync_manager(array $user, int $corpId): void {
    if ($corpId <= 0) api_fail(400, 'Corporation required');
    api_page_corporation_id($user, $corpId);
    if (api_is_site_admin($user) || api_is_eve_director($user)) return;
    $canManage = $user['role_permissions']['canManageCorp'] ?? (($user['role'] ?? '') === 'corp_admin');
    if (!$canManage) api_fail(403, 'Corporation management permission required');
}
