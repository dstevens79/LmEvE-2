<?php
// CLI from the installed application root. Fixtures live only on this connection.
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit;
require_once 'api/_lib/corporation-scope.php';
require_once ($argv[1]??'api/_lib').'/dataset-revisions.php';
mysqli_report(MYSQLI_REPORT_ERROR|MYSQLI_REPORT_STRICT);
$db=api_connect([]);
api_select_db($db,api_get_db_config([])['database']);
$db->query("CREATE TEMPORARY TABLE dataset_revisions (
  corporation_id BIGINT NOT NULL, dataset VARCHAR(48) NOT NULL,
  fingerprint CHAR(64) NOT NULL, revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
  changed_at DATETIME NOT NULL,
  PRIMARY KEY(corporation_id,dataset)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
$db->query("CREATE TEMPORARY TABLE members(corporation_id INT,character_id INT,roles JSON,tracking_at DATETIME)");
$db->query("INSERT INTO members VALUES (1,2,JSON_ARRAY('Director'),UTC_TIMESTAMP()),(2,3,JSON_ARRAY(),NULL)");
$check=static function(int $expected) use($db){
    dataset_after_sync($db,1,'members');
    $revision=$db->query("SELECT revision FROM dataset_revisions WHERE corporation_id=1 AND dataset='members'")->fetch_row()[0];
    if((int)$revision!==$expected)throw new Exception('Revision mismatch');
};
$check(1);
$db->query("UPDATE members SET tracking_at=UTC_TIMESTAMP()-INTERVAL 1 DAY");
$db->query("UPDATE members SET roles=JSON_ARRAY('Other') WHERE corporation_id=2");
$check(1);
$db->query("UPDATE members SET roles=JSON_ARRAY() WHERE corporation_id=1");
$check(2);
$db->query("DELETE FROM members WHERE corporation_id=1");
$check(3);
$check(3);
echo "PASS unchanged, cross-corporation, replacement and deletion\n";
$a=['id'=>1,'character_id'=>110,'corporation_id'=>1,'role'=>'corp_member','auth_method'=>'esi','eve_role_groups'=>['roles'=>['Director']]];
$b=$a;$b['id']=2;$b['character_id']=220;
$c=$b;$c['eve_role_groups']['roles']=[];
$d=$b;$d['corporation_id']=2;
$x=dataset_grants($a);$y=dataset_grants($b);$z=dataset_grants($c);$other=dataset_grants($d);
if(!$x || !$y || !$z || $x['private']===$y['private'] || $x['Assets']!==$y['Assets'] ||
    $other['Assets']===$y['Assets'] || $y['Assets']===$z['Assets'] ||
    $z['Members']===$x['Members'] || isset($z['IndustryJobs']))throw new Exception('Grant isolation');
echo "PASS pilot, access, membership and corporation cache keys\n";
