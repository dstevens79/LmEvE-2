<?php
declare(strict_types=1);
require_once __DIR__ . '/../_lib/corporation-scope.php';
require_once __DIR__ . '/../_lib/report-month.php';
require_once __DIR__ . '/../_lib/industry-report.php';
header('Cache-Control: private, no-store');
$user = api_require_auth();
session_write_close();
$payload = api_read_json();
$corp = api_page_corporation_id($user, (int)($payload['corporationId'] ?? 0));
$db = api_connect([]);
api_select_db($db, api_get_db_config()['database']);
api_require_managed_page_corporation($db, $corp);
if (api_wallet_division_filter($user,'division',true) !== '' &&
    empty($user['role_permissions']['canViewFinancials']) && empty($user['role_permissions']['canManageIncome'])) {
    api_fail(403, 'Corporation financial access required');
}
[$month,$start,$end,$first] = report_period($payload);
try {
    $jobs = report_rows($db, "SELECT j.job_id,j.installer_id,j.activity_id,j.product_type_id,j.blueprint_type_id,
        j.completed_runs,j.runs,j.duration,j.cost,COALESCE(j.completed_date,j.end_date) delivered,
        m.character_name,b.units_per_run,b.unit_price,b.materials_per_run,b.hourly_rate,b.multiplier
        FROM industry_jobs j
        LEFT JOIN members m ON m.corporation_id=j.corporation_id AND m.character_id=j.installer_id
        LEFT JOIN industry_job_basis b ON b.corporation_id=j.corporation_id AND b.job_id=j.job_id
        WHERE j.corporation_id=$corp AND j.status='delivered' AND COALESCE(j.completed_date,j.end_date)<'$end'
        ORDER BY delivered,j.job_id");
    // A buy, unrelated wallet credit or closed order is never a sale.
    $sales = report_rows($db,"SELECT transaction_id,date,type_id,division,quantity,unit_price
        FROM wallet_transactions WHERE corporation_id=$corp AND is_buy=0 AND is_personal=0 AND quantity>0
        AND division BETWEEN 1 AND 7 AND date<'$end' ORDER BY date,transaction_id");
    $basis = report_rows($db,"SELECT MIN(captured_at) captured FROM industry_job_basis WHERE corporation_id=$corp")[0];
    $coverage = report_rows($db,"SELECT MIN(date) oldest FROM wallet_journal WHERE corporation_id=$corp")[0];
    $range=$payload['range']??null;
    $report=industry_report($jobs,$sales,$month,$first,$range);
    if ($range) {
        $summary=industry_report($jobs,$sales,$month,$first,$range,true);
        $summary['totals']=end($summary['trend']);
        $summary['trend']=$report['trend'];
        $report=$summary;
    }
    api_respond(['ok'=>true,'month'=>$month,'captured'=>$basis['captured'],'oldest'=>$coverage['oldest']] +
        $report);
} catch (Throwable $e) {
    error_log($e->getMessage());
    api_fail(503, 'Could not calculate income from the saved industry and wallet data.');
}
