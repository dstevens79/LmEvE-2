<?php
require_once __DIR__.'/../_lib/locations.php';
require_once __DIR__ . '/../_lib/common.php';
require_once __DIR__ . '/../_lib/corporation-scope.php';
require_once __DIR__ . '/../_lib/report-month.php';
header('Cache-Control: private, no-store');
$user = api_require_auth();
session_write_close();
$payload = api_read_json();
$corp = api_page_corporation_id($user, (int)($payload['corporationId'] ?? 0));
$mysqli = api_connect($payload);
$dbCfg = api_get_db_config($payload);
api_select_db($mysqli, (string)($dbCfg['database'] ?? 'lmeve2'));
api_require_managed_page_corporation($mysqli, $corp);
[$month,$start,$end,$first] = report_period($payload);
$scope = api_wallet_division_filter($user, 'division', true);
$division = (int)($payload['division'] ?? 0);
if ($division < 0 || $division > 7) api_fail(400, 'Invalid division');
if ($division) $scope .= " AND division=$division";
$where = "corporation_id=$corp AND division BETWEEN 1 AND 7 $scope AND date<'$end'";
try {
    $journal = report_rows($mysqli, "SELECT ref_id,division,date,ref_type,amount,balance,description,reason,
        first_party_id,second_party_id,
        (SELECT m.character_name FROM members m WHERE m.corporation_id=$corp AND m.character_id=j.first_party_id LIMIT 1) first_name,
        (SELECT m.character_name FROM members m WHERE m.corporation_id=$corp AND m.character_id=j.second_party_id LIMIT 1) second_name
        FROM wallet_journal j WHERE $where AND date>='$start' ORDER BY date DESC,ref_id DESC");
    $trades = report_rows($mysqli, "SELECT * FROM wallet_transactions
        WHERE $where AND date>='$start' AND is_personal=0 ORDER BY date DESC,transaction_id DESC");
    location_labels($mysqli,$corp,$trades);
    // The journal includes market cash movements. Never add trades a second time.
    $fmt=['1d'=>'%Y-%m-%d %H','1w'=>'%Y-%m-%d'][$payload['range']??'']??'%Y-%m';
    $trend = report_rows($mysqli, "SELECT DATE_FORMAT(date,'$fmt') AS month,division,COUNT(*) entries,
        SUM(GREATEST(0,amount)) incoming,SUM(GREATEST(0,-amount)) outgoing
        FROM wallet_journal WHERE $where AND date>='$first' GROUP BY 1,2 ORDER BY 1,2");
    $coverage = report_rows($mysqli, "SELECT MIN(date) oldest,MAX(date) newest FROM wallet_journal
        WHERE corporation_id=$corp AND division BETWEEN 1 AND 7 $scope")[0];
    api_respond(['ok'=>true,'month'=>$month,'rows'=>$trades,'journal'=>$journal,'trend'=>$trend,
        'historyAllowed'=>strpos($scope,'1=0')===false,'coverage'=>$coverage]);
} catch (Throwable $e) {
    error_log($e->getMessage());
    api_fail(503,'Wallet history could not be read. Check the wallet sync.');
}
