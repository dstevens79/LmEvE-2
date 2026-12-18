<?php
require_once __DIR__.'/../_lib/corporation-scope.php';
$user=api_require_auth();
session_write_close();
header('Cache-Control: private, no-store');
$payload=api_read_json();
$corp=api_page_corporation_id($user,(int)($payload['corporationId']??0));
if (!api_is_site_admin($user) && !api_is_eve_director($user) &&
    !($user['role_permissions']['canViewKillmails']??in_array($user['role']??'',['corp_admin','corp_manager','corp_member','corp_director'],true)))
    api_fail(403,'Killmail access denied');
$db=api_connect([]);
api_select_db($db,api_get_db_config()['database']);
api_require_managed_page_corporation($db,$corp);
$r=$db->query("SELECT k.killmail_id,k.killmail_time,k.total_value,k.victim_ship_type_id,k.attacker_count,k.victim_damage_taken,
    k.victim_corporation_id=$corp AS loss,COALESCE(f.victim_name,m.character_name,CONCAT('Pilot ',k.victim_character_id),'Structure') AS victim,
    COALESCE(f.final_name,CONCAT('Pilot ',k.final_blow_character_id),'NPC / unknown') AS final_blow,
    COALESCE(t.typeName,CONCAT('Type ',k.victim_ship_type_id)) AS ship,
    COALESCE(s.solarSystemName,CONCAT('System ',k.solar_system_id)) AS system_name
    FROM killmails k LEFT JOIN corp_kill_feed f ON f.killmail_id=k.killmail_id AND f.corporation_id=$corp
    LEFT JOIN members m ON m.corporation_id=$corp AND m.character_id=k.victim_character_id
    LEFT JOIN EveStaticData.invTypes t ON t.typeID=k.victim_ship_type_id
    LEFT JOIN EveStaticData.mapSolarSystems s ON s.solarSystemID=k.solar_system_id
    WHERE f.corporation_id=$corp OR k.victim_corporation_id=$corp ORDER BY k.killmail_time DESC LIMIT 500");
if (!$r) api_fail(500,'Killmail history unavailable');
$grant=$db->query("SELECT scopes FROM corporation_esi_grants WHERE corporation_id=$corp");
$access=$grant && in_array('esi-killmails.read_corporation_killmails.v1',explode(' ',$grant->fetch_row()[0]??''),true);
api_respond(['ok'=>true,'rows'=>$r->fetch_all(MYSQLI_ASSOC),'authorized'=>$access]);
