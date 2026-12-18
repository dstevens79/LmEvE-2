<?php
declare(strict_types=1);
require_once __DIR__.'/../_lib/locations.php';
require_once __DIR__.'/../_lib/corporation-scope.php';
require_once __DIR__.'/../_lib/industry-payouts.php';

function dashboard_snapshot(mysqli $db,array $user,int $corp): array {
    $pilot=(int)($user['character_id']??0);
    $manager=api_can_manage_manufacturing($user);
    $director=api_is_site_admin($user) || api_is_eve_director($user);
    $month=gmdate('Y-m');
    $today=gmdate('Y-m-d');
    $since=min($month.'-01',gmdate('Y-m-d',strtotime($today.' UTC -29 days')));
    $errors=[];
    // A missing optional dataset must not turn the rest of the page into zeros.
    $read=static function(string $label,callable $get) use (&$errors) {
        try { return $get(); }
        catch (Throwable $e) {
            $errors[]=$label;
            error_log('Dashboard '.$label.': '.$e->getMessage());
            return null;
        }
    };
    $filter=$manager?'':" AND j.installer_id=$pilot AND j.installer_id>0";
    $jobs=" FROM industry_jobs j WHERE j.corporation_id=$corp $filter";
    // One likely assignment per EVE job, even when tasks overlap. This is
    // a display classification only and never changes a task or its payout.
    $match="(SELECT a.id FROM manufacturing_tasks a
        WHERE a.corporation_id=j.corporation_id AND a.assignee_character_id=j.installer_id
        AND j.activity_id=1 AND a.status IN ('assigned','in_progress','completed')
        AND a.created_at<=j.start_date AND (a.completed_at IS NULL OR a.completed_at>=j.start_date)
        AND CONVERT(TRIM(a.item_name) USING utf8mb4) COLLATE utf8mb4_unicode_ci=CONVERT(TRIM(t.typeName) USING utf8mb4)
        ORDER BY a.created_at DESC,a.id DESC LIMIT 1)";
    $types='LEFT JOIN EveStaticData.invTypes t ON t.typeID=COALESCE(j.product_type_id,j.blueprint_type_id)';
    $days=$read('deliveries',static function() use ($db,$corp,$filter,$since,$today,$match,$types) {
        $query="SELECT day_key,activity_id, COUNT(*) jobs, SUM(duration) seconds, SUM(runs) runs,
            SUM(linked) assigned_jobs,SUM(duration*linked) assigned_seconds,SUM(runs*linked) assigned_runs
            FROM (SELECT DATE(COALESCE(j.completed_date,j.end_date)) day_key,j.activity_id,j.duration,j.runs,%s linked
              FROM industry_jobs j %s WHERE j.corporation_id=$corp $filter
              AND j.status='delivered' AND COALESCE(j.completed_date,j.end_date)>='$since'
              AND COALESCE(j.completed_date,j.end_date)<DATE_ADD('$today',INTERVAL 1 DAY)) deliveries
            GROUP BY day_key,activity_id ORDER BY day_key";
        try { return report_rows($db,sprintf($query,"($match IS NOT NULL)",$types)); }
        catch(Throwable $e) { return report_rows($db,sprintf($query,'NULL','')); }
    });
    $queue=$read('production queue',static function() use ($db,$filter,$corp,$match,$types) {
        $query="SELECT j.installer_id,j.facility_id,j.job_id,j.activity_id,j.runs,j.status,j.start_date,j.end_date,
            COALESCE(j.product_type_id,j.blueprint_type_id) type_id,m.character_name,
            COALESCE(NULLIF(s.name,''),l.location_name) facility, %s item,%s assignment_id
            FROM industry_jobs j LEFT JOIN members m ON m.character_id=j.installer_id AND m.corporation_id=j.corporation_id
            LEFT JOIN structures s ON s.corporation_id=j.corporation_id AND s.structure_id=j.facility_id
            LEFT JOIN corporation_location_names l ON l.corporation_id=j.corporation_id AND l.location_id=j.facility_id
            %s WHERE j.corporation_id=$corp $filter AND j.status IN ('active','paused','ready')
            ORDER BY j.end_date,j.job_id";
        try {
            return report_rows($db,sprintf($query,'t.typeName',$match,$types));
        } catch(Throwable $e) { return report_rows($db,sprintf($query,'NULL','NULL','')); }
    });
    if ($queue) location_labels($db,$corp,$queue,'facility_id','facility');
    $tasks=$read('assignments',static function() use ($db,$manager,$corp,$pilot) {
        $scope=$manager?'':" AND (a.assignee_character_id=$pilot OR a.status='unassigned')";
        return report_rows($db,"SELECT a.id,a.created_at,a.item_name,a.status,a.quantity,m.character_name,a.assignee_character_id
            FROM manufacturing_tasks a LEFT JOIN members m ON m.corporation_id=a.corporation_id AND m.character_id=a.assignee_character_id
            WHERE a.corporation_id=$corp $scope AND a.status IN ('assigned','in_progress','unassigned')
            ORDER BY CASE WHEN a.assignee_character_id=$pilot THEN 0 WHEN a.status='unassigned' THEN 1 ELSE 2 END,a.id DESC");
    });
    $earnings=null;
    if ($pilot && $user['auth_method']==='esi') {
        $earnings=$read('my earnings',static function() use ($db,$corp,$pilot,$month) {
            $p=payout_report($db,$corp,$pilot,$month,$month,0)[$pilot]??null;
            return ['jobs'=>$p['jobs']??0,'cents'=>!empty($p['unrated'])?null:($p['base']??0)+($p['bonus']??0)];
        });
    }
    $members=$read('roster',static function() use ($db,$corp,$director) {
        $tracking=$director?',SUM(IF(tracking_at IS NULL,NULL,is_online)) online':'';
        return report_rows($db,"SELECT COUNT(*) total $tracking FROM members WHERE corporation_id=$corp AND is_active=1")[0];
    });
    $scope=api_wallet_division_filter($user,'division_id',false);
    $wallet=$scope===' AND 1=0'?null:$read('wallet',static function() use ($db,$corp,$scope) {
        return report_rows($db,"SELECT COUNT(*) divisions,SUM(balance) balance FROM wallet_divisions WHERE corporation_id=$corp $scope")[0];
    });
    $scope=api_hangar_filter($user);
    $assets=$scope===' AND 1=0'?null:$read('assets',static function() use ($db,$corp,$scope) {
        return report_rows($db,"SELECT COUNT(*) total,SUM(COALESCE(price.average_price,price.adjusted_price,0)*a.quantity) estimated
            FROM assets a LEFT JOIN assets office ON office.corporation_id=a.corporation_id AND office.item_id=a.location_id AND office.location_flag='OfficeFolder'
            LEFT JOIN market_prices price ON price.type_id=a.type_id
            WHERE a.corporation_id=$corp AND COALESCE(a.location_flag,'')<>'OfficeFolder' $scope")[0];
    });
    return compact('today','manager','days','queue','tasks','earnings','members','wallet','assets','errors');
}

header('Cache-Control: private, no-store');
$user=api_require_auth();
session_write_close();
$corp=api_page_corporation_id($user);
if (!$corp || $corp!==(int)(api_read_json()['corporationId']??0)) api_fail(403,'Select your registered corporation.');
$db=api_connect([]);
api_select_db($db,api_get_db_config()['database']);
api_require_managed_page_corporation($db,$corp);
api_respond(['ok'=>true]+dashboard_snapshot($db,$user,$corp));
