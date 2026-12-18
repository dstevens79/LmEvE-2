<?php
declare(strict_types=1);

require_once __DIR__ . '/../../_lib/esi-readiness.php';
require_once __DIR__ . '/../../_lib/service-status.php';

header('Cache-Control: no-store');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') api_fail(405, 'Method not allowed');

$config = api_get_esi_config([]);
$dbConfig = api_get_db_config();
$database = api_esi_database_status($dbConfig);
$configured = !empty($config['clientId']) && !empty($config['clientSecret']);
$services = api_eve_service_status();
api_respond([
    'ready' => $configured && $database['schemaReady'],
    'database' => $database['status'],
    'databaseConfigured' => !empty($dbConfig['host']) && !empty($dbConfig['username']) && api_secret_is_real($dbConfig['password']),
    'databaseSchemaReady' => $database['schemaReady'],
    'esiConfigured' => $configured,
    'esi' => $services['esi'],
    'eve' => $services['eve'],
    'players' => $services['players'],
    'checkedAt' => gmdate('c'),
]);
