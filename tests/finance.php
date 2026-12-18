<?php
declare(strict_types=1);
require_once __DIR__.'/../public/api/_lib/industry-report.php';
require_once __DIR__.'/../public/api/_lib/report-month.php';
require_once __DIR__.'/../public/api/lmeve/esi/finance-sync.php';

function check_finance($ok, string $description): void {
    if (!$ok) throw new Exception($description);
}
function delivery($id,$date,$type=12) {
    return ['job_id'=>$id,'delivered'=>$date,'installer_id'=>1,'character_name'=>'A',
        'activity_id'=>1,'product_type_id'=>$type,'runs'=>5,'completed_runs'=>null,
        'units_per_run'=>2,'unit_price'=>30,'cost'=>10,'materials_per_run'=>10,
        'duration'=>3600,'hourly_rate'=>100,'multiplier'=>1.2];
}
function trade($id,$date,$qty,$type=12) {
    return ['transaction_id'=>$id,'date'=>$date,'division'=>2,'type_id'=>$type,'quantity'=>$qty,'unit_price'=>20];
}
$jobs = [delivery(1,'2026-11-30 23:59:59'), delivery(2,'2026-12-01 00:00:00')];
$sales = [trade(1,'2026-11-20',5),trade(2,'2026-11-30 23:59:59',3),trade(3,'2026-12-03',9),trade(4,'2026-12-04',1,13)];
$r = industry_report($jobs,$sales,'2026-12','2026-01-01');
check_finance(count($r['trend'])===12 && $r['trend'][10]['units']===7 && $r['trend'][10]['projected']==210,'period-end estimate');
$m=end($r['trend']);
check_finance($m['made']===10 && $m['monthUnsold']==240 && $m['units']===8 && $m['sold']===9 && $m['profit']==126 && $m['sales']==180,'partial cost and sale month');
check_finance(count($r['matches'])===2 && $r['matches'][1]['job']===1 && $r['matches'][1]['quantity']===7,'FIFO');
check_finance($r['excluded']===1 && $r['pilots'][0]['bonus']==20 && $r['pilots'][0]['jobs']===1,'unrelated trade, monthly bonus');
$sales[]=trade(5,'2026-12-31',100);
$r=industry_report($jobs,$sales,'2026-12','2026-01-01');
check_finance(end($r['trend'])['sold']===17 && $r['excluded']===93 && $r['products'][0]['remaining']===0,'no double counting');
$jobs[0]['materials_per_run']=null;
$r=industry_report($jobs,$sales,'2026-11','2025-12-01');
check_finance(end($r['trend'])['profit']===null && count($r['matches'])===1,'missing costs and future trades');
$pages=[[['transaction_id'=>99,'date'=>'x'],['transaction_id'=>98,'date'=>'x']],
    [['transaction_id'=>98,'date'=>'x'],['transaction_id'=>97,'date'=>'x']],[['transaction_id'=>97,'date'=>'x']]];
$trades=finance_trades(static function($url)use(&$pages){
    if (count($pages)===2) check_finance(strpos($url,'from_id=98')!==false,'cursor');
    return [array_shift($pages),null];
},'test?source=fixture');
check_finance(count($trades)===3 && !$pages,'inclusive cursor');
echo "PASS month boundary, FIFO, quantities, costs, bonus, coverage and transaction cursor\n";
