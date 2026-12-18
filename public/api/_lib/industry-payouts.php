<?php
declare(strict_types=1);
require_once __DIR__.'/report-month.php';

// All amounts are integer hundredths of ISK. Attribute a delivery once, even
// when a job spans months. Use the same per-job rounding as Income.
function payout_report(mysqli $db,int $corp,int $only,string $month,string $launch,int $minimum): array {
    [$month,$start,$end] = report_period(['month'=>$month]);
    $history = $month < $launch;
    $since = $history ? $start : $launch.'-01';
    $filter = $only ? " AND j.installer_id=$only" : '';
    $policy=report_rows($db,"SELECT effective_month FROM industry_pay_policy WHERE corporation_id=$corp")[0]['effective_month']??null;
    $credit=$policy ? "LEFT JOIN (SELECT job_id,pilot_id,LEAST(1,SUM(units)*1e0/MAX(output_units)) fraction
        FROM industry_credits WHERE corporation_id=$corp GROUP BY job_id,pilot_id) c
        ON c.job_id=j.job_id AND c.pilot_id=j.installer_id" : '';
    $fraction=$policy ? "IF(COALESCE(j.completed_date,j.end_date)<'$policy-01',1,COALESCE(c.fraction,0))" : '1';
    $jobs = report_rows($db,"SELECT j.installer_id pilot,j.activity_id activity,j.duration,j.runs,$fraction credit,
        COALESCE(j.completed_date,j.end_date) delivered, m.character_name,b.hourly_rate,b.multiplier
        FROM industry_jobs j LEFT JOIN members m ON m.corporation_id=j.corporation_id AND m.character_id=j.installer_id
        LEFT JOIN industry_job_basis b ON b.corporation_id=j.corporation_id AND b.job_id=j.job_id
        $credit WHERE j.corporation_id=$corp AND j.status='delivered' AND j.installer_id>0 $filter
        AND COALESCE(j.completed_date,j.end_date)>='$since' AND COALESCE(j.completed_date,j.end_date)<'$end'");
    $filter = $only ? " AND pilot_id=$only" : '';
    $receipts = report_rows($db,"SELECT id,pilot_id,pay_month,amount_cents,recorded_at,recorded_by,voided_at
        FROM industry_payouts WHERE corporation_id=$corp $filter ORDER BY id DESC");
    $people = [];
    $blank = ['jobs'=>0,'seconds'=>0,'runs'=>0,'base'=>0,'bonus'=>0];
    $person = static function($id) use ($blank) {
        return $blank + ['id'=>(string)$id,'name'=>'Pilot '.$id,'carry'=>0,'paid'=>0,'unrated'=>0,
            'activities'=>[],'receipts'=>[],'later'=>false];
    };
    foreach ($jobs as $job) {
        if ((float)$job['credit']<=0) continue;
        $id=$job['pilot'];
        $people[$id]=$people[$id] ?? $person($id);
        $p=&$people[$id];
        if ($job['character_name']) $p['name']=$job['character_name'];
        $seconds=max(0,(int)round($job['duration']*$job['credit']));
        $base=(int)round($seconds/3600*(float)$job['hourly_rate']*100);
        $bonus=(int)round($base*((float)$job['multiplier']-1));
        if ($job['hourly_rate']===null || $job['multiplier']===null) {
            $p['unrated']++;
            $base=$bonus=0;
        }
        if ($job['delivered']<$start) {
            $p['carry']+=$base+$bonus;
        } else {
            $activity=$job['activity'];
            $p['activities'][$activity]=$p['activities'][$activity] ?? $blank;
            foreach (['jobs'=>1,'seconds'=>$seconds,'runs'=>round($job['runs']*$job['credit'],2),'base'=>$base,'bonus'=>$bonus] as $k=>$v) {
                $p[$k]+=$v;
                $p['activities'][$activity][$k]+=$v;
            }
        }
        unset($p);
    }
    foreach ($receipts as $r) {
        $id=$r['pilot_id'];
        if ($history || $r['pay_month']<$launch) continue;
        if ($r['pay_month']>$month) {
            if (isset($people[$id]) && !$r['voided_at']) $people[$id]['later']=true;
            continue;
        }
        $people[$id]=$people[$id] ?? $person($id);
        if ($r['pay_month']===$month) $people[$id]['receipts'][]=$r;
        if ($r['voided_at']) continue;
        if ($r['pay_month']===$month) $people[$id]['paid']+=(int)$r['amount_cents'];
        else $people[$id]['carry']-=(int)$r['amount_cents'];
    }
    foreach ($people as $id=>&$p) {
        $p['balance']=$p['base']+$p['bonus']+$p['carry']-$p['paid'];
        $p['due']=!$history && $month<gmdate('Y-m') && !$p['unrated'] && !$p['later'] &&
            $p['balance']>0 && $p['balance']>=$minimum ? $p['balance'] : 0;
        if (!$p['jobs'] && !$p['balance'] && !$p['receipts'] && !$p['unrated']) unset($people[$id]);
    }
    unset($p);
    uasort($people,static function($a,$b){return $b['balance']<=>$a['balance'];});
    return $people;
}
