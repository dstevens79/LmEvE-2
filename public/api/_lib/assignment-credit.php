<?php
declare(strict_types=1);
require_once __DIR__.'/report-month.php';

// Match only delivered manufacturing output. A manager chooses the actual
// assignment before any of these candidate quantities count toward pay.
function assignment_outputs(mysqli $db,int $corp,string $where): array {
    return report_rows($db,"SELECT t.id task_id,j.job_id, j.installer_id pilot,
        COALESCE(j.completed_date,j.end_date) delivered,
        COALESCE(NULLIF(j.completed_runs,0),j.runs)*b.units_per_run output_units,
        t.quantity,t.status,t.assignee_character_id
        FROM manufacturing_tasks t
        JOIN industry_jobs j ON j.corporation_id=t.corporation_id AND j.installer_id=t.assignee_character_id
        JOIN industry_job_basis b ON b.corporation_id=j.corporation_id AND b.job_id=j.job_id
        JOIN EveStaticData.invTypes i ON i.typeID=j.product_type_id
        WHERE t.corporation_id=$corp AND $where AND t.status IN ('assigned','in_progress','completed')
        AND j.status='delivered' AND j.activity_id=1 AND j.start_date>=t.created_at
        AND (t.completed_at IS NULL OR j.start_date<=t.completed_at)
        AND COALESCE(j.completed_date,j.end_date) IS NOT NULL AND b.units_per_run>0
        AND CONVERT(TRIM(t.item_name) USING utf8mb4) COLLATE utf8mb4_unicode_ci=CONVERT(i.typeName USING utf8mb4)
        ORDER BY delivered,j.job_id");
}
function credit_available(array $job,int $taskUsed,int $jobUsed): int {
    return max(0,min((int)$job['quantity']-$taskUsed,(int)$job['output_units']-$jobUsed));
}
function credit_task(mysqli $db,int $corp,int $manager,array $body): void {
    $id=(int)($body['id']??0); $job=(int)($body['jobId']??0);
    if ($id<=0 || $job<=0) api_fail(400,'Choose a task and job.');
    if (!(int)$db->query("SELECT GET_LOCK('lmeve_pay_$corp',3)")->fetch_row()[0]) api_fail(409,'Payroll is busy. Retry shortly.');
    $db->begin_transaction();
    $db->query("SELECT id FROM manufacturing_tasks WHERE corporation_id=$corp AND id=$id FOR UPDATE");
    $row=assignment_outputs($db,$corp,"t.id=$id AND j.job_id=$job")[0]??null;
    if (!$row) api_fail(409,'No eligible delivery for this assignment.');
    $used=$db->query("SELECT SUM(IF(task_id=$id,units,0)),SUM(IF(job_id=$job,units,0))
        FROM industry_credits WHERE corporation_id=$corp AND (task_id=$id OR job_id=$job)")->fetch_row();
    $qty=credit_available($row,(int)$used[0],(int)$used[1]);
    if (!$qty || $qty!==($body['units']??null)) api_fail(409,'Delivery credit changed. Reload assignments.');
    $pilot=(int)$row['pilot']; $total=(int)$row['output_units'];
    if (!$db->query("INSERT INTO industry_credits (corporation_id,job_id,task_id,pilot_id,units,output_units,confirmed_by,confirmed_at)
        VALUES ($corp,$job,$id,$pilot,$qty,$total,$manager,UTC_TIMESTAMP())")) api_fail(409,'Credit could not be recorded.');
    $done=(int)($qty+(int)$used[0]>=(int)$row['quantity']);
    if (!$db->query("UPDATE manufacturing_tasks SET
        started_at=COALESCE(started_at,UTC_TIMESTAMP()),
        completed_at=IF($done=1,COALESCE(completed_at,UTC_TIMESTAMP()),completed_at),
        status=IF(completed_at IS NULL,'in_progress','completed')
        WHERE corporation_id=$corp AND id=$id") || !$db->commit()) api_fail(500,'Credit failed.');
}
function attach_credits(mysqli $db,int $corp,array &$tasks,bool $manager): void {
    if (!$tasks) return;
    $ids=implode(',',array_map('intval',array_column($tasks,'id')));
    $taskUsed=[]; $jobUsed=[]; $choices=[];
    foreach(report_rows($db,"SELECT job_id,task_id,units FROM industry_credits WHERE corporation_id=$corp") as $link){
        $j=$link['job_id']; $t=$link['task_id'];
        $jobUsed[$j]=($jobUsed[$j]??0)+(int)$link['units'];
        $taskUsed[$t]=($taskUsed[$t]??0)+(int)$link['units'];
    }
    if ($manager) foreach(assignment_outputs($db,$corp,"t.id IN ($ids)") as $row){
        $t=$row['task_id']; $j=$row['job_id'];
        $qty=credit_available($row,$taskUsed[$t]??0,$jobUsed[$j]??0);
        if ($qty) $choices[$t][]=['jobId'=>(string)$j,'units'=>$qty,'delivered'=>$row['delivered']];
    }
    foreach($tasks as &$t){
        $t['credited']=$taskUsed[$t['id']]??0;
        $t['deliveries']=$choices[$t['id']]??[];
    }
}
