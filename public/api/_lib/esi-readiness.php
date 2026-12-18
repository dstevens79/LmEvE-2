<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

function api_esi_database_status(array $config): array {
    $status = ['status' => 'offline', 'schemaReady' => false];
    if (empty($config['host']) || empty($config['username']) || empty($config['database'])) {
        return $status;
    }
    mysqli_report(MYSQLI_REPORT_OFF);
    $db = mysqli_init();
    if (!$db) return $status;
    $db->options(MYSQLI_OPT_CONNECT_TIMEOUT, 2);
    if (defined('MYSQLI_OPT_READ_TIMEOUT')) $db->options(MYSQLI_OPT_READ_TIMEOUT, 2);

    if (!@$db->real_connect($config['host'], $config['username'], $config['password'],
        $config['database'], (int)$config['port'])) {
        return $status;
    }

    try {
        return ['status' => 'online',
                'schemaReady' => (bool)@$db->query('SELECT id, character_id, auth_method, eve_owner_hash, scopes, refresh_token, token_expiry FROM users LIMIT 0')];
    } finally {
        $db->close();
    }
}

function api_esi_database_ready(array $config): bool {
    return api_esi_database_status($config)['schemaReady'];
}
