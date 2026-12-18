<?php
// Run via CLI from the installed web root. Every write below uses a
// connection-local temporary table, even for the sync schedule.
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit;
$_SERVER['REQUEST_METHOD'] = 'CLI';
require_once 'api/_lib/common.php';
require_once 'api/_lib/session.php';
require_once 'api/_lib/esi-identity.php';
require_once 'api/_lib/corporation-grant.php';
require_once 'api/_lib/external-pilot-account.php';
require_once 'api/_lib/pilot-login.php';
require_once 'api/lmeve/esi/sync-core.php';

function check_sso($ok, $message) {
    if (!$ok) throw new RuntimeException($message);
}
$old = api_oauth_issue_state(['pilot'=>10]);
$state = api_oauth_issue_state(['pilot'=>11]);
check_sso(!api_oauth_verify_state($old), 'new start cancels previous');
check_sso(!api_oauth_consume_state($state.'0'), 'reject altered state');
check_sso(api_oauth_verify_state($state)['pilot'] === 11, 'GET preserves state');
check_sso(api_oauth_consume_state($state)['pilot'] === 11, 'POST consumes state');
session_write_close();
check_sso(!api_oauth_consume_state($state), 'reject replay');
check_sso(api_oauth_verify_state($state,true)['pilot'] === 11, 'resume same session after network');
$state = api_oauth_issue_state([]);
$_SESSION[LMEVE_SESSION_OAUTH_KEY]['expires'] = time()-5;
check_sso(api_oauth_consume_state($state) === null, 'expired nonce');
$state = api_oauth_issue_state(['pilot'=>20]);
api_session_establish(['id'=>20,'username'=>'root','auth_method'=>'manual','role'=>'corp_member']);
check_sso(!api_oauth_verify_state($state), 'manual login cancels request');
check_sso(!api_is_site_admin(api_session_user()), 'username does not grant admin rights');
$_SESSION['lmeve_session_expires_at'] = time()-5;
check_sso(!api_session_user(), 'expired browser session');
api_session_clear();
echo "PASS state binding, expiry, rotation, replay and site roles\n";

$db = api_connect([]);
api_select_db($db, api_get_db_config([])['database']);
mysqli_report(MYSQLI_REPORT_STRICT | MYSQLI_REPORT_ERROR);
foreach (['users','corporations','corporation_esi_grants','external_pilot_accounts','esi_sync_jobs','corp_sync_batch','sync_process_config'] as $table) {
    $source = $db->query("SHOW CREATE TABLE $table")->fetch_row()[1];
    check_sso(strpos($source, 'CREATE TABLE ') === 0, 'Expected table schema');
    $source = preg_replace('/,\n +CONSTRAINT [^\n]+/', '', $source);
    $db->query('CREATE TEMPORARY TABLE ' . substr($source, strlen('CREATE TABLE ')));
    $ddl = $db->query("SHOW CREATE TABLE $table")->fetch_row()[1];
    check_sso(strpos($ddl,'CREATE TEMPORARY TABLE') === 0, "No temporary $table");
}
if (!$db->query("SHOW COLUMNS FROM users LIKE 'eve_owner_hash'")->num_rows) {
    $db->query('ALTER TABLE users ADD eve_owner_hash CHAR(64) NULL');
}
sync_queue_ensure_schema($db);
$identity = ['corporation_id'=>888, 'corporation_name'=>'Test', 'alliance_id'=>null, 'alliance_name'=>null, 'ceo_id'=>777];
$owner = hash('sha256','test-owner');
$db->begin_transaction();
$row = lmeve_save_pilot($db,777,'Pilot',$owner,$identity,0,null);
check_sso($row['role'] === 'corp_member' && (int)$row['has_tokens'] === 0, 'ordinary sign-in');
check_sso(!$db->query('SELECT * FROM corporations')->num_rows,'login did not register corp');
$personal = ['access'=>'a','refresh'=>'personal','expiry'=>'2030-01-01 00:00:00','scopes'=>'esi-assets.read_assets.v1'];
lmeve_save_pilot($db,777,'Pilot',$owner,$identity,0,$personal);
lmeve_save_pilot($db,777,'Pilot',$owner,$identity,0,null);
esi_seed_corporation_row($db,$identity,777,'Pilot');
lmeve_save_corporation_grant($db,888,777,'b','corporate','2030-01-01 00:00:00',implode(' ',lmeve_corporation_grant_scopes()));
$db->query("UPDATE corporation_esi_grants SET authorized_at=NULL, scopes='old' WHERE corporation_id=888");
lmeve_save_corporation_grant($db,888,777,'renewed','corporate','2030-01-01 00:00:00',implode(' ',lmeve_corporation_grant_scopes()));
$grant = $db->query("SELECT scopes,authorized_at FROM corporation_esi_grants WHERE corporation_id=888")->fetch_assoc();
check_sso($grant['authorized_at'] && strpos($grant['scopes'], 'esi-corporations.read_divisions.v1') !== false, 'CEO renewal saved scopes and timestamp');
sync_core_seed_process_config($db,888);
$ids = sync_queue_batch($db,888,777,'registration');
check_sso(count($ids) === count(SYNC_CORE_SEGMENTS),'all enabled jobs enqueued');
check_sso($ids === sync_queue_batch($db,888,777,'registration'),'dedupe queued jobs');
$missing = array_merge($identity,['corporation_id'=>0, 'corporation_name'=>null]);
$row = lmeve_save_pilot($db,777,'Pilot',$owner,$missing,0,null);
check_sso(!$row['corporation_id'],'no stale corporation on ESI failure');
check_sso($db->query('SELECT corporation_id FROM users')->fetch_row()[0] == 888,'prior profile retained');
check_sso($db->query('SELECT refresh_token FROM users')->fetch_row()[0] === 'personal','personal authorization preserved');
check_sso($db->query('SELECT refresh_token FROM corporation_esi_grants')->fetch_row()[0] === 'corporate','corporation grant isolated');
echo 'PASS login, grant isolation, profile fallback, CEO registration and '.count($ids)." deduplicated jobs\n";
$db->query("INSERT INTO users (username,role,auth_method) VALUES ('local','corp_manager','manual')");
$id = $db->insert_id;
$row = lmeve_save_pilot($db,111,'Link',$owner,$identity,$id,null);
check_sso($row['id'] == $id && $row['role'] === 'corp_manager','link preserves role and account');
foreach (['owner_changed','pilot_already_linked','account_disabled'] as $reason) {
    if ($reason === 'account_disabled') $db->query('UPDATE users SET is_active=0 WHERE character_id=777');
    try {
        lmeve_save_pilot($db,777,'Pilot',$reason === 'owner_changed' ? 'different' : $owner,$identity,$reason === 'pilot_already_linked' ? $id : 0,null);
        throw new RuntimeException("Expected $reason");
    } catch (DomainException $e) { check_sso($e->getMessage() === $reason,$reason); }
}
$db->rollback();
foreach (['users','corporations','corporation_esi_grants','esi_sync_jobs','corp_sync_batch','sync_process_config'] as $table) {
    check_sso(!$db->query("SELECT * FROM $table")->num_rows, "rollback failed on $table");
}
echo "PASS explicit link, owner change, disabled pilot, conflict and rollback\n";
