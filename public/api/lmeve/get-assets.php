<?php
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/corporation-scope.php';
$user = api_require_auth();
session_write_close();
$payload = api_read_json();
$owner = api_page_corporation_id($user, (int)($payload['ownerId'] ?? 0));
$mysqli = api_connect($payload);
$dbCfg = api_get_db_config($payload);
api_select_db($mysqli, (string)($dbCfg['database'] ?? 'lmeve2'));
api_require_managed_page_corporation($mysqli, $owner);
$limit = api_limit($payload, 200, 5000);
$hangars = api_hangar_filter($user);
$after = max(0, (int)($payload['afterItemId'] ?? 0));
if (isset($payload['hangarDivision'])) {
    $division = filter_var($payload['hangarDivision'], FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 7]]);
    if ($division === false) api_fail(400, 'Invalid hangar division');
    $hangars .= " AND a.location_flag='CorpSAG$division'";
}
$sql = "SELECT a.*, COALESCE(price.average_price,price.adjusted_price) AS unit_value, division.hangar_name, label.custom_name, COALESCE(office.location_id,a.location_id) AS location_id, COALESCE(NULLIF(structure.name,''),site.location_name) AS structure_name, office.item_id IS NOT NULL AS corporation_office, container.type_id AS location_asset_type_id
        FROM assets a LEFT JOIN assets office ON office.corporation_id=a.corporation_id
          AND office.item_id=a.location_id AND office.location_flag='OfficeFolder'
        LEFT JOIN market_prices price ON price.type_id=a.type_id
        LEFT JOIN corporation_divisions division ON division.corporation_id=a.corporation_id
          AND a.location_flag=CONCAT('CorpSAG',division.division_id)
        LEFT JOIN assets container ON container.corporation_id=a.corporation_id
          AND container.item_id=a.location_id AND office.item_id IS NULL
        LEFT JOIN corporation_asset_names label ON label.corporation_id=a.corporation_id AND label.item_id=a.item_id
        LEFT JOIN corporation_location_names site ON site.corporation_id=a.corporation_id
          AND site.location_id=COALESCE(office.location_id,a.location_id)
        LEFT JOIN structures structure ON structure.corporation_id=a.corporation_id
          AND structure.structure_id=COALESCE(office.location_id,a.location_id)
        WHERE a.corporation_id=$owner AND COALESCE(a.location_flag,'')<>'OfficeFolder'$hangars AND a.item_id>$after ORDER BY a.item_id LIMIT $limit";
if (!empty($payload['summary'])) {
    $summary = $mysqli->query("SELECT COUNT(*) AS total, SUM(COALESCE(price.average_price,price.adjusted_price,0)*a.quantity) AS estimated
        FROM assets a LEFT JOIN assets office ON office.corporation_id=a.corporation_id
          AND office.item_id=a.location_id AND office.location_flag='OfficeFolder'
        LEFT JOIN market_prices price ON price.type_id=a.type_id
        WHERE a.corporation_id=$owner AND COALESCE(a.location_flag,'')<>'OfficeFolder'$hangars");
    if (!$summary) api_fail(500, 'Could not load asset totals');
    api_respond(['ok'=>true,'rows'=>[$summary->fetch_assoc()]]);
}
// The SDE is optional, so retain the asset query when it has not been installed.
$namedSql = str_replace('SELECT a.*,', 'SELECT a.*, itemType.typeName AS item_type_name, itemType.volume AS item_volume, containerType.typeName AS location_asset_type_name,', $sql);
$namedSql = str_replace('        WHERE a.corporation_id=', '        LEFT JOIN EveStaticData.invTypes itemType ON itemType.typeID=a.type_id
        LEFT JOIN EveStaticData.invTypes containerType ON containerType.typeID=container.type_id
        WHERE a.corporation_id=', $namedSql);
$productSql = str_replace('SELECT a.*,', 'SELECT a.*, product.typeName AS product_name,', $namedSql);
$productSql = str_replace('        WHERE a.corporation_id=', '        LEFT JOIN EveStaticData.industryActivityProducts bp ON bp.typeID=a.type_id AND bp.activityID=1
        LEFT JOIN EveStaticData.invTypes product ON product.typeID=bp.productTypeID
        WHERE a.corporation_id=', $productSql);
$res = @$mysqli->query($productSql) ?: @$mysqli->query($namedSql) ?: @$mysqli->query($sql);
if ($res === false) { api_fail(200, 'Query failed', ['error' => $mysqli->error]); }
$rows = [];
while ($row = $res->fetch_assoc()) { $rows[] = $row; }
$res->close();
$mysqli->close();
api_respond(['ok' => true, 'rows' => $rows, 'rowCount' => count($rows)]);
