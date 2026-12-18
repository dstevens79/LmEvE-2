<?php
declare(strict_types=1);
require_once __DIR__.'/../_lib/corporation-scope.php';
require_once __DIR__.'/../_lib/industry-payouts.php';
header('Cache-Control: private, no-store');
$user=api_require_auth();
session_write_close();
if ($_SERVER['REQUEST_METHOD']!=='POST') api_fail(405,'POST required');
$corp=api_page_corporation_id($user);
$pilot=(int)($user['character_id']??0);
if (!$corp || !$pilot || $user['auth_method']!=='esi') api_fail(403,'Sign in with a corporation pilot.');
$db=api_connect([]);
api_select_db($db,api_get_db_config()['database']);
api_require_managed_page_corporation($db,$corp);
$body=api_read_json();
if ((int)($body['corporationId']??0)!==$corp) api_fail(409,'Corporation changed. Reload the page.');
[$month]=report_period(['month'=>$body['month']??'']);
$settings=api_resolve_settings_root(api_load_server_settings()??[])['income']['paymentSettings']??[];
$minimum=max(0,(int)round(($settings['minimumPayout']??0)*100));
$launch=$settings['firstPayoutMonth']??null;
if (!is_string($launch) || !preg_match('/^20[0-9]{2}-(0[1-9]|1[0-2])$/D',$launch)) api_fail(503,'Set the first payroll month in Income settings.');
$manage=api_is_eve_director($user) || api_is_site_admin($user) || !empty($user['role_permissions']['canManageIncome']);
$all=$manage || !empty($user['role_permissions']['canViewFinancials']);
$action=$body['action']??'list';
try {
    if ($action==='activate') {
        if (!$manage || ($_SERVER['HTTP_SEC_FETCH_SITE']??'same-origin')==='cross-site' || stripos($_SERVER['CONTENT_TYPE']??'','application/json')!==0) api_fail(403,'Income management required.');
        $effective=$body['effective']??'';
        if(!in_array($effective,[gmdate('Y-m'),gmdate('Y-m',strtotime('first day of next month UTC'))],true))
            api_fail(400,'Choose this month or next month.');
        $ok=$db->query("INSERT IGNORE INTO industry_pay_policy VALUES ($corp,'$effective',$pilot,UTC_TIMESTAMP())");
        if(!$ok || !$db->affected_rows) api_fail(409,'Policy already set. Reload payouts.');
        require_once __DIR__.'/../_lib/dataset-revisions.php';
        dataset_changed($db,$corp,'payments');
    } elseif ($action!=='list') {
        if (!$manage) api_fail(403,'Income management permission required.');
        if (stripos($_SERVER['CONTENT_TYPE']??'','application/json')!==0 || ($_SERVER['HTTP_SEC_FETCH_SITE']??'same-origin')==='cross-site')
            api_fail(403,'Use the signed-in payout page.');
        $id=(int)($body['pilot']??0);
        if ($id<=0 || $month>=gmdate('Y-m') || $month<$launch) api_fail(400,'Select a closed payroll month.');
        if (!(int)$db->query("SELECT GET_LOCK('lmeve_pay_$corp',3)")->fetch_row()[0]) api_fail(409,'Another manager is recording a payment.');
        $p=payout_report($db,$corp,$id,$month,$launch,$minimum)[$id]??null;
        if (!$p || $p['later']) api_fail(409,'Review the latest payment first.');
        if ($action==='record') {
            $amount=$p['due'];
            if (!$amount || $amount!==($body['amount']??null)) api_fail(409,'Balance changed. Reload before recording payment.');
            $ok=$db->query("INSERT INTO industry_payouts (corporation_id,pilot_id,pay_month,amount_cents,recorded_by,recorded_at)
                VALUES ($corp,$id,'$month',$amount,$pilot,UTC_TIMESTAMP())");
        } elseif ($action==='void') {
            $receipt=(int)($body['receipt']??0);
            $ok=$db->query("UPDATE industry_payouts SET voided_by=$pilot, voided_at=UTC_TIMESTAMP()
                WHERE corporation_id=$corp AND pilot_id=$id AND pay_month='$month' AND id=$receipt AND voided_at IS NULL");
        } else api_fail(400,'Unknown payment action.');
        if (!$ok || $db->affected_rows!==1) api_fail(409,'Payment record changed. Reload.');
        require_once __DIR__.'/../_lib/dataset-revisions.php';
        dataset_changed($db,$corp,'payments');
    }
    $people=payout_report($db,$corp,$all?0:$pilot,$month,$launch,$minimum);
    $effective=report_rows($db,"SELECT effective_month FROM industry_pay_policy WHERE corporation_id=$corp")[0]['effective_month']??null;
    api_respond(['ok'=>true,'effective'=>$effective,'month'=>$month,'launch'=>$launch,'current'=>gmdate('Y-m'),'manage'=>$manage,
        'all'=>$all,'minimum'=>$minimum,'rows'=>array_values($people)]);
} catch(Throwable $e) {
    error_log('Payouts: '.$e->getMessage());
    api_fail(503,'Unable to verify payment records. Reload before retrying.');
}
