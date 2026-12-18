<?php
// Run from the installed app root with CLI PHP. All fixtures are connection-local.
declare(strict_types=1);
if (PHP_SAPI!=='cli') exit;
require_once 'api/_lib/common.php';
require_once ($argv[1]??'api/_lib').'/industry-payouts.php';
require_once ($argv[1]??'api/_lib').'/manufacturing-skills.php';
mysqli_report(MYSQLI_REPORT_ERROR|MYSQLI_REPORT_STRICT);
$db=api_connect([]);
api_select_db($db,api_get_db_config()['database']);
function verify_pay($test,$message) { if (!$test) throw new Exception($message); }
$db->query('CREATE TEMPORARY TABLE members (corporation_id BIGINT,character_id BIGINT,character_name VARCHAR(64),is_active INT)');
$db->query("INSERT INTO members VALUES (1,11,'Alpha',1),(1,12,'Beta',1),(2,13,'Other',1)");
$db->query('CREATE TEMPORARY TABLE industry_jobs (corporation_id INT,job_id INT,installer_id INT,activity_id INT,duration INT,runs INT,completed_date DATETIME,end_date DATETIME,status VARCHAR(20))');
$db->query("INSERT INTO industry_jobs VALUES (1,1,11,1,3600,1,'2020-12-31',NULL,'delivered'),(1,2,11,8,1800,2,'2021-01-01',NULL,'delivered'),
 (1,3,12,1,1800,1,NULL,'2021-01-03','delivered'),(1,4,11,1,3600,1,NULL,'2021-01-03','active'),(2,5,13,1,3600,1,NULL,'2021-01-03','delivered')");
$db->query('CREATE TEMPORARY TABLE industry_job_basis (corporation_id INT,job_id INT,hourly_rate DECIMAL(18,2),multiplier DECIMAL(8,4))');
$db->query("INSERT INTO industry_job_basis VALUES (1,1,100,1.2),(1,2,200,1.0),(1,4,100,1.0),(2,5,100,1.0)");
$db->query('CREATE TEMPORARY TABLE industry_payouts (id INT,corporation_id INT,pilot_id INT,pay_month CHAR(7),amount_cents BIGINT, recorded_at DATETIME,recorded_by INT,voided_at DATETIME)');
$db->query('CREATE TEMPORARY TABLE industry_pay_policy (corporation_id INT,effective_month CHAR(7))');
$db->query('CREATE TEMPORARY TABLE industry_credits (corporation_id INT,job_id INT,pilot_id INT,units INT,output_units INT)');
$read=static function($month,$only=0,$launch='2020-12')use($db){return payout_report($db,1,$only,$month,$launch,15000);};
$dec=$read('2020-12')[11];
verify_pay($dec['bonus']===2000 && !$dec['due'] && $dec['balance']===12000,'Threshold');
$jan=$read('2021-01');
verify_pay(count($jan)===2 && $jan[11]['due']===22000 && $jan[11]['jobs']===1 && $jan[12]['unrated']===1,'Month and corporation isolation');
verify_pay(count($read('2021-01',11))===1 && $read('2021-01',11,'2021-01')[11]['carry']===0,'Pilot and launch isolation');
$db->query("INSERT INTO industry_payouts VALUES(1,1,11,'2021-01',22000,UTC_TIMESTAMP(),12,NULL)");
verify_pay(!$read('2021-01')[11]['due'] && !isset($read('2021-02')[11]) && $read('2020-12')[11]['later'],'No double payment');
$db->query('UPDATE industry_payouts SET voided_at=UTC_TIMESTAMP()');
verify_pay($read('2021-01')[11]['due']===22000,'Voiding');
$db->query("INSERT INTO industry_pay_policy VALUES(1,'2021-01')");
verify_pay($read('2021-01')[11]['balance']===12000,'Preserve December carry without unassigned pay');
$db->query("INSERT INTO industry_credits VALUES (1,2,11,1,2),(2,2,11,1,2),(1,2,12,1,2)");
verify_pay($read('2021-01')[11]['balance']===17000,'Partial pay and corporation isolation');
echo "PASS month boundaries, bonus, carry, access, receipts and voids\n";
$db->query('CREATE TEMPORARY TABLE manufacturing_skills (corporation_id INT,character_id INT,levels JSON,synced_at DATETIME)');
$db->query("INSERT INTO manufacturing_skills VALUES
(1,11,JSON_OBJECT('3380',5,'11447',1,'11450',1),UTC_TIMESTAMP()),
(1,12,JSON_OBJECT('3380',5,'11447',1,'11450',1,'23121',1),UTC_TIMESTAMP())");
$build=manufacturing_matches($db,1,['Hulk']);
$both=manufacturing_matches($db,1,['Hulk'],true);
verify_pay(count($build['Hulk'])===2 && $both['Hulk']===['12'],'Hulk build vs invention');
$db->query("UPDATE manufacturing_skills SET levels=JSON_OBJECT('3380',5,'11447',1,'23121',1)");
verify_pay(manufacturing_matches($db,1,['Hulk'])['Hulk']===[],'Missing science');
echo "PASS T2 manufacturing, invention and missing science\n";
