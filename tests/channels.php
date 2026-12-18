<?php
// CLI only. All writes use connection-local temporary tables and fake transports.
if (PHP_SAPI!=='cli') exit;
require_once 'api/lmeve/esi/sync-core.php';
require_once 'api/_lib/kill-feed.php';
require_once 'api/_lib/discord.php';
require_once 'api/_lib/eve-mail.php';
function ensure_channel($ok) { if (!$ok) throw new RuntimeException('Channel check failed'); }
$db=api_connect([]);
api_select_db($db,api_get_db_config()['database']);
mysqli_report(MYSQLI_REPORT_ERROR|MYSQLI_REPORT_STRICT);
foreach (['killmails','corp_kill_feed','eve_mail_senders','discord_hooks','market_prices'] as $table)
    $db->query('CREATE TEMPORARY TABLE '.substr($db->query("SHOW CREATE TABLE $table")->fetch_row()[1],strlen('CREATE TABLE ')));
$db->query('INSERT INTO market_prices(type_id,average_price) VALUES(34,10),(35,5)');
$refs=[['killmail_id'=>411,'killmail_hash'=>str_repeat('a',40)]];
$details=static function($id,$hash) {
    return [['killmail_id'=>$id,'solar_system_id'=>30000142,'killmail_time'=>'2026-12-01T11:00:00Z',
        'victim'=>['character_id'=>101,'ship_type_id'=>34,'corporation_id'=>123,'items'=>[['item_type_id'=>35,'quantity_dropped'=>2]]],
        'attackers'=>[['character_id'=>102,'final_blow'=>true]]],null];
};
$names=static function($ids){return [101=>'Test victim',102=>'Test attacker'];};
foreach ([123,124,124] as $corp) kill_feed_import($db,$corp,$refs,$details,$names);
ensure_channel($db->query('SELECT COUNT(*) FROM corp_kill_feed')->fetch_row()[0]==2);
ensure_channel($db->query("SELECT COUNT(*) FROM killmails WHERE total_value=20")->fetch_row()[0]==1);
ensure_channel($db->query("SELECT COUNT(*) FROM corp_kill_feed WHERE corporation_id=125")->fetch_row()[0]==0);
echo "PASS kill, loss, duplicate, pricing and feed scope\n";
$hook='https://discord.com/api/webhooks/12345678901234567/'.str_repeat('x',55);
ensure_channel(discord_valid($hook) && !discord_valid($hook.'?redirect=1') && !discord_valid('http://localhost'));
$secret=delivery_seal(123,'discord',$hook);
try { delivery_open(124,'discord',$secret); throw new LogicException('wrong corp'); } catch(RuntimeException $e) {}
$cfg=['corporation_id'=>123,'webhook'=>$secret,'format_text'=>'Test {message}'];
ensure_channel(discord_dispatch($cfg,'@everyone',static function($url,$json,$headers) {
    $data=json_decode($json,true);
    ensure_channel($data['content']==='Test @everyone' && $data['allowed_mentions']['parse']===[]);
    return [200,['id'=>'1']];
})==='Delivered');
ensure_channel(discord_dispatch($cfg,'test',static function(){return [404,null];})!=='Delivered');
echo "PASS Discord formatting, mention suppression, errors and secret isolation\n";
mail_store_sender($db,123,777,'Test sender','dummy','initial',0);
$sender=$db->query('SELECT * FROM eve_mail_senders')->fetch_assoc();
$fake=static function($url,$json,$headers) {
    if (strpos($url,'/oauth/token')!==false) return [200,['access_token'=>'updated','refresh_token'=>'next','expires_in'=>1200]];
    $body=json_decode($json,true);
    ensure_channel(in_array('Authorization: Bearer updated',$headers,true) && $body['approved_cost']===0 && $body['recipients'][0]['recipient_id']===42);
    ensure_channel($body['body']==='Test &lt;text&gt;');
    return [201,55];
};
ensure_channel(mail_dispatch($db,$sender,'character',42,'Subject','Test <text>',$fake)==='Delivered');
$row=$db->query('SELECT * FROM eve_mail_senders')->fetch_assoc();
ensure_channel(json_decode(delivery_open(123,'mail',$row['grant_data']),true)['refresh']==='next');
ensure_channel(mail_dispatch($db,$row,'mailing_list',42,'Subject','Test <text>',$fake)==='Delivered');
echo "PASS independent EVE Mail token rotation, pilot and mailing list payloads\n";
