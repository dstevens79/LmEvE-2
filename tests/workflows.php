<?php
// All test writes are connection-local. Reads the installed static item catalog.
declare(strict_types=1);
if (PHP_SAPI!=='cli') exit(1);
require_once 'api/_lib/common.php';
require_once 'api/_lib/buyback.php';
require_once 'api/_lib/assignment-credit.php';
function workflow_check($ok) { if (!$ok) throw new RuntimeException('Workflow assertion failed'); }
workflow_check(credit_available(['quantity'=>10,'output_units'=>8],9,3)===1);
workflow_check(credit_available(['quantity'=>10,'output_units'=>8],0,8)===0);
workflow_check(buyback_lines("Tritanium\t1,000\nMexallon 5")===[['Tritanium',1000],['Mexallon',5]]);
foreach (['', 'Tritanium 0','Tritanium 12,3'] as $bad) {
    try { buyback_lines($bad); throw new RuntimeException('Invalid quote input accepted'); }
    catch (InvalidArgumentException $ok) {}
}
mysqli_report(MYSQLI_REPORT_ERROR|MYSQLI_REPORT_STRICT);
$db=api_connect([]);
api_select_db($db,api_get_db_config()['database']);
$schema=file_get_contents('server/schema/lmeve-schema.sql');
foreach(['buyback_items','buyback_settings','buyback_prices','buyback_contracts','industry_pay_policy','industry_credits','pi_rates','pi_hangars'] as $table) {
    workflow_check(preg_match("/CREATE TABLE IF NOT EXISTS ($table [^;]+)/",$schema,$match));
    $db->query('CREATE TEMPORARY TABLE '.$match[1]);
}
$db->query('CREATE TEMPORARY TABLE market_prices (type_id INT,average_price DOUBLE,last_updated DATETIME)');
$db->query('INSERT INTO market_prices VALUES (34,5,UTC_TIMESTAMP())');
buyback_execute($db,'INSERT INTO buyback_items VALUES(?,?,?,?,?)','iiddi',1,34,10,50,0);
$settings=['recipient'=>'Test','source'=>'average','percent_rate'=>90,'hub'=>'Jita'];
workflow_check(buyback_quote($db,1,$settings,'Tritanium 2')['total']===1000);
workflow_check(buyback_quote($db,2,$settings,'Tritanium 2')['total']===900);
workflow_check(count(buyback_quote($db,1,$settings,'Mexallon 2')['missing'])===1);
echo "PASS production limits, shared quotes and corporation isolation\n";

require_once 'api/_lib/role-config-lib.php';
foreach(['role_definitions','permission_mappings','manufacturing_tasks','industry_jobs','industry_job_basis','pi_assignments','pi_deliveries'] as $table) {
    workflow_check(preg_match("/CREATE TABLE IF NOT EXISTS (`?$table`? [^;]+)/",$schema,$match));
    // MySQL temporary tables cannot have foreign keys.
    $ddl=preg_replace('/,\s*FOREIGN KEY[^\n]+/', '', $match[1]);
    $db->query('CREATE TEMPORARY TABLE '.$ddl);
}
role_config_seed_defaults($db);
role_config_seed_defaults($db);
workflow_check(count(role_config_load_roles($db,1))===count(role_config_builtin_names()));
$db->query("INSERT INTO manufacturing_tasks (corporation_id,item_name,quantity,assignee_character_id,status,created_by_character_id,created_at)
    VALUES (1,'Tritanium',6,11,'assigned',20,'2020-01-01'),(1,'Tritanium',10,11,'assigned',20,'2020-01-01')");
$db->query("INSERT INTO industry_jobs (job_id,corporation_id,installer_id,activity_id,product_type_id,runs,status,start_date,end_date)
    VALUES (101,1,11,1,34,5,'delivered','2020-01-02','2020-01-03')");
$db->query("INSERT INTO industry_job_basis (corporation_id,job_id,units_per_run,captured_at) VALUES(1,101,2,UTC_TIMESTAMP())");
credit_task($db,1,20,['id'=>1,'jobId'=>101,'units'=>6]);
$tasks=[['id'=>1],['id'=>2]];
attach_credits($db,1,$tasks,true);
workflow_check(!$tasks[0]['deliveries'] && $tasks[1]['deliveries'][0]['units']===4);
credit_task($db,1,20,['id'=>2,'jobId'=>101,'units'=>4]);
workflow_check((int)$db->query('SELECT SUM(units) FROM industry_credits')->fetch_row()[0]===10);
echo "PASS role seeding and split delivery allocation\n";

require_once 'api/_lib/schema-migrations.php';
require_once 'api/lmeve/esi/sync-core.php';
workflow_check(buyback_market_url(10000002,'sell',34)==='https://esi.evetech.net/latest/markets/10000002/orders/?order_type=sell&type_id=34');
foreach (required_upgrade_columns() as $table=>$columns) {
    workflow_check(preg_match("/CREATE TABLE IF NOT EXISTS `?$table`? \\(([^;]+)\\) ENGINE/",$schema,$ddl));
    foreach ($columns as $name=>$definition) {
        if (!preg_match("/^\\s*`?$name`?\\s+/m",$ddl[1])) throw new RuntimeException("Missing $table.$name");
    }
}
echo "PASS fresh install columns and market URL\n";
