<?php
declare(strict_types=1);
require_once __DIR__ . '/../_lib/common.php';

$user = api_require_auth();
session_write_close();
$body = api_read_json();
$kind = $body['kind'] ?? 'universe';
if (!in_array($kind, ['universe', 'characters', 'systems'], true) || !is_array($body['ids'] ?? null)) {
    api_fail(400, 'Provide IDs and a valid name category');
}
$ids = [];
foreach ($body['ids'] as $value) {
    $id = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($id !== false) $ids[$id] = $id;
}
if (count($ids) > 500) api_fail(400, 'Send up to 500 distinct IDs');
if (!$ids) api_respond(['ok' => true, 'names' => (object)[], 'cached' => 0, 'fetched' => 0]);

$db = api_connect([]);
$cfg = api_get_db_config([]);
api_select_db($db, $cfg['database']);
$stmt = $db->prepare('SELECT entity_id, entity_name FROM name_cache WHERE entity_kind=? AND entity_id IN (' .
    implode(',', $ids) . ')');
if (!$stmt) api_fail(500, 'Name cache unavailable');
$stmt->bind_param('s', $kind);
if (!$stmt->execute()) api_fail(500, 'Name cache unavailable');
$names = [];
foreach ($stmt->get_result() as $row) $names[(int)$row['entity_id']] = $row['entity_name'];
$stmt->close();
$cached = count($names);

// A page read never waits on EVE. Static data also knows stations
// that the universe names endpoint rejects. Keep this list server-owned.
$sources = [
    'universe' => [
        ['staStations','stationID','stationName'],
        ['mapSolarSystems','solarSystemID','solarSystemName'],
        ['mapRegions','regionID','regionName'],
        ['mapConstellations','constellationID','constellationName'],
    ],
    'systems' => [['mapSolarSystems','solarSystemID','solarSystemName']],
    'characters' => [],
];
foreach ($sources[$kind] as [$table,$key,$label]) {
    $missing = array_diff_key($ids, $names);
    if (!$missing) break;
    $rows = @$db->query("SELECT $key AS id,$label AS name FROM EveStaticData.$table WHERE $key IN (" .
        implode(',', $missing) . ')');
    if ($rows) foreach ($rows as $row) {
        if (!empty($row['name'])) $names[(int)$row['id']] = $row['name'];
    }
}
$corpId = (int)($user['corporation_id'] ?? 0);
if ($kind === 'characters' && $corpId > 0) {
    $rows = $db->query("SELECT m.character_id,m.character_name FROM members m
        JOIN corporations c ON c.corporation_id=m.corporation_id AND c.is_active=1
        WHERE m.corporation_id=$corpId AND m.character_id IN (" . implode(',', $ids) . ')');
    if ($rows) foreach ($rows as $row) $names[(int)$row['character_id']] = $row['character_name'];
}
api_respond(['ok'=>true, 'names'=>(object)$names, 'cached'=>$cached, 'fetched'=>0]);
