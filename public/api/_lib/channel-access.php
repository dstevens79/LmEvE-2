<?php
require_once __DIR__.'/corporation-scope.php';
function channel_manager(array $user): int {
    $corp=(int)($user['corporation_id']??0);
    if (!$corp || ($user['auth_method']??'')!=='esi' || !api_is_eve_director($user))
        api_fail(403,'Sign in as a CEO or director of the registered corporation.');
    api_page_corporation_id($user,$corp);
    return $corp;
}
function channel_registered(mysqli $db,int $corp): void {
    $registered=$db->query("SELECT 1 FROM corporations WHERE corporation_id=$corp AND is_active=1");
    if (!$registered || !$registered->num_rows) api_fail(403,'Register this corporation before configuring delivery.');
}
function channel_request(): array {
    header('Cache-Control: private, no-store');
    if (($_SERVER['REQUEST_METHOD']??'')!=='POST' || !preg_match('~^application/json(?:;|$)~i',$_SERVER['CONTENT_TYPE']??''))
        api_fail(400,'Expected JSON');
    $user=api_checked_session_user(true);
    if (!$user) api_fail(401,'Sign in first');
    $corp=channel_manager($user);
    session_write_close();
    $db=api_connect([]);
    api_select_db($db,api_get_db_config()['database']);
    channel_registered($db,$corp);
    mysqli_report(MYSQLI_REPORT_ERROR|MYSQLI_REPORT_STRICT);
    return [$db,$corp,api_read_json()];
}
