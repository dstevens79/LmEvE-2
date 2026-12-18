<?php
declare(strict_types=1);
require_once __DIR__.'/../_lib/corporation-scope.php';
require_once __DIR__.'/../_lib/dataset-revisions.php';
header('Cache-Control: private, no-store');
try {
    $user=api_checked_session_user(true);
    if (!$user || !empty($user['bootstrap'])) api_fail(401,'Sign in again');
    $scope=dataset_scope($user);
    session_write_close();
    $corp=(int)($user['corporation_id']??0);
    $account=(int)$user['id'];
    $pilot=(int)($user['character_id']??0);
    if (!$corp || !$pilot || $user['auth_method']!=='esi') api_fail(403,'Pilot required');
    api_page_corporation_id($user);
    $db=api_connect([]);
    api_select_db($db,api_get_db_config()['database']);
    if (!$db->query("SELECT 1 FROM corporations WHERE corporation_id=$corp AND is_active=1")->num_rows)
        api_fail(403,'Corporation registration changed');
    $versions=[];
    $rows=$db->query("SELECT dataset,revision FROM dataset_revisions WHERE corporation_id IN (0,$corp)");
    if (!$rows) api_fail(503,'Revision data unavailable');
    foreach ($rows as $r) $versions[$r['dataset']]=(string)$r['revision'];
    // Eligibility and PI freshness can change without a new sync.
    $versions['killGrant']=(string)$db->query("SELECT COUNT(*) FROM corporation_esi_grants WHERE corporation_id=$corp AND FIND_IN_SET('esi-killmails.read_corporation_killmails.v1',REPLACE(scopes,' ',','))")->fetch_row()[0];
    $versions['assignmentRoles']='titles-v1';
    if (api_can_manage_manufacturing($user)) {
        $grant=$db->query("SELECT scopes FROM corporation_esi_grants WHERE corporation_id=$corp");
        $versions['assignmentRoles'].=($grant && in_array('esi-corporations.read_titles.v1',explode(' ',$grant->fetch_row()[0]??''),true))?'1':'0';
    }
    $versions['skillWindow']=$db->query("SELECT COUNT(*) FROM manufacturing_skills WHERE corporation_id=$corp
        AND synced_at>=UTC_TIMESTAMP()-INTERVAL 7 DAY")->fetch_row()[0];
    $versions['piWindow']=$db->query("SELECT COUNT(*) FROM pi_output_snapshots WHERE corporation_id=$corp
        AND synced_at>UTC_TIMESTAMP()-INTERVAL 1 DAY")->fetch_row()[0];
    $versions['personal']=$db->query("SELECT synced_at FROM pilot_asset_snapshots WHERE user_id=$account AND character_id=$pilot")->fetch_row()[0]??'';
    $dir=api_storage_dir();
    $versions['sde']=(string)(@filemtime($dir.'/sde-installed')?:0);
    $settings=api_resolve_settings_root(api_load_server_settings()??[]);
    $versions['rates']=hash('sha256',json_encode($settings['income']??[]));
    ksort($versions);
    api_respond(['ok'=>true,'account'=>(string)$account,'pilot'=>(string)$pilot,'corp'=>(string)$corp,
        'scope'=>$scope,'versions'=>$versions]);
} catch(Throwable $e) {
    error_log('LMeve revision read failed: '.$e->getMessage());
    api_fail(503,'Revision check unavailable');
}
